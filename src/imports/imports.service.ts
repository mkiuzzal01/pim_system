import {
  Injectable,
  Logger,
  Inject,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import {
  Product,
  Supplier,
  ImportLog,
  ImportStatus,
  Category,
} from '../database/entities';
import { DreamloveParser } from './parsers/dreamlove.parser';
import { MatterhornParser } from './parsers/matterhorn.parser';
import { PassionParser } from './parsers/passion.parser';
import { AuditService } from './audit.service';
import { ImportsGateway } from './imports.gateway';
import { AuditAction } from '../database/entities/product-audit-log.entity';
import { ChannelCleanupService } from '../exports/channel-cleanup.service';

export interface ImportJobData {
  supplierId: string;
  manual?: boolean;
}

@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);
  private categoryCache: Map<string, Category> = new Map();
  private scheduledImportInProgress = false;

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    @InjectRepository(Supplier)
    private supplierRepository: Repository<Supplier>,
    @InjectRepository(ImportLog)
    private importLogRepository: Repository<ImportLog>,
    @InjectRepository(Category)
    private categoryRepository: Repository<Category>,
    @InjectQueue('import')
    private importQueue: Queue,
    private configService: ConfigService,
    private dreamloveParser: DreamloveParser,
    private matterhornParser: MatterhornParser,
    private passionParser: PassionParser,
    private auditService: AuditService,
    private importsGateway: ImportsGateway,
    @Optional()
    @Inject(forwardRef(() => ChannelCleanupService))
    private channelCleanupService?: ChannelCleanupService,
  ) {}

  async onModuleInit() {
    await this.ensureProductSkuSequence();
    await this.initializeSuppliers();
  }

  /** TypeORM synchronize does not run migrations; sequence is required for new products. */
  private async ensureProductSkuSequence() {
    await this.productRepository.query(`
      CREATE SEQUENCE IF NOT EXISTS product_sku_seq
      START WITH 1 INCREMENT BY 1 NO MINVALUE MAXVALUE 9999999 CACHE 1
    `);
  }

  private async initializeSuppliers() {
    const suppliers = this.configService.get('suppliers');

    for (const [key, config] of Object.entries(suppliers)) {
      const supplier = config as any;
      const existing = await this.supplierRepository.findOne({
        where: { id: supplier.id },
      });

      if (!existing) {
        await this.supplierRepository.save({
          id: supplier.id,
          name: supplier.name,
          country: supplier.country,
          feedUrl: supplier.feedUrl,
          feedType: supplier.feedType,
          fieldMapping: this.getFieldMapping(supplier.id),
          pricingRules: {
            multiplier: supplier.multiplier,
            margin: supplier.margin,
            minPrice: supplier.minPrice,
          },
          isActive: true,
        });
        // this.logger.log(`✅ Supplier ${supplier.name} initialized`);
      }
    }
  }

  private getFieldMapping(supplierId: string): Record<string, any> {
    const mappings = {
      dreamlove: {
        product_id: 'product_id',
        name: 'name',
        sku: 'sku',
        description: 'description',
        price: 'dealer_price',
        stock: 'available_stock',
        brand: 'brand',
        category: 'main_category',
        images: ['main_image_url', 'main_image_url_big'],
        ean: 'ean',
      },
      matterhorn: {
        product_id: 'id',
        name: 'name',
        description: 'description',
        brand: 'brand',
        category_path: 'category_path',
        color: 'color',
        type: 'type',
        images: 'images.image_url',
        prices: 'prices',
        stock: 'stock',
      },
      mwgrosshandel: {
        product_id: 'produkt-id',
        name: 'product-name',
        sku: 'model-number',
        description: 'product-description',
        price: 'item-price',
        stock: 'stock',
        brand: 'brand',
        category: 'category',
        ean: 'ean',
      },
    };

    return mappings[supplierId] || {};
  }

  async triggerImport(supplierId: string, manual = false) {
    const supplier = await this.supplierRepository.findOne({
      where: { id: supplierId, isActive: true },
    });

    if (!supplier) {
      throw new Error(`Supplier ${supplierId} not found or inactive`);
    }

    // Create import log
    const importLog = await this.importLogRepository.save({
      supplierId,
      startedAt: new Date(),
      status: ImportStatus.PENDING,
    });

    // Add to queue
    await this.importQueue.add('import-products', {
      supplierId,
      importLogId: importLog.id,
      manual,
    });

    // this.logger.log(`Import job queued for ${supplier.name}`);
    return importLog;
  }

  async processImport(supplierId: string, importLogId: string) {
    const importLog = await this.importLogRepository.findOne({
      where: { id: importLogId },
    });

    try {
      await this.importLogRepository.update(importLogId, {
        status: ImportStatus.PROCESSING,
      });

      // Emit download started
      this.importsGateway.emitDownloadProgress(importLogId, supplierId, 0);

      const parser = this.getParser(supplierId);

      // Emit parsing started
      this.importsGateway.emitParsingProgress(importLogId, supplierId, 0, 100);

      const rawProducts = await parser.parse();

      // Deduplicate products by product_id (keep last occurrence)
      const productMap = new Map();
      for (const product of rawProducts) {
        productMap.set(product.product_id, product);
      }
      const products = Array.from(productMap.values());

      // this.logger.log(`Parsed ${rawProducts.length} products, ${products.length} unique (${rawProducts.length - products.length} duplicates removed)`);

      const stats = {
        total: products.length,
        imported: 0,
        updated: 0,
        errors: 0,
        errorDetails: [],
      };

      // Emit import started
      this.importsGateway.emitImportingProgress(
        importLogId,
        supplierId,
        0,
        products.length,
        { imported: 0, updated: 0, errors: 0 },
      );

      // Pre-load category cache to avoid N+1 queries
      this.categoryCache.clear();
      const allCategories = await this.categoryRepository.find();
      for (const cat of allCategories) {
        this.categoryCache.set(
          `${cat.name}::${cat.supplierCategory || ''}`,
          cat,
        );
        this.categoryCache.set(`name::${cat.name}`, cat);
      }

      // Track processed product IDs
      const processedIds = [];
      let processedCount = 0;
      const batchSize = 100; // Process in batches for better performance

      // Create query runner for transaction support
      const queryRunner =
        this.productRepository.manager.connection.createQueryRunner();
      await queryRunner.connect();

      // Process products in batches
      for (let i = 0; i < products.length; i += batchSize) {
        const batch = products.slice(
          i,
          Math.min(i + batchSize, products.length),
        );

        await queryRunner.startTransaction();
        try {
          // Process batch in parallel
          const batchResults = await Promise.allSettled(
            batch.map((productData) =>
              this.upsertProduct(supplierId, productData),
            ),
          );

          // Process results
          for (let j = 0; j < batchResults.length; j++) {
            const result = batchResults[j];
            if (result.status === 'fulfilled') {
              processedIds.push(result.value.id);
              if (result.value.isNew) {
                stats.imported++;
              } else {
                stats.updated++;
              }
            } else {
              stats.errors++;
              stats.errorDetails.push({
                product: batch[j].product_id,
                error: result.reason?.message || 'Unknown error',
              });
            }
            processedCount++;
          }

          await queryRunner.commitTransaction();
        } catch (err) {
          await queryRunner.rollbackTransaction();
          stats.errors += batch.length;
          this.logger.error(`Batch transaction failed: ${err.message}`);
        }

        // Update database and emit progress after each batch
        await this.importLogRepository.update(importLogId, {
          totalProducts: products.length,
          imported: stats.imported,
          updated: stats.updated,
          errors: stats.errors,
        });

        this.importsGateway.emitImportingProgress(
          importLogId,
          supplierId,
          processedCount,
          products.length,
          {
            imported: stats.imported,
            updated: stats.updated,
            errors: stats.errors,
          },
        );
      }

      await queryRunner.release();

      // H2: Deactivate products only when error rate is below 5%
      let deactivatedCount = 0;
      const errorRate = stats.errors / stats.total;
      if (errorRate < 0.05 && stats.total > 0) {
        deactivatedCount = await this.deactivateMissingProducts(
          supplierId,
          importLog.startedAt,
        );
      } else if (stats.total > 0) {
        this.logger.warn(
          `Skipping deactivation: error rate ${(errorRate * 100).toFixed(1)}% too high ` +
            `(${stats.errors}/${stats.total} errors)`,
        );
      }

      await this.importLogRepository.update(importLogId, {
        completedAt: new Date(),
        status: ImportStatus.COMPLETED,
        totalProducts: stats.total,
        imported: stats.imported,
        updated: stats.updated,
        deactivated: deactivatedCount,
        errors: stats.errors,
        errorDetails: stats.errorDetails,
      });

      // Emit completion
      this.importsGateway.emitImportComplete(importLogId, supplierId, {
        imported: stats.imported,
        updated: stats.updated,
        errors: stats.errors,
        deactivated: deactivatedCount,
      });

      // this.logger.log(
      //   `Import completed: ${stats.imported} imported, ${stats.updated} updated, ${deactivatedCount} deactivated`,
      // );
    } catch (error) {
      this.logger.error(`Import failed: ${error.message}`);

      // Emit failure
      this.importsGateway.emitImportFailed(
        importLogId,
        supplierId,
        error.message,
      );

      await this.importLogRepository.update(importLogId, {
        completedAt: new Date(),
        status: ImportStatus.FAILED,
        errorDetails: [{ error: error.message }],
      });
      throw error;
    }
  }

  private async upsertProduct(supplierId: string, productData: any) {
    const supplier = await this.supplierRepository.findOne({
      where: { id: supplierId },
    });

    // Calculate supplier SKU with prefix
    // Use sku field if available (e.g. Dreamlove), otherwise fall back to product_id
    const skuPrefix = this.configService.get(
      `suppliers.${supplierId}.skuPrefix`,
    );
    const skuNumber = productData.sku || productData.product_id;
    const supplierSku = `${skuPrefix}${skuNumber}`;

    // Calculate final price
    const basePrice = parseFloat(productData.price);
    if (isNaN(basePrice) || basePrice <= 0) {
      this.logger.warn(
        `Product ${productData.product_id}: invalid price "${productData.price}", skipping`,
      );
      throw new Error(
        `Invalid price for product ${productData.product_id}: ${productData.price}`,
      );
    }
    const multiplier = supplier.pricingRules?.multiplier || 1;
    const margin = supplier.pricingRules?.margin || 1;
    const minPrice = supplier.pricingRules?.minPrice || 0;
    let finalPrice = basePrice * multiplier * margin;
    finalPrice = Math.max(finalPrice, minPrice);

    // Check if product exists
    let product = await this.productRepository.findOne({
      where: {
        supplierId,
        supplierProductId: productData.product_id,
      },
    });

    const isNew = !product;
    const oldValues = product ? { ...product } : null;

    if (product) {
      // Update existing product
      product.supplierSku = supplierSku; // Update supplier SKU to handle changes in product ID
      product.title = productData.name || product.title;
      product.description = productData.description || product.description;
      product.brand = productData.brand || product.brand;
      product.ean = productData.ean || product.ean;
      product.price = finalPrice;
      product.stock = parseInt(productData.stock) || 0;
      product.images = productData.images || product.images;
      product.attributes = productData.attributes || product.attributes;
      product.rawData = productData;
      product.isActive = true;
      product.deactivatedAt = null;
    } else {
      // Create new product with generated internal SKU
      const nextSkuNumber = await this.productRepository.query(
        `SELECT nextval('product_sku_seq') as seq`,
      );
      const internalSku = `DF${String(nextSkuNumber[0].seq).padStart(7, '0')}`;

      product = this.productRepository.create({
        supplierId,
        supplierProductId: productData.product_id,
        internalSku,
        supplierSku,
        title: productData.name || `Product ${productData.product_id}`,
        description: productData.description,
        brand: productData.brand,
        ean: productData.ean,
        price: finalPrice,
        stock: parseInt(productData.stock) || 0,
        images: productData.images || [],
        attributes: productData.attributes || {},
        rawData: productData,
        isActive: true,
      });
    }

    product = await this.productRepository.save(product);

    // Handle categories
    if (productData.category) {
      const categories = await this.getOrCreateCategories(
        productData.category,
        supplierId,
      );
      if (categories.length > 0) {
        product.categories = categories;
        await this.productRepository.save(product);
      }
    }

    // Create audit log - only store changed fields for updates
    if (!isNew) {
      const changedFields: Record<string, { old: any; new: any }> = {};
      const trackFields = [
        'title',
        'description',
        'brand',
        'ean',
        'price',
        'stock',
        'images',
        'isActive',
      ];
      for (const field of trackFields) {
        if (
          JSON.stringify(oldValues[field]) !== JSON.stringify(product[field])
        ) {
          changedFields[field] = { old: oldValues[field], new: product[field] };
        }
      }
      if (Object.keys(changedFields).length > 0) {
        await this.auditService.createAuditLog({
          productId: product.id,
          action: AuditAction.UPDATE,
          oldValues: changedFields,
          newValues: null,
          userId: null,
        });
      }
    } else {
      await this.auditService.createAuditLog({
        productId: product.id,
        action: AuditAction.CREATE,
        oldValues: null,
        newValues: {
          price: product.price,
          stock: product.stock,
          title: product.title,
        },
        userId: null,
      });
    }

    return { ...product, isNew };
  }

  /**
   * Parse category path and get or create categories
   * Handles paths like "Apparel > Sleepwear" or "Lingerie / Dessous"
   */
  private async getOrCreateCategories(
    categoryPath: string,
    supplierId: string,
  ): Promise<Category[]> {
    if (!categoryPath) return [];

    // Split by common separators
    const parts = categoryPath.split(/\s*[>\/|]\s*/).filter((p) => p.trim());
    if (parts.length === 0) return [];

    const categories: Category[] = [];
    let parent: Category | null = null;

    for (const part of parts) {
      const name = part.trim();
      if (!name) continue;

      // Try cache first to avoid DB queries
      let category =
        this.categoryCache.get(`${name}::${supplierId}:${categoryPath}`) ||
        this.categoryCache.get(`name::${name}`);

      // Fallback to DB if not in cache
      if (!category) {
        category = await this.categoryRepository.findOne({
          where: { name, supplierCategory: `${supplierId}:${categoryPath}` },
        });
        if (!category) {
          category = await this.categoryRepository.findOne({ where: { name } });
        }
      }

      // Create if not exists
      if (!category) {
        category = this.categoryRepository.create({
          name,
          supplierCategory: `${supplierId}:${categoryPath}`,
          path: parts.slice(0, parts.indexOf(part) + 1).join(' > '),
          parent,
        });
        category = await this.categoryRepository.save(category);
        // Update cache
        this.categoryCache.set(
          `${name}::${category.supplierCategory}`,
          category,
        );
        this.categoryCache.set(`name::${name}`, category);
        this.logger.debug(`Created category: ${name} (path: ${category.path})`);
      }

      categories.push(category);
      parent = category;
    }

    // Return only the leaf category (most specific)
    return categories.length > 0 ? [categories[categories.length - 1]] : [];
  }

  private async deactivateMissingProducts(
    supplierId: string,
    importStartedAt: Date,
  ): Promise<number> {
    // "Missing from feed" = rows that the current import did NOT touch.
    // Every successful upsert calls productRepository.save(), which updates
    // updated_at via @UpdateDateColumn. So anything still at isActive=true with
    // updated_at older than the import's start time is gone from the feed.
    //
    // This avoids the prior WHERE id NOT IN (array of 90k UUIDs), which blew
    // past PostgreSQL's parameter limit and crashed the whole deactivation step.
    const productsToDeactivate = await this.productRepository.find({
      where: {
        supplierId,
        isActive: true,
        updatedAt: LessThan(importStartedAt),
      },
    });

    for (const product of productsToDeactivate) {
      const oldValues = { ...product };

      product.isActive = false;
      product.deactivatedAt = new Date();
      await this.productRepository.save(product);

      await this.auditService.createAuditLog({
        productId: product.id,
        action: AuditAction.DEACTIVATE,
        oldValues,
        newValues: product,
        userId: null,
      });
    }

    // Trigger channel cleanup for deactivated products (non-blocking, with timeout)
    if (productsToDeactivate.length > 0 && this.channelCleanupService) {
      // this.logger.log(
      //   `Triggering channel cleanup for ${productsToDeactivate.length} deactivated products`,
      // );
      const cleanupTimeout = 5 * 60 * 1000; // 5 minutes
      const cleanupPromise = this.channelCleanupService.cleanupAllChannels();
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error('Channel cleanup timed out after 5min')),
          cleanupTimeout,
        ),
      );

      Promise.race([cleanupPromise, timeoutPromise])
        .then((result: any) => {
          // this.logger.log(`Channel cleanup completed: ${result.message}`);
        })
        .catch((error) => {
          this.logger.error(`Channel cleanup failed: ${error.message}`);
        });
    }

    return productsToDeactivate.length;
  }

  private getParser(supplierId: string) {
    switch (supplierId) {
      case 'dreamlove':
        return this.dreamloveParser;
      case 'matterhorn':
        return this.matterhornParser;
      case 'mwgrosshandel':
        return this.passionParser;
      default:
        throw new Error(`No parser found for supplier ${supplierId}`);
    }
  }

  // Scheduled imports
  @Cron('0 2 * * *') // Daily at 2 AM
  async runScheduledImports() {
    if (this.scheduledImportInProgress) {
      this.logger.warn(
        'Scheduled import skipped: previous run still in progress',
      );
      return;
    }
    this.scheduledImportInProgress = true;
    try {
      // this.logger.log('Running scheduled imports');
      const suppliers = await this.supplierRepository.find({
        where: { isActive: true },
      });

      for (const supplier of suppliers) {
        await this.triggerImport(supplier.id, false);
      }
    } finally {
      this.scheduledImportInProgress = false;
    }
  }

  // Get import history
  async getImportHistory(supplierId?: string) {
    const where = supplierId ? { supplierId } : {};
    return this.importLogRepository.find({
      where,
      order: { createdAt: 'DESC' },
      take: 50,
    });
  }

  /**
   * Sync categories for all existing products from their raw_data
   * This is useful for populating categories after the category feature was added
   */
  async syncCategoriesForAllProducts(): Promise<{
    success: boolean;
    message: string;
    stats: { total: number; updated: number; errors: number };
  }> {
    const stats = { total: 0, updated: 0, errors: 0 };

    // this.logger.log('Starting category sync for all products');

    // Cursor-based pagination to avoid loading all products into memory
    const pageSize = 1000;
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const batch = await this.productRepository
        .createQueryBuilder('product')
        .where("product.raw_data->>'category' IS NOT NULL")
        .orderBy('product.id')
        .skip(offset)
        .take(pageSize)
        .getMany();

      if (batch.length === 0) {
        hasMore = false;
        break;
      }
      stats.total += batch.length;

      for (const product of batch) {
        try {
          const categoryPath = product.rawData?.category;
          if (categoryPath) {
            const categories = await this.getOrCreateCategories(
              categoryPath,
              product.supplierId,
            );
            if (categories.length > 0) {
              product.categories = categories;
              await this.productRepository.save(product);
              stats.updated++;
            }
          }
        } catch (error) {
          stats.errors++;
          this.logger.error(
            `Failed to sync categories for ${product.internalSku}: ${error.message}`,
          );
        }
      }

      offset += pageSize;
      // this.logger.log(`Category sync progress: ${offset}/${stats.total}+`);
    }

    const message = `Category sync completed: ${stats.updated} products updated, ${stats.errors} errors`;
    // this.logger.log(message);

    return {
      success: stats.errors === 0,
      message,
      stats,
    };
  }
}
