import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Product } from '../../database/entities';
import {
  AboutYouProductMapping,
  AboutYouSyncStatus,
} from '../../database/entities/aboutyou-product-mapping.entity';
import {
  AboutYouMasterMapping,
  AboutYouMasterType,
} from '../../database/entities/aboutyou-master-mapping.entity';
import { AboutYouApiClient } from './aboutyou.api.client';
import {
  AboutYouProductInput,
  AboutYouVariant,
  AboutYouPrice,
  AboutYouApiPrice,
  AboutYouImage,
  AboutYouStockUpdate,
  AboutYouExportOptions,
  AboutYouExportResult,
  AboutYouBatchError,
  ABOUTYOU_COUNTRIES,
  AboutYouCountryCode,
} from './aboutyou.types';

@Injectable()
export class AboutYouExporter {
  private readonly logger = new Logger(AboutYouExporter.name);

  // In-memory caches loaded from DB + API
  private brandsCache: Map<string, number> = new Map();
  private categoriesCache: Map<string, number> = new Map();
  private colorsCache: Map<string, number> = new Map();
  private sizesCache: Map<string, number> = new Map();
  private cacheLoaded = false;

  // Export configuration
  private margin: number;
  private defaultCountry: AboutYouCountryCode;
  private enabledCountries: AboutYouCountryCode[];

  // Configurable batch delay with exponential backoff
  private batchDelay = parseInt(process.env.ABOUTYOU_BATCH_DELAY_MS || '2000');
  private consecutiveErrors = 0;

  // Configurable exchange rates (EUR base)
  private exchangeRates: Record<string, number>;

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    @InjectRepository(AboutYouProductMapping)
    private mappingRepository: Repository<AboutYouProductMapping>,
    @InjectRepository(AboutYouMasterMapping)
    private masterMappingRepository: Repository<AboutYouMasterMapping>,
    private apiClient: AboutYouApiClient,
    private configService: ConfigService,
  ) {
    this.margin = parseFloat(
      this.configService.get('ABOUTYOU_MARGIN') || '1.4',
    );
    this.defaultCountry = (this.configService.get('ABOUTYOU_DEFAULT_COUNTRY') ||
      'DE') as AboutYouCountryCode;
    this.enabledCountries = (
      this.configService.get('ABOUTYOU_COUNTRIES') || 'DE'
    )
      .split(',')
      .map((c: string) => c.trim() as AboutYouCountryCode);

    // Load exchange rates from ENV or use defaults
    // Format: ABOUTYOU_EXCHANGE_RATES=CHF:0.95,PLN:4.3,CZK:25
    this.exchangeRates = { EUR: 1.0 }; // Base currency
    const ratesConfig =
      this.configService.get('ABOUTYOU_EXCHANGE_RATES') ||
      'CHF:0.95,PLN:4.3,CZK:25';
    for (const pair of ratesConfig.split(',')) {
      const [currency, rate] = pair.split(':');
      if (currency && rate) {
        this.exchangeRates[currency.trim()] = parseFloat(rate.trim());
      }
    }
  }

  /**
   * Main export method
   */
  async export(
    options: AboutYouExportOptions = {},
  ): Promise<AboutYouExportResult> {
    const startTime = Date.now();
    const stats = {
      total: 0,
      created: 0,
      updated: 0,
      failed: 0,
      skipped: 0,
    };
    const errors: AboutYouBatchError[] = [];
    const batchIds: string[] = [];

    // Switch to sandbox mode if requested
    if (options.sandbox !== undefined) {
      this.apiClient.setSandboxMode(options.sandbox);
    }

    const envLabel = this.apiClient.isSandboxMode() ? 'SANDBOX' : 'LIVE';
    this.logger.log(`Starting AboutYou export (${envLabel} environment)`);

    if (!this.apiClient.isConfigured()) {
      return {
        success: false,
        message: 'AboutYou API not configured',
        duration: Date.now() - startTime,
        stats,
      };
    }

    try {
      // Load master data caches (from DB + API)
      await this.loadMasterDataCaches();

      // Get products to export
      const products = await this.getProductsToExport(options);
      stats.total = products.length;

      if (products.length === 0) {
        return {
          success: true,
          message: 'No products to export',
          duration: Date.now() - startTime,
          stats,
        };
      }

      this.logger.log(
        `Starting AboutYou export of ${products.length} products`,
      );

      // Process in batches
      const batchSize = this.apiClient.getConfig().batchSize;
      for (let i = 0; i < products.length; i += batchSize) {
        const batch = products.slice(i, i + batchSize);
        const batchNumber = Math.floor(i / batchSize) + 1;
        const totalBatches = Math.ceil(products.length / batchSize);

        this.logger.log(
          `Processing batch ${batchNumber}/${totalBatches} (${batch.length} products)`,
        );

        try {
          const transformResults = await this.transformBatch(batch);
          const validProducts: AboutYouProductInput[] = [];
          const skippedProducts: { product: Product; reason: string }[] = [];

          for (let j = 0; j < transformResults.length; j++) {
            const result = transformResults[j];
            if (result.product) {
              validProducts.push(result.product);
            } else {
              skippedProducts.push({
                product: batch[j],
                reason: result.error || 'Unknown',
              });
            }
          }

          stats.skipped += skippedProducts.length;

          // Log skip reasons
          // for (const skipped of skippedProducts) {
          //   this.logger.debug(`Skipped ${skipped.product.internalSku}: ${skipped.reason}`);
          // }

          if (validProducts.length === 0) {
            this.logger.warn(
              `Batch ${batchNumber}: No valid products after transformation`,
            );
            continue;
          }

          if (options.dryRun) {
            // this.logger.log(`[DRY RUN] Would send ${validProducts.length} products to AboutYou`);
            stats.created += validProducts.length;
            continue;
          }

          // Send to AboutYou
          const batchResponse =
            await this.apiClient.createOrUpdateProducts(validProducts);
          batchIds.push(batchResponse.batchRequestId);

          // Products submitted successfully - count them as pending
          // Note: We skip waiting for batch completion due to API limitations
          // Use the batch status endpoint or AboutYou dashboard to check results
          stats.created += validProducts.length;

          // Update mappings as pending with batch ID
          await this.updateMappingsAsPending(
            batch,
            transformResults,
            batchResponse.batchRequestId,
          );

          this.logger.log(
            `Batch ${batchNumber} submitted: ${validProducts.length} products sent (batchId: ${batchResponse.batchRequestId})`,
          );

          this.consecutiveErrors = 0;

          // Wait between batches with configurable delay
          if (i + batchSize < products.length) {
            const delay =
              this.batchDelay * Math.pow(1.5, this.consecutiveErrors);
            // this.logger.debug(`Waiting ${Math.round(delay / 1000)}s before next batch...`);
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
        } catch (batchError) {
          this.consecutiveErrors++;
          this.logger.error(
            `Batch ${batchNumber} failed: ${batchError.message}`,
          );
          stats.failed += batch.length;
          errors.push({
            message: `Batch ${batchNumber} failed: ${batchError.message}`,
          });

          // Mark all products in batch as failed
          await this.markBatchFailed(batch, batchError.message);

          // Wait with backoff before next batch on error
          if (i + batchSize < products.length) {
            const delay =
              this.batchDelay * Math.pow(1.5, this.consecutiveErrors);
            this.logger.debug(
              `Error backoff: waiting ${Math.round(delay / 1000)}s before next batch...`,
            );
            await new Promise((resolve) => setTimeout(resolve, delay));
          }
        }
      }

      const success = stats.failed === 0;
      return {
        success,
        message: success
          ? `Successfully exported ${stats.created} products to AboutYou`
          : `Export completed with ${stats.failed} errors`,
        duration: Date.now() - startTime,
        stats,
        batchIds,
        errors: errors.length > 0 ? errors : undefined,
      };
    } catch (error) {
      this.logger.error(`AboutYou export failed: ${error.message}`);
      return {
        success: false,
        message: `Export failed: ${error.message}`,
        duration: Date.now() - startTime,
        stats,
        errors: [{ message: error.message }],
      };
    }
  }

  /**
   * Export only stock updates (faster, higher rate limit)
   */
  async exportStock(
    options: AboutYouExportOptions = {},
  ): Promise<AboutYouExportResult> {
    const startTime = Date.now();
    const stats = {
      total: 0,
      created: 0,
      updated: 0,
      failed: 0,
      skipped: 0,
    };

    if (!this.apiClient.isConfigured()) {
      return {
        success: false,
        message: 'AboutYou API not configured',
        duration: Date.now() - startTime,
        stats,
      };
    }

    try {
      // Get synced product mappings from DB
      const syncedMappings = await this.mappingRepository.find({
        where: { status: AboutYouSyncStatus.SYNCED },
      });

      if (syncedMappings.length === 0) {
        return {
          success: true,
          message: 'No synced products to update stock for',
          duration: Date.now() - startTime,
          stats,
        };
      }

      const syncedProductIds = syncedMappings.map((m) => m.pimProductId);
      const products = await this.productRepository.find({
        where: { id: In(syncedProductIds), isActive: true },
      });

      stats.total = products.length;

      // Build stock updates
      const stockUpdates: AboutYouStockUpdate[] = [];
      for (const product of products) {
        stockUpdates.push({
          sku: product.internalSku,
          stock: product.stock || 0,
        });
      }

      if (options.dryRun) {
        // this.logger.log(`[DRY RUN] Would update stock for ${stockUpdates.length} SKUs`);
        return {
          success: true,
          message: `[DRY RUN] Would update ${stockUpdates.length} stock levels`,
          duration: Date.now() - startTime,
          stats: { ...stats, updated: stockUpdates.length },
        };
      }

      // Send in batches of 100
      for (let i = 0; i < stockUpdates.length; i += 100) {
        const batch = stockUpdates.slice(i, i + 100);
        await this.apiClient.updateStock(batch);
        stats.updated += batch.length;
      }

      return {
        success: true,
        message: `Updated stock for ${stats.updated} SKUs`,
        duration: Date.now() - startTime,
        stats,
      };
    } catch (error) {
      return {
        success: false,
        message: `Stock update failed: ${error.message}`,
        duration: Date.now() - startTime,
        stats,
      };
    }
  }

  /**
   * Load master data caches from DB first, then API for missing
   */
  private async loadMasterDataCaches(): Promise<void> {
    if (this.cacheLoaded) return;

    try {
      // Load from DB first
      const dbMappings = await this.masterMappingRepository.find({
        where: { isActive: true },
      });

      for (const mapping of dbMappings) {
        const key = mapping.pimValue.toLowerCase();
        switch (mapping.type) {
          case AboutYouMasterType.BRAND:
            this.brandsCache.set(key, mapping.aboutYouId);
            break;
          case AboutYouMasterType.CATEGORY:
            this.categoriesCache.set(key, mapping.aboutYouId);
            break;
          case AboutYouMasterType.COLOR:
            this.colorsCache.set(key, mapping.aboutYouId);
            break;
          case AboutYouMasterType.SIZE:
            this.sizesCache.set(key, mapping.aboutYouId);
            break;
        }
      }

      // this.logger.log(`Loaded ${dbMappings.length} master mappings from DB`);

      // Then load from API and auto-map where possible
      await this.syncMasterDataFromApi();

      this.cacheLoaded = true;
    } catch (error) {
      this.logger.error(`Failed to load master data: ${error.message}`);
      throw new Error(
        'Failed to load AboutYou master data. Check API connection.',
      );
    }
  }

  /**
   * Sync master data from API and auto-map by name
   */
  private async syncMasterDataFromApi(): Promise<void> {
    try {
      // Brands
      const brands = await this.apiClient.getBrands();
      for (const brand of brands) {
        const key = brand.name.toLowerCase();
        if (!this.brandsCache.has(key)) {
          this.brandsCache.set(key, brand.id);
          // Save auto-mapping to DB
          await this.saveMasterMapping(
            AboutYouMasterType.BRAND,
            brand.name,
            brand.id,
            brand.name,
            true,
          );
        }
      }
      // this.logger.log(`Synced ${brands.length} brands from AboutYou API`);

      // Categories
      const categories = await this.apiClient.getCategories();
      for (const cat of categories) {
        const key = cat.name.toLowerCase();
        if (!this.categoriesCache.has(key)) {
          this.categoriesCache.set(key, cat.id);
          await this.saveMasterMapping(
            AboutYouMasterType.CATEGORY,
            cat.name,
            cat.id,
            cat.name,
            true,
          );
        }
        // Also map by path if available
        if (cat.path) {
          const pathKey = cat.path.toLowerCase();
          if (!this.categoriesCache.has(pathKey)) {
            this.categoriesCache.set(pathKey, cat.id);
          }
        }
      }
      // this.logger.log(`Synced ${categories.length} categories from AboutYou API`);

      // Colors
      const colors = await this.apiClient.getColors();
      for (const color of colors) {
        const key = color.name.toLowerCase();
        if (!this.colorsCache.has(key)) {
          this.colorsCache.set(key, color.id);
          await this.saveMasterMapping(
            AboutYouMasterType.COLOR,
            color.name,
            color.id,
            color.name,
            true,
          );
        }
      }
      // this.logger.log(`Synced ${colors.length} colors from AboutYou API`);
    } catch (error) {
      this.logger.warn(`Could not sync master data from API: ${error.message}`);
    }
  }

  /**
   * Save a master mapping to DB
   */
  private async saveMasterMapping(
    type: AboutYouMasterType,
    pimValue: string,
    aboutYouId: number,
    aboutYouName: string,
    isAutoMapped: boolean,
  ): Promise<void> {
    try {
      const existing = await this.masterMappingRepository.findOne({
        where: { type, pimValue },
      });

      if (!existing) {
        await this.masterMappingRepository.save({
          type,
          pimValue,
          aboutYouId,
          aboutYouName,
          isAutoMapped,
          isActive: true,
        });
      }
    } catch (error) {
      // Ignore duplicate key errors
      if (!error.message?.includes('duplicate')) {
        this.logger.error(`Failed to save master mapping: ${error.message}`);
      }
    }
  }

  /**
   * Get products to export based on options
   * Default: Only Matterhorn products (fashion/clothing suitable for AboutYou)
   */
  private async getProductsToExport(
    options: AboutYouExportOptions,
  ): Promise<Product[]> {
    const query = this.productRepository
      .createQueryBuilder('product')
      .where('product.isActive = :isActive', { isActive: true })
      // EAN is REQUIRED by AboutYou - only get products with valid 13-digit EAN
      .andWhere("product.ean ~ '^[0-9]{13}$'")
      // Only get dress products (we only support dress categories currently)
      .andWhere(
        "(LOWER(product.attributes->>'type') LIKE '%kleid%' OR LOWER(product.title) LIKE '%kleid%' OR LOWER(product.title) LIKE '%dress%')",
      );

    // Filter by suppliers - DEFAULT to Matterhorn if not specified
    // AboutYou is a fashion marketplace, Matterhorn has suitable products
    if (options.supplierIds && options.supplierIds.length > 0) {
      query.andWhere('product.supplierId IN (:...supplierIds)', {
        supplierIds: options.supplierIds,
      });
      // this.logger.log(`Filtering by suppliers: ${options.supplierIds.join(', ')}`);
    } else {
      // Default to Matterhorn only - fashion products suitable for AboutYou
      query.andWhere('product.supplierId = :supplierId', {
        supplierId: 'matterhorn',
      });
      // this.logger.log('Defaulting to Matterhorn products only (fashion/clothing)');
    }

    // Filter by brands if specified (for clothing-only export)
    if (options.brands && options.brands.length > 0) {
      query.andWhere('product.brand IN (:...brands)', {
        brands: options.brands,
      });
      // this.logger.log(`Filtering by brands: ${options.brands.join(', ')}`);
    }

    // Exclude already synced products if not updating
    if (!options.createNew) {
      const syncedMappings = await this.mappingRepository.find({
        where: { status: AboutYouSyncStatus.SYNCED },
        select: ['pimProductId'],
      });

      if (syncedMappings.length > 0) {
        const syncedIds = syncedMappings.map((m) => m.pimProductId);
        query.andWhere('CAST(product.id AS TEXT) NOT IN (:...syncedIds)', {
          syncedIds,
        });
      }
    }

    // Apply limit
    if (options.testMode) {
      query.take(10);
    } else if (options.limit) {
      query.take(options.limit);
    }

    query.orderBy('product.createdAt', 'DESC');

    return query.getMany();
  }

  /**
   * Transform a batch of PIM products to AboutYou format
   */
  private async transformBatch(
    products: Product[],
  ): Promise<Array<{ product: AboutYouProductInput | null; error?: string }>> {
    return Promise.all(products.map((p) => this.transformProduct(p)));
  }

  /**
   * Transform a single PIM product to AboutYou API format
   */
  private async transformProduct(
    product: Product,
  ): Promise<{ product: AboutYouProductInput | null; error?: string }> {
    try {
      // Resolve AboutYou IDs
      const brandId = this.resolveBrandId(product.brand);
      if (!brandId) {
        return { product: null, error: `Brand "${product.brand}" not mapped` };
      }

      // Map product category to AboutYou category
      const categoryId = this.mapToAboutYouCategory(product);
      if (!categoryId) {
        return {
          product: null,
          error: `No suitable AboutYou category for product`,
        };
      }

      // Map color from product attributes
      const colorName = (product.attributes?.color as string) || '';
      const colorId = this.mapColorToAboutYouId(colorName);
      if (!colorId) {
        return { product: null, error: `Color "${colorName}" not mappable` };
      }

      // Map size from product attributes
      const sizeName = (product.attributes?.size as string) || '';
      const sizeId = this.mapSizeToAboutYouId(sizeName, categoryId);
      if (!sizeId) {
        return { product: null, error: `Size "${sizeName}" not mappable` };
      }

      // Build and validate images (must be min 1125x1500)
      const images = await this.buildAndValidateImages(product);
      if (images.length === 0) {
        return {
          product: null,
          error: 'No valid images (min 1125x1500 required)',
        };
      }

      // Build prices for all enabled countries
      const prices = this.buildPrices(product);
      if (prices.length === 0) {
        return { product: null, error: 'No valid prices' };
      }

      // Calculate weight (default 300g for clothing)
      const weight = product.attributes?.weight
        ? parseInt(product.attributes.weight as string)
        : 300;

      // Stock quantity
      const quantity = product.stock || 0;

      // EAN is REQUIRED by AboutYou - skip products without valid 13-digit EAN
      const validEan =
        product.ean && /^\d{13}$/.test(product.ean) ? product.ean : null;
      if (!validEan) {
        return {
          product: null,
          error: `No valid EAN (got: ${product.ean || 'none'})`,
        };
      }

      // Build required attributes
      const attributes = this.buildRequiredAttributes(categoryId, product);

      // Build material composition (required for textile products)
      const materialComposition = this.buildMaterialComposition(product);

      const aboutYouProduct: AboutYouProductInput = {
        style_key: product.internalSku,
        sku: product.internalSku,
        ean: validEan,
        name: product.title.substring(0, 200),
        descriptions: { de: product.description?.substring(0, 5000) || '' },
        brand: brandId,
        category: categoryId,
        color: colorId,
        size: sizeId,
        quantity,
        weight,
        countries: this.enabledCountries,
        country_of_origin:
          (product.attributes?.country_of_origin as string) || 'PL', // Matterhorn is from Poland
        attributes,
        prices,
        images,
        material_composition_textile: materialComposition,
      };

      return { product: aboutYouProduct };
    } catch (error) {
      return { product: null, error: error.message };
    }
  }

  /**
   * Map product to appropriate AboutYou category based on Matterhorn product type
   * Returns categoryId or null to skip product
   *
   * NOTE: Currently only supporting DRESS categories to ensure correct attribute mapping.
   * Other categories (tracksuits, tops) need different attribute sets and validation.
   */
  private mapToAboutYouCategory(product: Product): number | null {
    const productType = (
      (product.attributes?.type as string) || ''
    ).toLowerCase();
    const title = product.title.toLowerCase();

    // Skip unsuitable categories first (lingerie, shoes, etc.)
    if (
      productType.includes('bh') ||
      productType.includes('höschen') ||
      productType.includes('string') ||
      productType.includes('soft') ||
      productType.includes('schuhe') ||
      productType.includes('stiefel') ||
      productType.includes('sneaker') ||
      productType.includes('sandal') ||
      productType.includes('set') ||
      productType.includes('sportanzug') ||
      title.includes('trainingsanzug') ||
      title.includes('tracksuit')
    ) {
      return null; // Skip - tracksuits and non-clothing not supported yet
    }

    // Dress categories (most common: 12,855 Alltagskleid)
    if (
      productType.includes('alltagskleid') ||
      productType.includes('kleid') ||
      title.includes('kleid') ||
      title.includes('dress')
    ) {
      if (
        productType.includes('abendkleid') ||
        title.includes('abend') ||
        title.includes('evening')
      ) {
        return 1484; // Evening dress
      }
      if (productType.includes('cocktailkleid') || title.includes('cocktail')) {
        return 1485; // Cocktail dress
      }
      if (productType.includes('langes kleid') || title.includes('maxi')) {
        return 1486; // Maxi dress
      }
      return 1483; // Summer dress (default for Alltagskleid)
    }

    // Skip non-dress categories for now (require different attribute sets)
    // TODO: Add support for tops, blouses, sweaters, jackets when needed
    if (
      productType.includes('bluse') ||
      title.includes('bluse') ||
      title.includes('blouse') ||
      productType.includes('sweater') ||
      productType.includes('pullover') ||
      title.includes('sweater') ||
      title.includes('pullover') ||
      productType.includes('jacke') ||
      title.includes('jacke') ||
      title.includes('jacket')
    ) {
      return null; // Skip for now - need different attribute handling
    }

    // Default to summer dress for remaining fashion items
    return 1483;
  }

  /**
   * Map color name to AboutYou color attribute ID
   * IDs from AboutYou template: fashion_women_tops_jacket_winter_jacket_template
   */
  private mapColorToAboutYouId(colorName: string): number | null {
    const normalized = colorName.toLowerCase().trim();

    // AboutYou official color IDs from template
    const colorMap: Record<string, number> = {
      // German color names
      schwarz: 160515,
      black: 160515,
      weiß: 160521,
      weiss: 160521,
      white: 160521,
      rot: 160491,
      red: 160491,
      blau: 160357,
      blue: 160357,
      navy: 160379,
      dunkelblau: 160379,
      'dark blue': 160379,
      grün: 160429,
      gruen: 160429,
      green: 160429,
      gelb: 160400,
      yellow: 160400,
      pink: 160476,
      rosa: 160480,
      lila: 160449,
      purple: 160449,
      violett: 160462,
      orange: 160469,
      braun: 160381,
      brown: 160381,
      grau: 160415,
      grey: 160415,
      gray: 160415,
      beige: 160344,
      creme: 160345,
      cream: 160345,
      gold: 160413,
      silber: 160414,
      silver: 160414,
      mehrfarbig: 160529,
      multicolor: 160529,
      bunt: 160529,
      multicoloured: 160529,
      bordeaux: 160492,
      weinrot: 160497,
      'wine red': 160497,
      khaki: 160430,
      mint: 160432,
      türkis: 160365,
      turquoise: 160365,
      coral: 160467,
      koralle: 160467,
      nude: 160487,
      taupe: 160354,
      cognac: 160386,
      camel: 160347,
      ivory: 160348,
      elfenbein: 160348,
      anthrazit: 160417,
      anthracite: 160417,
    };

    // Try exact match first
    if (colorMap[normalized]) return colorMap[normalized];

    // Try partial match
    for (const [key, value] of Object.entries(colorMap)) {
      if (normalized.includes(key) || key.includes(normalized)) {
        return value;
      }
    }

    // Default to black if no match
    return 160515;
  }

  /**
   * Map size name to AboutYou size attribute ID
   * IDs from AboutYou template
   */
  private mapSizeToAboutYouId(
    sizeName: string,
    categoryId: number,
  ): number | null {
    const normalized = sizeName.toUpperCase().trim();

    // AboutYou official size IDs from template
    const sizeMap: Record<string, number> = {
      XXXS: 240931,
      XXS: 283150,
      XS: 282835,
      S: 282836,
      M: 282837,
      L: 282838,
      XL: 282839,
      XXL: 282840,
      XXXL: 282841,
      // Combined sizes
      'XS/S': 304289,
      'S/M': 283153,
      'M/L': 304290,
      'L/XL': 283154,
      // Numeric sizes (EU)
      '32': 282807,
      '34': 282808,
      '36': 282809,
      '38': 282810,
      '40': 282811,
      '42': 282812,
      '44': 282813,
      '46': 282814,
      '48': 282815,
      '50': 282816,
      '52': 282817,
      // One size
      'ONE SIZE': 282862,
      ONESIZE: 282862,
      EINHEITSGRÖSSE: 282862,
      UNI: 282862,
    };

    if (sizeMap[normalized]) return sizeMap[normalized];

    // Default to M
    return 282837;
  }

  /**
   * Build and validate images for AboutYou
   * Uses PIM image proxy to ensure minimum 1125x1500 resolution
   */
  private async buildAndValidateImages(product: Product): Promise<string[]> {
    const validUrls: string[] = [];
    const pimBaseUrl =
      this.configService.get('PIM_BASE_URL') || 'https://pim.digifun.store';

    if (!product.images || !Array.isArray(product.images)) {
      return validUrls;
    }

    for (const img of product.images) {
      if (!img || typeof img !== 'string' || !img.startsWith('http')) {
        continue;
      }

      // Skip dreamlove images (usually too low quality even after upscaling)
      if (img.includes('dreamlove')) {
        continue;
      }

      // Use PIM image proxy to resize/upscale for AboutYou requirements
      // Endpoint: /api/img?url=<original>&target=aboutyou&removeBackground=false
      const proxyUrl = `${pimBaseUrl}/api/img?url=${encodeURIComponent(img)}&target=aboutyou&removeBackground=false`;
      validUrls.push(proxyUrl);

      if (validUrls.length >= 10) break;
    }

    return validUrls;
  }

  /**
   * Build required attributes for AboutYou DRESS categories
   * All attribute VALUE IDs extracted from AboutYou summer dress template
   *
   * Required for Summer Dress (1483):
   * - Multipack (1400): 186833 = 1-pack
   * - Pattern (1429): 158432 = Unicolored
   * - Material (1430): 158442 = Jersey
   * - Sleeve length (1432): 158460 = Longsleeve
   * - Type of strap (1433): 158680 = Further straps
   * - Neckline (1435): 158470 = Crew neck
   * - Length (1437): 158487 = Knee-long
   * - Details (1459): 158679 = Another detail
   * - Contains non-textile parts (1469): 158747 = No
   * - Style fit (1712): 180694 = Normal fit
   */
  private buildRequiredAttributes(categoryId: number, product: Product): number[] {
    const attrs = [];

    // 1. Multipack (group 1400)
    // Default to 1-pack
    attrs.push(186833);

    // 2. Pattern (group 1429)
    const pattern = String(product.attributes?.pattern || '').toLowerCase();
    if (pattern.includes('blumen') || pattern.includes('floral')) {
      attrs.push(158433); // Floral / Blumenmuster
    } else if (pattern.includes('streifen') || pattern.includes('striped')) {
      attrs.push(158431); // Striped / Streifen
    } else if (pattern.includes('punkt') || pattern.includes('dot')) {
      attrs.push(158437); // Polka Dot / Gepunktet
    } else if (pattern.includes('tier') || pattern.includes('animal') || pattern.includes('leo')) {
      attrs.push(158435); // Animal Print
    } else {
      attrs.push(158432); // Unicolored (default)
    }

    // 3. Material (group 1430)
    const material = String(product.attributes?.material || '').toLowerCase();
    if (material.includes('samt') || material.includes('velvet')) {
      attrs.push(158452); // Velvet / Samt
    } else if (material.includes('spitze') || material.includes('lace')) {
      attrs.push(158451); // Lace / Spitze
    } else if (material.includes('jeans') || material.includes('denim')) {
      attrs.push(158447); // Denim / Jeans
    } else if (material.includes('chiffon')) {
      attrs.push(158440); // Chiffon
    } else if (material.includes('satin')) {
      attrs.push(158453); // Satin
    } else {
      attrs.push(158442); // Jersey (default)
    }

    // 4. Sleeve length (group 1432)
    const sleeve = String(product.attributes?.sleeve_length || product.attributes?.sleeveLength || '').toLowerCase();
    const title = product.title.toLowerCase();
    if (sleeve.includes('kurz') || sleeve.includes('short') || title.includes('kurzarm') || title.includes('short sleeve')) {
      attrs.push(158458); // Short Sleeve / Kurzarm
    } else if (sleeve.includes('ärmellos') || sleeve.includes('sleeveless') || title.includes('sleeveless') || title.includes('träger')) {
      attrs.push(158455); // Sleeveless / Ärmellos
    } else if (sleeve.includes('3/4') || sleeve.includes('dreiviertel') || title.includes('3/4')) {
      attrs.push(158459); // 3/4 Sleeve / 3/4-Arm
    } else {
      attrs.push(158460); // Longsleeve / Langarm (default)
    }

    // 5. Type of strap (group 1433)
    // Default to Further straps
    attrs.push(158680);

    // 6. Neckline (group 1435)
    const neckline = String(product.attributes?.neckline || '').toLowerCase();
    if (neckline.includes('v-ausschnitt') || neckline.includes('v-neck')) {
      attrs.push(158471); // V-Neck
    } else if (neckline.includes('eckig') || neckline.includes('square')) {
      attrs.push(158474); // Square Neck
    } else if (neckline.includes('off-shoulder') || neckline.includes('schulterfrei')) {
      attrs.push(158477); // Off-shoulder
    } else {
      attrs.push(158470); // Crew neck (default)
    }

    // 7. Length (group 1437)
    const length = String(product.attributes?.length || '').toLowerCase();
    if (length.includes('kurz') || length.includes('short') || title.includes('mini')) {
      attrs.push(158486); // Short / Kurz
    } else if (length.includes('maxi') || length.includes('lang') || title.includes('maxi')) {
      attrs.push(158488); // Maxi
    } else {
      attrs.push(158487); // Knee-long (default)
    }

    // 8. Details (group 1459)
    attrs.push(158679); // Another detail (default)

    // 9. Contains non-textile parts of animal origin (group 1469)
    const animalParts = String(product.attributes?.contains_non_textile_parts || '').toLowerCase();
    if (animalParts.includes('yes') || animalParts.includes('ja')) {
      attrs.push(158746); // Yes
    } else {
      attrs.push(158747); // No (default)
    }

    // 10. Style fit (group 1712)
    const fit = String(product.attributes?.style_fit || product.attributes?.styleFit || '').toLowerCase();
    if (fit.includes('slim') || fit.includes('eng')) {
      attrs.push(180695); // Slim fit
    } else if (fit.includes('loose') || fit.includes('weit')) {
      attrs.push(180696); // Loose fit
    } else {
      attrs.push(180694); // Normal fit (default)
    }

    return attrs;
  }

  /**
   * Build material composition for textile products
   * AboutYou requires numeric IDs from attribute groups:
   * - cluster_id from material_group_name (group 1948)
   * - material_id from material (group 1396)
   */
  private buildMaterialComposition(product: Product): any[] {
    const materialStr = (product.attributes?.material as string) || '';
    const materialLower = materialStr.toLowerCase();

    // Cluster IDs (from material_group_name, group 1948)
    const CLUSTER_COMPOSITION = 164589; // "Composition" - main fabric
    const CLUSTER_LINING = 164593; // "Lining"

    // Material IDs (from material, group 1396)
    const MAT_COTTON = 186653; // "Cotton"
    const MAT_POLYESTER = 237350; // "Polyester - PES"
    const MAT_ELASTANE = 186656; // "Elastane"
    const MAT_VISCOSE = 186710; // "Viscose"
    const MAT_POLYAMIDE = 186692; // "Polyamide - PA"

    // Parse material from product attributes
    // Check for cotton-based
    if (
      materialLower.includes('baumwolle') ||
      materialLower.includes('cotton')
    ) {
      return [
        {
          cluster_id: CLUSTER_COMPOSITION,
          components: [
            { material_id: MAT_COTTON, fraction: 95 },
            { material_id: MAT_ELASTANE, fraction: 5 },
          ],
        },
      ];
    }

    // Check for viscose
    if (
      materialLower.includes('viskose') ||
      materialLower.includes('viscose')
    ) {
      return [
        {
          cluster_id: CLUSTER_COMPOSITION,
          components: [
            { material_id: MAT_VISCOSE, fraction: 95 },
            { material_id: MAT_ELASTANE, fraction: 5 },
          ],
        },
      ];
    }

    // Check for polyamide/nylon
    if (materialLower.includes('polyamid') || materialLower.includes('nylon')) {
      return [
        {
          cluster_id: CLUSTER_COMPOSITION,
          components: [
            { material_id: MAT_POLYAMIDE, fraction: 90 },
            { material_id: MAT_ELASTANE, fraction: 10 },
          ],
        },
      ];
    }

    // Default: Polyester blend (most common for fashion)
    return [
      {
        cluster_id: CLUSTER_COMPOSITION,
        components: [
          { material_id: MAT_POLYESTER, fraction: 90 },
          { material_id: MAT_ELASTANE, fraction: 10 },
        ],
      },
    ];
  }

  /**
   * Resolve size ID from size string
   */
  private resolveSizeId(sizeName: string | undefined): number | null {
    if (!sizeName) return this.DEFAULT_SIZE_ID;
    const normalized = sizeName.toLowerCase().trim();
    return this.sizesCache.get(normalized) || this.DEFAULT_SIZE_ID;
  }

  /**
   * Build image URLs as string array
   */
  private buildImageUrls(product: Product): string[] {
    const urls: string[] = [];
    if (product.images && Array.isArray(product.images)) {
      for (const img of product.images) {
        // images is already string[] in Product entity
        if (img && typeof img === 'string' && img.startsWith('http')) {
          urls.push(img);
        }
      }
    }
    return urls.slice(0, 10); // Max 10 images
  }

  /**
   * Build prices for all enabled countries
   * Note: AboutYou API expects prices in EUR (decimal), not cents!
   */
  private buildPrices(product: Product): AboutYouApiPrice[] {
    const prices: AboutYouApiPrice[] = [];
    // price is a number in the Product entity (in EUR)
    const basePrice = product.price || 0;

    if (basePrice <= 0) return [];

    // Apply margin and round to 2 decimals (EUR, not cents!)
    const priceInEur = Math.round(basePrice * this.margin * 100) / 100;

    for (const countryCode of this.enabledCountries) {
      const countryConfig =
        ABOUTYOU_COUNTRIES[countryCode as AboutYouCountryCode];
      if (countryConfig) {
        prices.push({
          country_code: countryCode,
          retail_price: priceInEur,
        });
      }
    }

    return prices;
  }

  /**
   * Update mappings in DB after batch completion
   */
  private async updateMappingsAfterBatch(
    products: Product[],
    transformResults: Array<{
      product: AboutYouProductInput | null;
      error?: string;
    }>,
    batchStatus: any,
    batchId: string,
  ): Promise<void> {
    for (let i = 0; i < products.length; i++) {
      const product = products[i];
      const transformResult = transformResults[i];

      // Find existing mapping or create new
      let mapping = await this.mappingRepository.findOne({
        where: { pimProductId: product.id },
      });

      if (!mapping) {
        mapping = this.mappingRepository.create({
          pimProductId: product.id,
          pimSku: product.internalSku,
          aboutYouStyleKey: product.internalSku,
        });
      }

      mapping.aboutYouBatchId = batchId;
      mapping.syncAttempts = (mapping.syncAttempts || 0) + 1;

      if (!transformResult.product) {
        // Skipped during transformation
        mapping.status = AboutYouSyncStatus.FAILED;
        mapping.error = transformResult.error;
      } else {
        // Check if this product had an error in the batch response
        const hadError = batchStatus.errors?.some(
          (e: any) =>
            e.style_key === product.internalSku ||
            e.sku === product.internalSku,
        );

        if (hadError) {
          mapping.status = AboutYouSyncStatus.FAILED;
          mapping.error =
            batchStatus.errors.find(
              (e: any) =>
                e.style_key === product.internalSku ||
                e.sku === product.internalSku,
            )?.message || 'Unknown error';
        } else {
          mapping.status = AboutYouSyncStatus.SYNCED;
          mapping.lastSyncedAt = new Date();
          mapping.error = null;
        }
      }

      await this.mappingRepository.save(mapping);
    }
  }

  /**
   * Update mappings as pending after batch submission
   * (Used when we skip waiting for batch completion)
   */
  private async updateMappingsAsPending(
    products: Product[],
    transformResults: Array<{
      product: AboutYouProductInput | null;
      error?: string;
    }>,
    batchId: string,
  ): Promise<void> {
    for (let i = 0; i < products.length; i++) {
      const product = products[i];
      const transformResult = transformResults[i];

      // Find existing mapping or create new
      let mapping = await this.mappingRepository.findOne({
        where: { pimProductId: product.id },
      });

      if (!mapping) {
        mapping = this.mappingRepository.create({
          pimProductId: product.id,
          pimSku: product.internalSku,
          aboutYouStyleKey: product.internalSku,
        });
      }

      mapping.aboutYouBatchId = batchId;
      mapping.syncAttempts = (mapping.syncAttempts || 0) + 1;

      if (!transformResult.product) {
        // Skipped during transformation
        mapping.status = AboutYouSyncStatus.FAILED;
        mapping.error = transformResult.error;
      } else {
        // Successfully sent to API - mark as pending
        mapping.status = AboutYouSyncStatus.PENDING;
        mapping.error = null;
      }

      await this.mappingRepository.save(mapping);
    }
  }

  /**
   * Mark all products in a batch as failed
   */
  private async markBatchFailed(
    products: Product[],
    errorMessage: string,
  ): Promise<void> {
    for (const product of products) {
      let mapping = await this.mappingRepository.findOne({
        where: { pimProductId: product.id },
      });

      if (!mapping) {
        mapping = this.mappingRepository.create({
          pimProductId: product.id,
          pimSku: product.internalSku,
          aboutYouStyleKey: product.internalSku,
        });
      }

      mapping.status = AboutYouSyncStatus.FAILED;
      mapping.error = errorMessage;
      mapping.syncAttempts = (mapping.syncAttempts || 0) + 1;

      await this.mappingRepository.save(mapping);
    }
  }

  /**
   * Build variants for AboutYou
   * Note: PIM stores products flat, not grouped - each product is a single variant
   */
  private buildVariants(product: Product): AboutYouVariant[] {
    const prices = this.calculatePrices(product.price || 0);

    return [
      {
        sku: product.internalSku,
        ean: product.ean || undefined,
        size: (product.attributes?.size as string) || 'One Size',
        stock: product.stock || 0,
        prices,
        weight: product.attributes?.weight
          ? parseInt(product.attributes.weight as string)
          : undefined,
      },
    ];
  }

  /**
   * Calculate prices for all enabled countries
   * Uses configurable exchange rates from ABOUTYOU_EXCHANGE_RATES env var
   */
  private calculatePrices(purchasePrice: number): AboutYouPrice[] {
    const prices: AboutYouPrice[] = [];
    const basePrice = Math.ceil(purchasePrice * this.margin * 100); // EUR in cents

    for (const country of this.enabledCountries) {
      const countryConfig = ABOUTYOU_COUNTRIES[country];
      if (!countryConfig) continue;

      // Apply exchange rate if not EUR
      const exchangeRate = this.exchangeRates[countryConfig.currency] || 1.0;
      const finalPrice = Math.ceil(basePrice * exchangeRate);

      prices.push({
        country,
        currency: countryConfig.currency,
        price: finalPrice,
        tax_rate: countryConfig.taxRate,
      });
    }

    return prices;
  }

  /**
   * Build images array
   */
  private buildImages(product: Product): AboutYouImage[] {
    const images: AboutYouImage[] = [];

    if (product.images && Array.isArray(product.images)) {
      let position = 1;
      for (const img of product.images) {
        const url = typeof img === 'string' ? img : (img as any)?.url;
        if (url) {
          images.push({
            url,
            position: position++,
            type: 'product',
          });
        }
      }
    }

    return images;
  }

  // Default brand ID: amorubi.com = 1773390
  private readonly DEFAULT_BRAND_ID = 1773390;
  // Default category ID: Suspenders = 1421 (closest to lingerie in available categories)
  private readonly DEFAULT_CATEGORY_ID = 1421;
  // Default color ID: Black = 1 (standard color)
  private readonly DEFAULT_COLOR_ID = 1;
  // Default size ID: One Size = 1
  private readonly DEFAULT_SIZE_ID = 1;

  private resolveBrandId(brandName: string | undefined): number | null {
    if (!brandName) return this.DEFAULT_BRAND_ID;
    return (
      this.brandsCache.get(brandName.toLowerCase()) || this.DEFAULT_BRAND_ID
    );
  }

  private resolveCategoryId(categoryName: string | undefined): number | null {
    if (!categoryName) return this.DEFAULT_CATEGORY_ID;
    const resolved = this.categoriesCache.get(categoryName.toLowerCase());
    return resolved || this.DEFAULT_CATEGORY_ID;
  }

  private resolveColorId(colorName: string | undefined): number | null {
    if (!colorName) return this.DEFAULT_COLOR_ID;
    const resolved = this.colorsCache.get(colorName.toLowerCase());
    return resolved || this.DEFAULT_COLOR_ID;
  }

  // ===============================
  // Public API methods
  // ===============================

  async testConnection() {
    return this.apiClient.testConnection();
  }

  async getMappings(limit = 100, offset = 0) {
    return this.mappingRepository.find({
      take: limit,
      skip: offset,
      order: { updatedAt: 'DESC' },
    });
  }

  async getSyncProgress() {
    const total = await this.mappingRepository.count();
    const synced = await this.mappingRepository.count({
      where: { status: AboutYouSyncStatus.SYNCED },
    });
    const failed = await this.mappingRepository.count({
      where: { status: AboutYouSyncStatus.FAILED },
    });
    const pending = await this.mappingRepository.count({
      where: { status: AboutYouSyncStatus.PENDING },
    });

    return { total, synced, failed, pending };
  }

  async getFailedProducts(limit = 100) {
    return this.mappingRepository.find({
      where: { status: AboutYouSyncStatus.FAILED },
      take: limit,
      order: { updatedAt: 'DESC' },
    });
  }

  async retryFailedProducts(limit = 100): Promise<AboutYouExportResult> {
    const startTime = Date.now();
    const stats = {
      total: 0,
      created: 0,
      updated: 0,
      failed: 0,
      skipped: 0,
    };
    const errors: AboutYouBatchError[] = [];
    const batchIds: string[] = [];

    // Get failed mappings
    const failedMappings = await this.mappingRepository.find({
      where: { status: AboutYouSyncStatus.FAILED },
      take: limit,
    });

    if (failedMappings.length === 0) {
      return {
        success: true,
        message: 'No failed products to retry',
        duration: 0,
        stats,
      };
    }

    // Get the actual products by their IDs
    const productIds = failedMappings.map((m) => m.pimProductId);
    const products = await this.productRepository.find({
      where: { id: In(productIds), isActive: true },
    });

    stats.total = products.length;

    if (products.length === 0) {
      return {
        success: true,
        message: 'No active products found for retry',
        duration: Date.now() - startTime,
        stats,
      };
    }

    // this.logger.log(`Retrying ${products.length} failed products`);

    // Load caches if needed
    await this.loadMasterDataCaches();

    // Process in batches
    const batchSize = this.apiClient.getConfig().batchSize;
    for (let i = 0; i < products.length; i += batchSize) {
      const batch = products.slice(i, i + batchSize);
      const batchNumber = Math.floor(i / batchSize) + 1;

      try {
        const transformResults = await this.transformBatch(batch);
        const validProducts: AboutYouProductInput[] = [];

        for (const result of transformResults) {
          if (result.product) {
            validProducts.push(result.product);
          } else {
            stats.skipped++;
          }
        }

        if (validProducts.length === 0) {
          continue;
        }

        const batchResponse =
          await this.apiClient.createOrUpdateProducts(validProducts);
        batchIds.push(batchResponse.batchRequestId);

        const finalStatus = await this.apiClient.waitForBatchCompletion(
          batchResponse.batchRequestId,
          300000,
          5000,
        );

        stats.created += finalStatus.itemsSuccessful || 0;
        stats.failed += finalStatus.itemsFailed || 0;

        if (finalStatus.errors) {
          errors.push(...finalStatus.errors);
        }

        await this.updateMappingsAfterBatch(
          batch,
          transformResults,
          finalStatus,
          batchResponse.batchRequestId,
        );
      } catch (batchError) {
        this.logger.error(
          `Retry batch ${batchNumber} failed: ${batchError.message}`,
        );
        stats.failed += batch.length;
        await this.markBatchFailed(batch, batchError.message);
      }
    }

    const success = stats.failed === 0;
    return {
      success,
      message: success
        ? `Successfully retried ${stats.created} products`
        : `Retry completed with ${stats.failed} errors`,
      duration: Date.now() - startTime,
      stats,
      batchIds,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  async getMasterMappings(type?: AboutYouMasterType) {
    const where = type ? { type, isActive: true } : { isActive: true };
    return this.masterMappingRepository.find({
      where,
      order: { pimValue: 'ASC' },
    });
  }

  async addMasterMapping(
    type: AboutYouMasterType,
    pimValue: string,
    aboutYouId: number,
    aboutYouName?: string,
  ) {
    const existing = await this.masterMappingRepository.findOne({
      where: { type, pimValue },
    });

    if (existing) {
      existing.aboutYouId = aboutYouId;
      existing.aboutYouName = aboutYouName || existing.aboutYouName;
      existing.isAutoMapped = false;
      return this.masterMappingRepository.save(existing);
    }

    return this.masterMappingRepository.save({
      type,
      pimValue,
      aboutYouId,
      aboutYouName,
      isAutoMapped: false,
      isActive: true,
    });
  }

  async deleteMasterMapping(id: string) {
    return this.masterMappingRepository.delete(id);
  }

  /**
   * Reload caches (e.g., after adding new mappings)
   */
  async reloadCaches() {
    this.cacheLoaded = false;
    this.brandsCache.clear();
    this.categoriesCache.clear();
    this.colorsCache.clear();
    this.sizesCache.clear();
    await this.loadMasterDataCaches();
    return { message: 'Caches reloaded' };
  }
}
