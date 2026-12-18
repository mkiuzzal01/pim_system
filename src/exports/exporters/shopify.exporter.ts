import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { Cron } from '@nestjs/schedule';
import { Product } from '../../database/entities';
import { ShopifyProductMapping } from '../../database/entities/shopify-product-mapping.entity';
import { ShopifyApiClient } from '../shopify/shopify.api.client';
import { ShopifyVariantGrouper } from '../shopify/shopify.variant-grouper';
import { ShopifyCategoryMapper } from '../shopify/shopify.category-mapper';
import { ExportsGateway } from '../exports.gateway';
import {
  ShopifyExportOptions,
  ShopifyExportResult,
  ShopifyExportStats,
  ShopifyExportError,
  ShopifyProductInput,
  VariantGroup,
} from '../shopify/shopify.types';

@Injectable()
export class ShopifyExporter {
  private readonly logger = new Logger(ShopifyExporter.name);

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    @InjectRepository(ShopifyProductMapping)
    private mappingRepository: Repository<ShopifyProductMapping>,
    private apiClient: ShopifyApiClient,
    private variantGrouper: ShopifyVariantGrouper,
    private categoryMapper: ShopifyCategoryMapper,
    @Optional() private exportsGateway?: ExportsGateway,
  ) {}

  async export(options: ShopifyExportOptions): Promise<ShopifyExportResult> {
    const startTime = Date.now();
    const stats: ShopifyExportStats = {
      total: 0,
      created: 0,
      updated: 0,
      inventoryUpdated: 0,
      failed: 0,
      skipped: 0,
      variantGroups: 0,
    };
    const errors: ShopifyExportError[] = [];

    // Check if API is configured
    if (!this.apiClient.isConfigured()) {
      return {
        success: false,
        message: 'Shopify API credentials not configured',
        stats,
        errors,
        duration: Date.now() - startTime,
      };
    }

    try {
      // Load products
      const products = await this.loadProducts(options);
      stats.total = products.length;

      // this.logger.log(`Starting Shopify ${options.mode} export for ${products.length} products (testMode: ${options.testMode}, dryRun: ${options.dryRun})`);

      if (options.mode === 'inventory') {
        // Inventory-only updates
        await this.processInventoryUpdates(
          products,
          stats,
          errors,
          options.dryRun,
        );
      } else {
        // Full product sync
        const groups = this.variantGrouper.groupProducts(products);
        stats.variantGroups = groups.length;

        // this.logger.log(`Grouped ${products.length} products into ${groups.length} variant groups`);

        for (let i = 0; i < groups.length; i++) {
          const group = groups[i];

          try {
            await this.processProductGroup(
              group,
              stats,
              errors,
              options.dryRun,
            );
          } catch (error) {
            stats.failed++;
            errors.push({
              sku: group.products[0]?.internalSku || 'unknown',
              error: error.message,
            });
            // this.logger.error(`Failed to process group "${group.baseTitle}": ${error.message}`);
          }

          // Progress update
          this.emitProgress(i + 1, groups.length, stats);

          // Rate limiting (Shopify: 2 requests per second for mutations)
          if (!options.dryRun) {
            await this.delay(500);
          }
        }
      }

      const duration = Date.now() - startTime;
      const message = this.buildResultMessage(
        options.mode,
        stats,
        duration,
        options.dryRun,
      );

      // this.logger.log(message);

      return {
        success: stats.failed === 0,
        message,
        stats,
        errors,
        duration,
      };
    } catch (error) {
      // this.logger.error(`Shopify export failed: ${error.message}`);
      return {
        success: false,
        message: `Export failed: ${error.message}`,
        stats,
        errors,
        duration: Date.now() - startTime,
      };
    }
  }

  private async loadProducts(
    options: ShopifyExportOptions,
  ): Promise<Product[]> {
    const queryBuilder = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.categories', 'category')
      .where('product.isActive = :isActive', { isActive: true })
      .andWhere('product.price > 0')
      .andWhere('product.stock > 0');

    if (options.supplierIds?.length) {
      queryBuilder.andWhere('product.supplierId IN (:...supplierIds)', {
        supplierIds: options.supplierIds,
      });
    }

    // Apply limit (testMode = max 10, or custom limit)
    const limit = options.testMode ? 10 : options.limit || 0;
    if (limit > 0) {
      queryBuilder.take(limit);
    }

    // Order by updated date to get newest first
    queryBuilder.orderBy('product.updatedAt', 'DESC');

    return queryBuilder.getMany();
  }

  private async processProductGroup(
    group: VariantGroup,
    stats: ShopifyExportStats,
    errors: ShopifyExportError[],
    dryRun?: boolean,
  ): Promise<void> {
    const mainProduct = group.products[0];

    // Check if any product in group already exists in Shopify
    const existingMapping = await this.mappingRepository.findOne({
      where: { pimProductId: mainProduct.id },
    });

    if (existingMapping) {
      // Update existing product
      if (!dryRun) {
        await this.updateShopifyProduct(existingMapping, group);
      }
      stats.updated++;
      this.logger.debug(`Updated product: ${mainProduct.internalSku}`);
    } else {
      // Create new product
      if (!dryRun) {
        await this.createShopifyProduct(group);
      }
      stats.created++;
      this.logger.debug(
        `Created product: ${mainProduct.internalSku} (${group.products.length} variants)`,
      );
    }
  }

  private async createShopifyProduct(group: VariantGroup): Promise<void> {
    const mainProduct = group.products[0];
    const config = this.apiClient.getConfig();

    // Calculate price
    const basePrice = Number(mainProduct.price) || 0;
    const finalPrice = Math.max(basePrice * config.margin, config.minPrice);

    // Build product input
    const productInput = this.buildProductInput(
      group,
      finalPrice,
      config.locationId,
    );

    // Create in Shopify
    const shopifyProduct = await this.apiClient.createProduct(productInput);

    // Save mappings
    await this.saveMappings(group, shopifyProduct);

    // Handle categories/collections
    await this.handleCategories(mainProduct, shopifyProduct.id);
  }

  private async updateShopifyProduct(
    existingMapping: ShopifyProductMapping,
    group: VariantGroup,
  ): Promise<void> {
    const mainProduct = group.products[0];
    const config = this.apiClient.getConfig();

    // Update product metadata (tags with color/size) via REST API
    try {
      await this.apiClient.updateProductMetadata(
        existingMapping.shopifyProductId,
        {
          tags: this.buildTags(mainProduct).join(', '),
        },
      );
      this.logger.debug(`Updated tags for ${mainProduct.internalSku}`);
    } catch (error) {
      this.logger.warn(
        `Failed to update tags for ${mainProduct.internalSku}: ${error.message}`,
      );
    }

    // Update inventory for all variants
    for (const product of group.products) {
      const mapping = await this.mappingRepository.findOne({
        where: { pimProductId: product.id },
      });

      if (mapping?.shopifyInventoryItemId) {
        await this.apiClient.updateInventoryLevel(
          mapping.shopifyInventoryItemId,
          config.locationId,
          product.stock,
        );

        // Update last synced
        mapping.lastSyncedAt = new Date();
        await this.mappingRepository.save(mapping);
      }
    }
  }

  private buildProductInput(
    group: VariantGroup,
    basePrice: number,
    locationId: string,
  ): ShopifyProductInput {
    const mainProduct = group.products[0];
    const shouldUseVariants = this.variantGrouper.shouldGroupAsVariants(group);

    const input: ShopifyProductInput = {
      title: group.baseTitle,
      bodyHtml: mainProduct.description || '',
      vendor: mainProduct.brand || mainProduct.supplierId,
      productType: mainProduct.categories?.[0]?.name || '',
      tags: this.buildTags(mainProduct),
      images: this.buildImages(group),
      status: 'ACTIVE',
    };

    if (shouldUseVariants && group.options.length > 0) {
      // Product with variants - filter out duplicates
      input.options = group.options.map((o) => o.name);

      // Track seen option combinations to avoid duplicates
      const seenOptionCombos = new Set<string>();
      const uniqueVariants: typeof input.variants = [];

      for (const product of group.products) {
        const options = this.variantGrouper.getVariantOptions(
          product,
          group.options,
        );
        const optionKey = options.join('|');

        // Skip if we've already seen this option combination
        if (seenOptionCombos.has(optionKey)) {
          continue;
        }
        seenOptionCombos.add(optionKey);

        uniqueVariants.push({
          sku: product.internalSku,
          price: basePrice.toFixed(2),
          inventoryManagement: 'SHOPIFY' as const,
          inventoryQuantities: [
            {
              availableQuantity: product.stock,
              locationId,
            },
          ],
          barcode: product.ean || '',
          options,
        });
      }

      input.variants = uniqueVariants;
    } else {
      // Single product without variants
      input.variants = [
        {
          sku: mainProduct.internalSku,
          price: basePrice.toFixed(2),
          inventoryManagement: 'SHOPIFY' as const,
          inventoryQuantities: [
            {
              availableQuantity: mainProduct.stock,
              locationId,
            },
          ],
          barcode: mainProduct.ean || '',
        },
      ];
    }

    return input;
  }

  private buildImages(group: VariantGroup): { src: string }[] {
    const images = new Set<string>();

    for (const product of group.products) {
      if (product.images?.length) {
        product.images.forEach((img) => {
          if (img && typeof img === 'string') {
            images.add(img);
          }
        });
      }
    }

    // Shopify allows up to 250 images, but we limit to 10 for performance
    return Array.from(images)
      .slice(0, 10)
      .map((src) => ({ src }));
  }

  private buildTags(product: Product): string[] {
    const tags: string[] = [];

    if (product.brand) {
      tags.push(`brand:${product.brand}`);
    }
    if (product.supplierId) {
      tags.push(`supplier:${product.supplierId}`);
    }
    if (product.attributes?.material) {
      tags.push(`material:${product.attributes.material}`);
    }
    if (product.attributes?.color) {
      tags.push(`color:${product.attributes.color}`);
    }
    if (product.attributes?.size) {
      tags.push(`size:${product.attributes.size}`);
    }
    if (product.attributes?.type) {
      tags.push(`type:${product.attributes.type}`);
    }

    return tags;
  }

  private async saveMappings(
    group: VariantGroup,
    shopifyProduct: any,
  ): Promise<void> {
    const variants = shopifyProduct.variants?.edges || [];
    const shopifyUrl = `https://digifun.store/products/${shopifyProduct.handle}`;
    const config = this.apiClient.getConfig();

    for (const product of group.products) {
      // Find matching variant by SKU
      const variant = variants.find(
        (v: any) => v.node.sku === product.internalSku,
      );

      if (variant) {
        // Check if mapping already exists (upsert)
        let mapping = await this.mappingRepository.findOne({
          where: { pimProductId: product.id },
        });

        if (mapping) {
          // Update existing mapping
          mapping.shopifyProductId = shopifyProduct.id;
          mapping.shopifyVariantId = variant.node.id;
          mapping.shopifyInventoryItemId = variant.node.inventoryItem.id;
          mapping.shopifyHandle = shopifyProduct.handle;
          mapping.lastSyncedAt = new Date();
        } else {
          // Create new mapping
          mapping = this.mappingRepository.create({
            pimProductId: product.id,
            pimSku: product.internalSku,
            shopifyProductId: shopifyProduct.id,
            shopifyVariantId: variant.node.id,
            shopifyInventoryItemId: variant.node.inventoryItem.id,
            shopifyHandle: shopifyProduct.handle,
            lastSyncedAt: new Date(),
          });
        }

        await this.mappingRepository.save(mapping);

        // Set inventory level via separate API call (REST doesn't set it on create)
        if (config.locationId && variant.node.inventoryItem?.id) {
          try {
            await this.apiClient.updateInventoryLevel(
              variant.node.inventoryItem.id,
              config.locationId,
              product.stock,
            );
          } catch (error) {
            this.logger.warn(
              `Failed to set inventory for ${product.internalSku}: ${error.message}`,
            );
          }
        }
      }

      // IMPORTANT: Mark ALL products in the group as synced, even if no matching variant
      // This prevents re-trying products that were grouped together
      await this.productRepository.update(product.id, { shopifyUrl });
    }
  }

  private async handleCategories(
    product: Product,
    shopifyProductId: string,
  ): Promise<void> {
    if (!product.categories?.length) return;

    for (const category of product.categories) {
      try {
        const mapping = await this.categoryMapper.getOrCreateMapping(
          category,
          product.supplierId,
        );

        if (mapping?.shopifyCollectionId) {
          await this.apiClient.addProductToCollection(
            mapping.shopifyCollectionId,
            shopifyProductId,
          );
        }
      } catch (error) {
        this.logger.warn(
          `Failed to add product to collection: ${error.message}`,
        );
      }
    }
  }

  // Inventory-only updates
  private async processInventoryUpdates(
    products: Product[],
    stats: ShopifyExportStats,
    errors: ShopifyExportError[],
    dryRun?: boolean,
  ): Promise<void> {
    const config = this.apiClient.getConfig();

    for (let i = 0; i < products.length; i++) {
      const product = products[i];

      try {
        const mapping = await this.mappingRepository.findOne({
          where: { pimProductId: product.id },
        });

        if (!mapping) {
          stats.skipped++;
          continue;
        }

        if (!dryRun) {
          await this.apiClient.updateInventoryLevel(
            mapping.shopifyInventoryItemId,
            config.locationId,
            product.stock,
          );

          mapping.lastSyncedAt = new Date();
          await this.mappingRepository.save(mapping);
        }

        stats.inventoryUpdated++;
      } catch (error) {
        stats.failed++;
        errors.push({ sku: product.internalSku, error: error.message });
      }

      // Progress & rate limiting
      this.emitProgress(i + 1, products.length, stats);

      if (!dryRun) {
        await this.delay(200);
      }
    }
  }

  private emitProgress(
    current: number,
    total: number,
    stats: ShopifyExportStats,
  ): void {
    if (this.exportsGateway?.server) {
      this.exportsGateway.emitExportProgress(
        'shopify',
        current,
        total,
        `Processing: ${stats.created} created, ${stats.updated} updated, ${stats.inventoryUpdated} inventory`,
        stats,
      );
    }
  }

  private buildResultMessage(
    mode: string,
    stats: ShopifyExportStats,
    duration: number,
    dryRun?: boolean,
  ): string {
    const seconds = (duration / 1000).toFixed(1);
    const prefix = dryRun ? '[DRY RUN] ' : '';

    if (mode === 'inventory') {
      return `${prefix}Inventory sync completed in ${seconds}s: ${stats.inventoryUpdated} updated, ${stats.skipped} skipped, ${stats.failed} failed`;
    }

    return `${prefix}Full sync completed in ${seconds}s: ${stats.created} created, ${stats.updated} updated, ${stats.failed} failed (${stats.variantGroups} groups from ${stats.total} products)`;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Utility methods

  async getExportMappings(
    limit = 100,
    offset = 0,
  ): Promise<ShopifyProductMapping[]> {
    return this.mappingRepository.find({
      order: { lastSyncedAt: 'DESC' },
      take: limit,
      skip: offset,
    });
  }

  async getMappingCount(): Promise<number> {
    return this.mappingRepository.count();
  }

  async testConnection(): Promise<any> {
    return this.apiClient.testConnection();
  }

  // Unpublish deactivated products from Shopify
  async unpublishDeactivatedProducts(): Promise<{
    success: boolean;
    message: string;
    stats: {
      total: number;
      unpublished: number;
      deleted: number;
      failed: number;
    };
  }> {
    const stats = { total: 0, unpublished: 0, deleted: 0, failed: 0 };

    try {
      // Find all mappings for products that are now deactivated
      const mappings = await this.mappingRepository
        .createQueryBuilder('mapping')
        .innerJoin(Product, 'product', 'product.id = mapping.pimProductId')
        .where('product.isActive = :isActive', { isActive: false })
        .getMany();

      stats.total = mappings.length;
      // this.logger.log(`Found ${mappings.length} deactivated products with Shopify mappings`);

      for (const mapping of mappings) {
        try {
          // Set product to DRAFT status in Shopify
          await this.apiClient.setProductStatus(
            mapping.shopifyProductId,
            'DRAFT',
          );
          stats.unpublished++;

          // Clear the shopifyUrl on the product since it's no longer published
          await this.productRepository.update(mapping.pimProductId, {
            shopifyUrl: null,
          });

          // Rate limiting
          await this.delay(200);
        } catch (error) {
          stats.failed++;
          this.logger.error(
            `Failed to unpublish product ${mapping.pimSku}: ${error.message}`,
          );
        }
      }

      return {
        success: stats.failed === 0,
        message: `Shopify cleanup: ${stats.unpublished} unpublished, ${stats.failed} failed`,
        stats,
      };
    } catch (error) {
      this.logger.error(
        `Failed to unpublish deactivated products: ${error.message}`,
      );
      return {
        success: false,
        message: `Cleanup failed: ${error.message}`,
        stats,
      };
    }
  }

  // Delete products from Shopify (more aggressive than unpublish)
  async deleteDeactivatedProducts(): Promise<{
    success: boolean;
    message: string;
    stats: { total: number; deleted: number; failed: number };
  }> {
    const stats = { total: 0, deleted: 0, failed: 0 };

    try {
      // Find all mappings for products that are now deactivated
      const mappings = await this.mappingRepository
        .createQueryBuilder('mapping')
        .innerJoin(Product, 'product', 'product.id = mapping.pimProductId')
        .where('product.isActive = :isActive', { isActive: false })
        .getMany();

      stats.total = mappings.length;
      // this.logger.log(`Found ${mappings.length} deactivated products to delete from Shopify`);

      for (const mapping of mappings) {
        try {
          // Delete product from Shopify
          await this.apiClient.deleteProduct(mapping.shopifyProductId);
          stats.deleted++;

          // Remove mapping
          await this.mappingRepository.remove(mapping);

          // Clear the shopifyUrl on the product
          await this.productRepository.update(mapping.pimProductId, {
            shopifyUrl: null,
          });

          // Rate limiting
          await this.delay(200);
        } catch (error) {
          stats.failed++;
          this.logger.error(
            `Failed to delete product ${mapping.pimSku}: ${error.message}`,
          );
        }
      }

      return {
        success: stats.failed === 0,
        message: `Shopify delete: ${stats.deleted} deleted, ${stats.failed} failed`,
        stats,
      };
    } catch (error) {
      this.logger.error(
        `Failed to delete deactivated products: ${error.message}`,
      );
      return {
        success: false,
        message: `Delete failed: ${error.message}`,
        stats,
      };
    }
  }

  // ============================================
  // BATCH SYNC - For overnight processing
  // ============================================

  private batchSyncInProgress = false;

  /**
   * Scheduled batch sync - runs every 5 minutes between 22:00 and 06:00
   * Syncs 50 products per batch to respect Shopify rate limits
   */
  @Cron('*/5 * * * *') // Every 5 minutes, all day
  async scheduledBatchSync(): Promise<void> {
    if (this.batchSyncInProgress) {
      this.logger.debug('Batch sync already in progress, skipping');
      return;
    }

    // Check if API is configured
    if (!this.apiClient.isConfigured()) {
      return;
    }

    try {
      this.batchSyncInProgress = true;
      await this.syncBatch(50); // Sync 50 products per batch
    } finally {
      this.batchSyncInProgress = false;
    }
  }

  /**
   * Sync a batch of products that haven't been synced yet
   */
  async syncBatch(batchSize = 50): Promise<{
    success: boolean;
    message: string;
    stats: { synced: number; failed: number; remaining: number };
  }> {
    const stats = { synced: 0, failed: 0, remaining: 0 };

    if (!this.apiClient.isConfigured()) {
      return {
        success: false,
        message: 'Shopify API not configured',
        stats,
      };
    }

    try {
      // Get products that haven't been synced yet (stock >= 2)
      // Prioritize products with images (suppliers dreamlove/matterhorn have images)
      const products = await this.productRepository
        .createQueryBuilder('product')
        .leftJoinAndSelect('product.categories', 'category')
        .where('product.isActive = :isActive', { isActive: true })
        .andWhere('product.price > 0')
        .andWhere('product.stock >= 2')
        .andWhere('product.shopifyUrl IS NULL')
        .orderBy('product.supplierId', 'ASC') // dreamlove, matterhorn before mwgrosshandel
        .addOrderBy('product.updatedAt', 'DESC')
        .take(batchSize)
        .getMany();

      if (products.length === 0) {
        // Count remaining (stock >= 2)
        const remaining = await this.productRepository
          .createQueryBuilder('product')
          .where('product.isActive = :isActive', { isActive: true })
          .andWhere('product.stock >= 2')
          .andWhere('product.shopifyUrl IS NULL')
          .getCount();

        return {
          success: true,
          message:
            remaining === 0
              ? 'All products synced!'
              : `No products ready for sync. ${remaining} remaining.`,
          stats: { synced: 0, failed: 0, remaining },
        };
      }

      // this.logger.log(`Starting batch sync of ${products.length} products`);

      // Group products for variant handling
      const groups = this.variantGrouper.groupProducts(products);

      for (const group of groups) {
        try {
          await this.createShopifyProduct(group);
          stats.synced += group.products.length;

          // Rate limiting - 500ms between products
          await this.delay(500);
        } catch (error) {
          stats.failed += group.products.length;
          this.logger.error(
            `Failed to sync group "${group.baseTitle}": ${error.message}`,
          );

          // Mark ALL products in the failed group as "attempted" to prevent retrying
          // Use a special marker URL so we know it failed but don't retry
          const failedUrl = `SYNC_FAILED:${error.message.substring(0, 100)}`;
          for (const product of group.products) {
            await this.productRepository.update(product.id, {
              shopifyUrl: failedUrl,
            });
          }
        }
      }

      // Count remaining (stock >= 2)
      stats.remaining = await this.productRepository
        .createQueryBuilder('product')
        .where('product.isActive = :isActive', { isActive: true })
        .andWhere('product.stock >= 2')
        .andWhere('product.shopifyUrl IS NULL')
        .getCount();

      const message = `Batch sync: ${stats.synced} synced, ${stats.failed} failed, ${stats.remaining} remaining`;
      // this.logger.log(message);

      return {
        success: stats.failed === 0,
        message,
        stats,
      };
    } catch (error) {
      this.logger.error(`Batch sync failed: ${error.message}`);
      return {
        success: false,
        message: `Batch sync failed: ${error.message}`,
        stats,
      };
    }
  }

  /**
   * Get sync progress statistics (only products with stock >= 2)
   */
  async getSyncProgress(): Promise<{
    total: number;
    synced: number;
    remaining: number;
    percentComplete: number;
  }> {
    // Total eligible products (stock >= 2)
    const total = await this.productRepository
      .createQueryBuilder('product')
      .where('product.isActive = :isActive', { isActive: true })
      .andWhere('product.stock >= 2')
      .getCount();

    const synced = await this.mappingRepository.count();

    // Remaining to sync (stock >= 2)
    const remaining = await this.productRepository
      .createQueryBuilder('product')
      .where('product.isActive = :isActive', { isActive: true })
      .andWhere('product.stock >= 2')
      .andWhere('product.shopifyUrl IS NULL')
      .getCount();

    return {
      total,
      synced,
      remaining,
      percentComplete: total > 0 ? Math.round((synced / total) * 100) : 0,
    };
  }

  // ============================================
  // UPDATE PRODUCTS WITH COLOR/SIZE TAGS
  // ============================================

  /**
   * Mark products with Color/Size as "updated" so next sync updates their tags.
   * This does NOT delete products - it just marks them for tag update.
   * @param supplierIds Optional filter by supplier
   */
  async markProductsForTagUpdate(supplierIds?: string[]): Promise<{
    success: boolean;
    message: string;
    stats: { total: number; marked: number };
  }> {
    const stats = { total: 0, marked: 0 };

    try {
      // Find products that have Color or Size attributes and are synced to Shopify
      const queryBuilder = this.productRepository
        .createQueryBuilder('product')
        .where('product.isActive = :isActive', { isActive: true })
        .andWhere('product.shopifyUrl IS NOT NULL')
        .andWhere("product.shopifyUrl NOT LIKE 'SYNC_FAILED%'")
        .andWhere(
          "(LENGTH(COALESCE(product.attributes->>'color', '')) > 0 OR LENGTH(COALESCE(product.attributes->>'size', '')) > 0)",
        );

      if (supplierIds?.length) {
        queryBuilder.andWhere('product.supplierId IN (:...supplierIds)', {
          supplierIds,
        });
      }

      stats.total = await queryBuilder.getCount();

      // Update all matching products - set updatedAt to now
      const result = await this.productRepository
        .createQueryBuilder()
        .update()
        .set({ updatedAt: new Date() })
        .where('isActive = :isActive', { isActive: true })
        .andWhere('shopifyUrl IS NOT NULL')
        .andWhere("shopifyUrl NOT LIKE 'SYNC_FAILED%'")
        .andWhere(
          "(LENGTH(COALESCE(attributes->>'color', '')) > 0 OR LENGTH(COALESCE(attributes->>'size', '')) > 0)",
        )
        .execute();

      stats.marked = result.affected || 0;

      const message = `Marked ${stats.marked} products for tag update (Color/Size will be synced on next export)`;
      this.logger.log(message);

      return {
        success: true,
        message,
        stats,
      };
    } catch (error) {
      this.logger.error(`Failed to mark products: ${error.message}`);
      return {
        success: false,
        message: `Failed: ${error.message}`,
        stats,
      };
    }
  }

  /**
   * Update tags for synced products in batches (actually sends to Shopify).
   * Call this after markProductsForTagUpdate to apply the changes.
   * @param supplierIds Optional filter by supplier
   * @param batchSize Number of products to process per batch
   */
  async updateTagsForSyncedProducts(
    supplierIds?: string[],
    batchSize = 50,
  ): Promise<{
    success: boolean;
    message: string;
    stats: { total: number; updated: number; failed: number };
  }> {
    const stats = { total: 0, updated: 0, failed: 0 };

    if (!this.apiClient.isConfigured()) {
      return {
        success: false,
        message: 'Shopify API not configured',
        stats,
      };
    }

    try {
      // Find products that have Color or Size attributes and are synced to Shopify
      const queryBuilder = this.productRepository
        .createQueryBuilder('product')
        .where('product.isActive = :isActive', { isActive: true })
        .andWhere('product.shopifyUrl IS NOT NULL')
        .andWhere("product.shopifyUrl NOT LIKE 'SYNC_FAILED%'")
        .andWhere(
          "(LENGTH(COALESCE(product.attributes->>'color', '')) > 0 OR LENGTH(COALESCE(product.attributes->>'size', '')) > 0)",
        );

      if (supplierIds?.length) {
        queryBuilder.andWhere('product.supplierId IN (:...supplierIds)', {
          supplierIds,
        });
      }

      const products = await queryBuilder
        .orderBy('product.updatedAt', 'DESC')
        .take(batchSize)
        .getMany();

      stats.total = products.length;

      if (products.length === 0) {
        return {
          success: true,
          message: 'No products need tag update',
          stats,
        };
      }

      // this.logger.log(`Updating tags for ${products.length} products`);

      for (const product of products) {
        const mapping = await this.mappingRepository.findOne({
          where: { pimProductId: product.id },
        });

        if (!mapping) {
          stats.failed++;
          continue;
        }

        try {
          const tags = this.buildTags(product);
          await this.apiClient.updateProductMetadata(mapping.shopifyProductId, {
            tags: tags.join(', '),
          });
          stats.updated++;

          // Update last synced
          mapping.lastSyncedAt = new Date();
          await this.mappingRepository.save(mapping);

          this.logger.debug(
            `Updated tags for ${product.internalSku}: ${tags.join(', ')}`,
          );

          // Rate limiting (Shopify: 2 req/sec)
          await this.delay(500);
        } catch (error) {
          stats.failed++;
          this.logger.warn(
            `Failed to update tags for ${product.internalSku}: ${error.message}`,
          );
        }
      }

      const message = `Tag update completed: ${stats.updated} updated, ${stats.failed} failed`;
      // this.logger.log(message);

      return {
        success: stats.failed === 0,
        message,
        stats,
      };
    } catch (error) {
      this.logger.error(`Tag update failed: ${error.message}`);
      return {
        success: false,
        message: `Tag update failed: ${error.message}`,
        stats,
      };
    }
  }

  // Keep the old method name for backwards compatibility
  async forceResyncWithOptions(supplierIds?: string[], batchSize?: number) {
    return this.updateTagsForSyncedProducts(supplierIds, batchSize);
  }

  // Track if bulk update is running
  private bulkTagUpdateInProgress = false;
  private bulkTagUpdateStartedAt: Date | null = null;
  private readonly BULK_TAG_UPDATE_TIMEOUT = 60 * 60 * 1000; // 1 hour
  private bulkTagUpdateStats = {
    total: 0,
    updated: 0,
    failed: 0,
    remaining: 0,
  };

  /**
   * Update ALL tags for synced products (runs continuously until done)
   * @param supplierIds Optional filter by supplier
   * @param batchSize Number of products per batch (default: 100)
   */
  async updateAllTagsInBackground(
    supplierIds?: string[],
    batchSize = 100,
  ): Promise<{
    success: boolean;
    message: string;
    stats: {
      total: number;
      updated: number;
      failed: number;
      remaining: number;
    };
  }> {
    if (this.bulkTagUpdateInProgress) {
      // Check timeout - reset flag if stuck
      if (
        this.bulkTagUpdateStartedAt &&
        Date.now() - this.bulkTagUpdateStartedAt.getTime() >
          this.BULK_TAG_UPDATE_TIMEOUT
      ) {
        this.logger.warn('Bulk tag update timed out, resetting flag');
        this.bulkTagUpdateInProgress = false;
      } else {
        return {
          success: false,
          message: `Bulk update already in progress: ${this.bulkTagUpdateStats.updated}/${this.bulkTagUpdateStats.total} done`,
          stats: this.bulkTagUpdateStats,
        };
      }
    }

    if (!this.apiClient.isConfigured()) {
      return {
        success: false,
        message: 'Shopify API not configured',
        stats: { total: 0, updated: 0, failed: 0, remaining: 0 },
      };
    }

    // Count total products to process
    const queryBuilder = this.productRepository
      .createQueryBuilder('product')
      .where('product.isActive = :isActive', { isActive: true })
      .andWhere('product.shopifyUrl IS NOT NULL')
      .andWhere("product.shopifyUrl NOT LIKE 'SYNC_FAILED%'")
      .andWhere(
        "(LENGTH(COALESCE(product.attributes->>'color', '')) > 0 OR LENGTH(COALESCE(product.attributes->>'size', '')) > 0)",
      );

    if (supplierIds?.length) {
      queryBuilder.andWhere('product.supplierId IN (:...supplierIds)', {
        supplierIds,
      });
    }

    const total = await queryBuilder.getCount();

    this.bulkTagUpdateStats = {
      total,
      updated: 0,
      failed: 0,
      remaining: total,
    };
    this.bulkTagUpdateInProgress = true;
    this.bulkTagUpdateStartedAt = new Date();

    // this.logger.log(
    //   `Starting bulk tag update for ${total} products (batch size: ${batchSize})`,
    // );

    // Start the background process
    this.runBulkTagUpdate(supplierIds, batchSize).catch((error) => {
      this.logger.error(`Bulk tag update failed: ${error.message}`);
      this.bulkTagUpdateInProgress = false;
    });

    return {
      success: true,
      message: `Bulk tag update started for ${total} products. Check progress with /shopify/tag-update-progress`,
      stats: this.bulkTagUpdateStats,
    };
  }

  private async runBulkTagUpdate(
    supplierIds?: string[],
    batchSize = 100,
  ): Promise<void> {
    try {
      // Get the timestamp when we started - only process mappings older than this
      const startTime = new Date();
      let offset = 0;

      while (this.bulkTagUpdateInProgress) {
        // Find products that need tag update, using offset pagination
        // Cast product.id to text for comparison with varchar pim_product_id
        const queryBuilder = this.productRepository
          .createQueryBuilder('product')
          .innerJoin(
            'shopify_product_mappings',
            'mapping',
            'mapping.pim_product_id = CAST(product.id AS TEXT)',
          )
          .where('product.isActive = :isActive', { isActive: true })
          .andWhere('product.shopifyUrl IS NOT NULL')
          .andWhere("product.shopifyUrl NOT LIKE 'SYNC_FAILED%'")
          .andWhere(
            "(LENGTH(COALESCE(product.attributes->>'color', '')) > 0 OR LENGTH(COALESCE(product.attributes->>'size', '')) > 0)",
          )
          .andWhere(
            '(mapping.last_synced_at < :startTime OR mapping.last_synced_at IS NULL)',
            { startTime },
          );

        if (supplierIds?.length) {
          queryBuilder.andWhere('product.supplierId IN (:...supplierIds)', {
            supplierIds,
          });
        }

        const products = await queryBuilder
          .orderBy('product.internalSku', 'ASC')
          .take(batchSize)
          .getMany();

        if (products.length === 0) {
          // No more products to process
          break;
        }

        for (const product of products) {
          if (!this.bulkTagUpdateInProgress) break;

          const mapping = await this.mappingRepository.findOne({
            where: { pimProductId: product.id },
          });

          if (!mapping) {
            this.bulkTagUpdateStats.failed++;
            this.bulkTagUpdateStats.remaining--;
            continue;
          }

          try {
            const tags = this.buildTags(product);
            await this.apiClient.updateProductMetadata(
              mapping.shopifyProductId,
              { tags: tags.join(', ') },
            );
            this.bulkTagUpdateStats.updated++;

            // Mark as processed by updating lastSyncedAt to NOW (after startTime)
            mapping.lastSyncedAt = new Date();
            await this.mappingRepository.save(mapping);
          } catch (error) {
            this.bulkTagUpdateStats.failed++;
            this.logger.warn(
              `Failed to update tags for ${product.internalSku}: ${error.message}`,
            );

            // Still mark as processed to avoid infinite loop
            if (mapping) {
              mapping.lastSyncedAt = new Date();
              await this.mappingRepository.save(mapping);
            }
          }

          this.bulkTagUpdateStats.remaining--;

          // Rate limiting (Shopify: 2 req/sec, we do ~1.5/sec to be safe)
          await this.delay(700);
        }

        // Log progress every batch
        // this.logger.log(
        //   `Bulk tag update progress: ${this.bulkTagUpdateStats.updated} updated, ${this.bulkTagUpdateStats.failed} failed, ${this.bulkTagUpdateStats.remaining} remaining`,
        // );
      }

      // this.logger.log(
      //   `Bulk tag update completed: ${this.bulkTagUpdateStats.updated} updated, ${this.bulkTagUpdateStats.failed} failed`,
      // );
    } finally {
      this.bulkTagUpdateInProgress = false;
    }
  }

  /**
   * Get progress of bulk tag update
   */
  getBulkTagUpdateProgress(): {
    inProgress: boolean;
    stats: {
      total: number;
      updated: number;
      failed: number;
      remaining: number;
      percentComplete: number;
    };
  } {
    return {
      inProgress: this.bulkTagUpdateInProgress,
      stats: {
        ...this.bulkTagUpdateStats,
        percentComplete:
          this.bulkTagUpdateStats.total > 0
            ? Math.round(
                (this.bulkTagUpdateStats.updated /
                  this.bulkTagUpdateStats.total) *
                  100,
              )
            : 0,
      },
    };
  }

  /**
   * Stop the bulk tag update
   */
  stopBulkTagUpdate(): { success: boolean; message: string } {
    if (!this.bulkTagUpdateInProgress) {
      return { success: false, message: 'No bulk update in progress' };
    }
    this.bulkTagUpdateInProgress = false;
    return {
      success: true,
      message: 'Bulk update will stop after current batch',
    };
  }

  /**
   * Get products that have Color/Size attributes but may need re-sync
   */
  async getProductsNeedingOptionsUpdate(
    supplierIds?: string[],
    limit = 100,
  ): Promise<{
    total: number;
    products: Array<{
      sku: string;
      title: string;
      color: string;
      size: string;
      shopifyUrl: string;
    }>;
  }> {
    const queryBuilder = this.productRepository
      .createQueryBuilder('product')
      .where('product.isActive = :isActive', { isActive: true })
      .andWhere('product.shopifyUrl IS NOT NULL')
      .andWhere("product.shopifyUrl NOT LIKE 'SYNC_FAILED%'")
      .andWhere(
        "(LENGTH(COALESCE(product.attributes->>'color', '')) > 0 OR LENGTH(COALESCE(product.attributes->>'size', '')) > 0)",
      );

    if (supplierIds?.length) {
      queryBuilder.andWhere('product.supplierId IN (:...supplierIds)', {
        supplierIds,
      });
    }

    const total = await queryBuilder.getCount();

    const products = await queryBuilder
      .orderBy('product.updatedAt', 'DESC')
      .take(limit)
      .getMany();

    return {
      total,
      products: products.map((p) => ({
        sku: p.internalSku,
        title: p.title,
        color: p.attributes?.color || '',
        size: p.attributes?.size || '',
        shopifyUrl: p.shopifyUrl || '',
      })),
    };
  }
}
