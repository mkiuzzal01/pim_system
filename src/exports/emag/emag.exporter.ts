import {
  Injectable,
  Logger,
  Optional,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Product } from '../../database/entities';
import {
  EmagApiClient,
  EmagProductOffer,
  EmagCategory,
} from './emag.api.client';
import { EmagSettingsService } from './emag-settings.service';
import { ExportsGateway } from '../exports.gateway';
import * as ExcelJS from 'exceljs';
import * as path from 'path';
import * as fs from 'fs/promises';
import * as archiver from 'archiver';
import { classifyError } from '../export-error';

export interface EmagExportOptions {
  dryRun?: boolean;
  testMode?: boolean; // Limit to 10 products
  limit?: number;
  categoryId?: number; // Filter by eMAG category
}

export interface EmagExportResult {
  success: boolean;
  message: string;
  stats: {
    total: number;
    created: number;
    updated: number;
    failed: number;
    skipped: number;
  };
  errors: Array<{ sku: string; error: string }>;
  duration: number;
}

@Injectable()
export class EmagExporter {
  private readonly logger = new Logger(EmagExporter.name);
  // Per-export local cache, re-created on each export() call
  private categoryCache: Map<string, number> = new Map();

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private apiClient: EmagApiClient,
    @Inject(forwardRef(() => EmagSettingsService))
    private settingsService: EmagSettingsService,
    @Optional() private exportsGateway?: ExportsGateway,
  ) {}

  async export(options: EmagExportOptions = {}): Promise<EmagExportResult> {
    const startTime = Date.now();
    const stats = {
      total: 0,
      created: 0,
      updated: 0,
      failed: 0,
      skipped: 0,
    };
    const errors: Array<{ sku: string; error: string }> = [];

    if (!this.apiClient.isConfigured()) {
      return {
        success: false,
        message: 'eMAG API credentials not configured',
        stats,
        errors,
        duration: Date.now() - startTime,
      };
    }

    try {
      // Load eMAG categories for mapping
      await this.loadCategories();

      // Load products
      const products = await this.loadProducts(options);
      stats.total = products.length;

      // this.logger.log(`Starting eMAG export for ${products.length} products (testMode: ${options.testMode}, dryRun: ${options.dryRun})`);

      if (products.length === 0) {
        return {
          success: true,
          message: 'No products to export',
          stats,
          errors,
          duration: Date.now() - startTime,
        };
      }

      // Process in batches of 50 (eMAG limit)
      const batchSize = 50;
      for (let i = 0; i < products.length; i += batchSize) {
        const batch = products.slice(i, i + batchSize);
        const batchResults = await this.processBatch(batch, options.dryRun);

        // Update stats
        stats.created += batchResults.created;
        stats.updated += batchResults.updated;
        stats.failed += batchResults.failed;
        stats.skipped += batchResults.skipped;
        errors.push(...batchResults.errors);

        // Emit progress
        this.emitProgress(i + batch.length, products.length, stats);

        // Rate limiting between batches
        if (!options.dryRun && i + batchSize < products.length) {
          await this.delay(1000);
        }
      }

      const duration = Date.now() - startTime;
      const message = options.dryRun
        ? `[DRY RUN] Would export ${stats.total} products: ${stats.created} new, ${stats.updated} updates, ${stats.skipped} skipped`
        : `Export completed in ${(duration / 1000).toFixed(1)}s: ${stats.created} created, ${stats.updated} updated, ${stats.failed} failed, ${stats.skipped} skipped`;

      // this.logger.log(message);

      return {
        success: stats.failed === 0,
        message,
        stats,
        errors,
        duration,
      };
    } catch (error) {
      const errorType = classifyError(error);
      this.logger.error(`eMAG export failed [${errorType}]: ${error.message}`);
      return {
        success: false,
        message: `Export failed: ${error.message}`,
        stats,
        errors,
        duration: Date.now() - startTime,
      };
    }
  }

  private async loadProducts(options: EmagExportOptions): Promise<Product[]> {
    const queryBuilder = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.categories', 'category')
      .where('product.isActive = :isActive', { isActive: true })
      .andWhere('product.price > 0')
      .andWhere('product.stock > 0');

    // Apply limit (testMode = max 10, or custom limit)
    const limit = options.testMode ? 10 : options.limit || 0;
    if (limit > 0) {
      queryBuilder.take(limit);
    }

    // Order by updated date to get newest first
    queryBuilder.orderBy('product.updatedAt', 'DESC');

    return queryBuilder.getMany();
  }

  private async loadCategories(): Promise<void> {
    // Clear cache at start of each export to ensure fresh data
    this.categoryCache.clear();
    try {
      const categories = await this.apiClient.getCategories();

      for (const cat of categories) {
        if (cat.is_allowed === 1) {
          this.categoryCache.set(cat.name.toLowerCase(), cat.id);
        }
      }

      // this.logger.log(
      //   `Loaded ${this.categoryCache.size} allowed eMAG categories`,
      // );
    } catch (error) {
      this.logger.warn(`Failed to load eMAG categories: ${error.message}`);
    }
  }

  private async processBatch(
    products: Product[],
    dryRun?: boolean,
  ): Promise<{
    created: number;
    updated: number;
    failed: number;
    skipped: number;
    errors: Array<{ sku: string; error: string }>;
  }> {
    const result = {
      created: 0,
      updated: 0,
      failed: 0,
      skipped: 0,
      errors: [] as Array<{ sku: string; error: string }>,
    };

    // Convert products to eMAG format
    const emagProducts: EmagProductOffer[] = [];

    for (const product of products) {
      try {
        const emagProduct = await this.convertToEmagProduct(product);
        if (emagProduct) {
          emagProducts.push(emagProduct);
        } else {
          result.skipped++;
          this.logger.debug(
            `Skipped product ${product.internalSku}: No valid category mapping`,
          );
        }
      } catch (error) {
        result.failed++;
        result.errors.push({ sku: product.internalSku, error: error.message });
        this.logger.error(
          `Failed to convert product ${product.internalSku}: ${error.message}`,
        );
      }
    }

    if (dryRun || emagProducts.length === 0) {
      result.created = emagProducts.length;
      return result;
    }

    // Send to eMAG API
    try {
      const response = await this.apiClient.saveProductOffer(emagProducts);

      if (response.isError) {
        // Handle bulk error
        result.failed = emagProducts.length;
        const errorMsg = response.messages.join(', ');
        for (const product of emagProducts) {
          result.errors.push({ sku: `ID:${product.id}`, error: errorMsg });
        }
      } else {
        // Process individual results
        for (const res of response.results || []) {
          if (res.isError) {
            result.failed++;
            result.errors.push({
              sku: `ID:${res.id}`,
              error: res.messages?.join(', ') || 'Unknown error',
            });
          } else {
            result.created++;
          }
        }
      }
    } catch (error) {
      result.failed = emagProducts.length;
      result.errors.push({ sku: 'batch', error: error.message });
    }

    return result;
  }

  private async convertToEmagProduct(
    product: Product,
  ): Promise<EmagProductOffer | null> {
    // Generate a unique numeric ID from the product's internal SKU
    // eMAG requires an integer ID between 1 and 16777215
    const numericId = this.generateNumericId(product.internalSku);

    // Try to find a matching eMAG category
    const categoryId = this.findEmagCategory(product);

    if (!categoryId) {
      // Use a default category for testing (e.g., "Altele" / Other)
      // In production, you'd want proper category mapping
      this.logger.warn(
        `No category mapping for product ${product.internalSku}, using default`,
      );
    }

    // Calculate price with margin and exchange rate (EUR to RON)
    const price = await this.settingsService.calculatePriceAsync(product.price);

    const emagProduct: EmagProductOffer = {
      id: numericId,
      category_id: categoryId || 2140, // Default to a general category
      name: this.truncate(product.title, 255),
      brand: product.brand || 'Generic',
      sale_price: price,
      vat_rate: 0.19, // 19% VAT for Romania
      status: 1, // Active
      stock: [{ warehouse_id: 1, value: product.stock }],
      handling_time: [{ warehouse_id: 1, value: 3 }], // 3 days handling
    };

    // Add EAN if available
    if (product.ean) {
      emagProduct.ean = [product.ean];
    }

    // Add description
    if (product.description) {
      emagProduct.description = this.truncate(product.description, 5000);
    }

    // Add images
    if (product.images && product.images.length > 0) {
      emagProduct.images = product.images.slice(0, 10).map((url, index) => ({
        url,
        display_type: index === 0 ? 1 : 0, // First image is main
      }));
    }

    return emagProduct;
  }

  private generateNumericId(sku: string): number {
    // Convert SKU to a numeric ID
    // PIM SKUs are like "DF00001" - extract the number
    const match = sku.match(/\d+/);
    if (match) {
      return parseInt(match[0], 10);
    }

    // Fallback: hash the SKU to a number
    let hash = 0;
    for (let i = 0; i < sku.length; i++) {
      hash = (hash << 5) - hash + sku.charCodeAt(i);
      hash = hash & hash; // Convert to 32bit integer
    }
    return (Math.abs(hash) % 16777215) + 1;
  }

  private findEmagCategory(product: Product): number | null {
    if (!product.categories || product.categories.length === 0) {
      return null;
    }

    // Try to find a matching category
    for (const category of product.categories) {
      const catName = category.name.toLowerCase();

      // Direct match
      if (this.categoryCache.has(catName)) {
        return this.categoryCache.get(catName);
      }

      // Try partial match
      for (const [emagName, emagId] of this.categoryCache) {
        if (catName.includes(emagName) || emagName.includes(catName)) {
          return emagId;
        }
      }
    }

    return null;
  }

  private truncate(text: string, maxLength: number): string {
    if (!text) return '';
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength - 3) + '...';
  }

  private emitProgress(current: number, total: number, stats: any): void {
    if (this.exportsGateway?.server) {
      this.exportsGateway.emitExportProgress(
        'emag',
        current,
        total,
        `Processing: ${stats.created} created, ${stats.failed} failed`,
        stats,
      );
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async testConnection(): Promise<{
    success: boolean;
    message: string;
    data?: any;
  }> {
    return this.apiClient.testConnection();
  }

  async getCategories(): Promise<EmagCategory[]> {
    return this.apiClient.getCategories();
  }

  async getAllowedCategories(): Promise<EmagCategory[]> {
    return this.apiClient.getAllowedCategories();
  }

  /**
   * Generate XLSX file for eMAG product import
   */
  async generateXlsx(options: { limit?: number } = {}): Promise<{
    success: boolean;
    message: string;
    filePath?: string;
    fileName?: string;
    productCount?: number;
  }> {
    try {
      // this.logger.log('Generating eMAG XLSX export');

      // Load products
      const queryBuilder = this.productRepository
        .createQueryBuilder('product')
        .leftJoinAndSelect('product.categories', 'category')
        .where('product.isActive = :isActive', { isActive: true })
        .andWhere('product.price > 0')
        .andWhere('product.stock > 0')
        .orderBy('product.updatedAt', 'DESC');

      if (options.limit) {
        queryBuilder.take(options.limit);
      }

      const products = await queryBuilder.getMany();

      // this.logger.log(`Generating XLSX for ${products.length} products`);

      // Create workbook
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('eMAG Products');

      // Define columns matching eMAG format
      worksheet.columns = [
        { header: 'Part Number (SKU)', key: 'sku', width: 15 },
        { header: 'PNK (Part Number Key)', key: 'pnk', width: 20 },
        { header: 'Barcode (EAN)', key: 'ean', width: 15 },
        { header: 'Product Name', key: 'name', width: 50 },
        { header: 'Brand', key: 'brand', width: 20 },
        { header: 'Category', key: 'category', width: 30 },
        { header: 'Product Description', key: 'description', width: 60 },
        { header: 'Stock', key: 'stock', width: 10 },
        { header: 'Sale Price', key: 'salePrice', width: 12 },
        { header: 'Product Images Link 1', key: 'image1', width: 50 },
        { header: 'Product Images Link 2', key: 'image2', width: 50 },
        { header: 'Product Images Link 3', key: 'image3', width: 50 },
        { header: 'Product Images Link 4', key: 'image4', width: 50 },
        { header: 'Product Images Link 5', key: 'image5', width: 50 },
        { header: 'Variant / Attributes', key: 'attributes', width: 30 },
        { header: 'Offer ID', key: 'offerId', width: 15 },
        { header: 'Currency', key: 'currency', width: 10 },
        { header: 'VAT (%)', key: 'vat', width: 10 },
        { header: 'Status', key: 'status', width: 10 },
        { header: 'Warranty', key: 'warranty', width: 10 },
        { header: 'Warehouse', key: 'warehouse', width: 15 },
        { header: 'Handling Time (Days)', key: 'handlingTime', width: 18 },
      ];

      // Style header row
      worksheet.getRow(1).font = { bold: true };
      worksheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFE0E0E0' },
      };

      // Get settings for price calculation
      const settings = await this.settingsService.getSettings();
      const margin = Number(settings.margin);
      const exchangeRate = Number(settings.exchangeRate);
      const minPrice = Number(settings.minPrice);

      // Add data rows
      for (const product of products) {
        const numericId = this.generateNumericId(product.internalSku);
        const salePrice = Math.max(
          Math.round(product.price * margin * exchangeRate * 100) / 100,
          minPrice,
        );

        // Get images (up to 5)
        const images = product.images || [];

        // Get category name
        const categoryName = product.categories?.[0]?.name || '';

        // Format attributes
        const attributes = product.attributes
          ? Object.entries(product.attributes)
              .filter(([_, v]) => v)
              .map(([k, v]) => `${k}: ${v}`)
              .join('; ')
          : '';

        worksheet.addRow({
          sku: product.internalSku,
          pnk: '', // Part Number Key - leave empty for new products
          ean: product.ean || '',
          name: this.truncate(product.title, 255),
          brand: product.brand || '',
          category: categoryName,
          description: product.description || '',
          stock: product.stock,
          salePrice: salePrice,
          image1: images[0] || '',
          image2: images[1] || '',
          image3: images[2] || '',
          image4: images[3] || '',
          image5: images[4] || '',
          attributes: attributes,
          offerId: numericId,
          currency: 'RON',
          vat: 19,
          status: 1, // Active
          warranty: 24, // 24 months default
          warehouse: 1,
          handlingTime: 3,
        });
      }

      // Save file
      const exportDir = path.join(process.cwd(), 'exports', 'emag');
      await fs.mkdir(exportDir, { recursive: true });

      const fileName = `emag_products_${new Date().toISOString().split('T')[0]}.xlsx`;
      const filePath = path.join(exportDir, fileName);

      await workbook.xlsx.writeFile(filePath);

      // this.logger.log(`eMAG XLSX export saved to ${fileName}`);

      return {
        success: true,
        message: `Successfully exported ${products.length} products to XLSX`,
        filePath,
        fileName,
        productCount: products.length,
      };
    } catch (error) {
      this.logger.error(`eMAG XLSX export failed: ${error.message}`);
      return {
        success: false,
        message: `Export failed: ${error.message}`,
      };
    }
  }

  /**
   * Get XLSX as buffer for direct download
   */
  async generateXlsxBuffer(options: { limit?: number } = {}): Promise<Buffer> {
    // Load products
    const queryBuilder = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.categories', 'category')
      .where('product.isActive = :isActive', { isActive: true })
      .andWhere('product.price > 0')
      .andWhere('product.stock > 0')
      .orderBy('product.updatedAt', 'DESC');

    if (options.limit) {
      queryBuilder.take(options.limit);
    }

    const products = await queryBuilder.getMany();

    // Create workbook
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('eMAG Products');

    // Define columns
    worksheet.columns = [
      { header: 'Part Number (SKU)', key: 'sku', width: 15 },
      { header: 'PNK (Part Number Key)', key: 'pnk', width: 20 },
      { header: 'Barcode (EAN)', key: 'ean', width: 15 },
      { header: 'Product Name', key: 'name', width: 50 },
      { header: 'Brand', key: 'brand', width: 20 },
      { header: 'Category', key: 'category', width: 30 },
      { header: 'Product Description', key: 'description', width: 60 },
      { header: 'Stock', key: 'stock', width: 10 },
      { header: 'Sale Price', key: 'salePrice', width: 12 },
      { header: 'Product Images Link 1', key: 'image1', width: 50 },
      { header: 'Product Images Link 2', key: 'image2', width: 50 },
      { header: 'Product Images Link 3', key: 'image3', width: 50 },
      { header: 'Product Images Link 4', key: 'image4', width: 50 },
      { header: 'Product Images Link 5', key: 'image5', width: 50 },
      { header: 'Variant / Attributes', key: 'attributes', width: 30 },
      { header: 'Offer ID', key: 'offerId', width: 15 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'VAT (%)', key: 'vat', width: 10 },
      { header: 'Status', key: 'status', width: 10 },
      { header: 'Warranty', key: 'warranty', width: 10 },
      { header: 'Warehouse', key: 'warehouse', width: 15 },
      { header: 'Handling Time (Days)', key: 'handlingTime', width: 18 },
    ];

    // Style header
    worksheet.getRow(1).font = { bold: true };
    worksheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE0E0E0' },
    };

    // Get settings for price calculation
    const settings = await this.settingsService.getSettings();
    const margin = Number(settings.margin);
    const exchangeRate = Number(settings.exchangeRate);
    const minPrice = Number(settings.minPrice);

    // Add rows
    for (const product of products) {
      const numericId = this.generateNumericId(product.internalSku);
      const salePrice = Math.max(
        Math.round(product.price * margin * exchangeRate * 100) / 100,
        minPrice,
      );
      const images = product.images || [];
      const categoryName = product.categories?.[0]?.name || '';
      const attributes = product.attributes
        ? Object.entries(product.attributes)
            .filter(([_, v]) => v)
            .map(([k, v]) => `${k}: ${v}`)
            .join('; ')
        : '';

      worksheet.addRow({
        sku: product.internalSku,
        pnk: '',
        ean: product.ean || '',
        name: this.truncate(product.title, 255),
        brand: product.brand || '',
        category: categoryName,
        description: product.description || '',
        stock: product.stock,
        salePrice: salePrice,
        image1: images[0] || '',
        image2: images[1] || '',
        image3: images[2] || '',
        image4: images[3] || '',
        image5: images[4] || '',
        attributes: attributes,
        offerId: numericId,
        currency: 'RON',
        vat: 19,
        status: 1,
        warranty: 24,
        warehouse: 1,
        handlingTime: 3,
      });
    }

    // Return as buffer
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  /**
   * Generate multiple XLSX files (split by size) and return as ZIP
   * Each XLSX file will be under maxSizeMB (default 5MB for eMAG upload limit)
   */
  async generateSplitXlsxZip(
    options: {
      limit?: number;
      maxSizeMB?: number;
      productsPerFile?: number;
    } = {},
  ): Promise<{
    buffer: Buffer;
    fileName: string;
    fileCount: number;
    productCount: number;
  }> {
    const maxSizeMB = options.maxSizeMB || 4.5; // Stay under 5MB limit
    // Estimate: ~31000 products per 4.5MB based on actual file size (~17MB for ~124000 products)
    const productsPerFile =
      options.productsPerFile || Math.floor(31000 * (maxSizeMB / 4.5));

    // Load all products
    const queryBuilder = this.productRepository
      .createQueryBuilder('product')
      .leftJoinAndSelect('product.categories', 'category')
      .where('product.isActive = :isActive', { isActive: true })
      .andWhere('product.price > 0')
      .andWhere('product.stock > 0')
      .orderBy('product.updatedAt', 'DESC');

    if (options.limit) {
      queryBuilder.take(options.limit);
    }

    const products = await queryBuilder.getMany();
    // this.logger.log(
    //   `Generating split XLSX export for ${products.length} products (${productsPerFile} per file)`,
    // );

    // Get settings for price calculation
    const settings = await this.settingsService.getSettings();
    const margin = Number(settings.margin);
    const exchangeRate = Number(settings.exchangeRate);
    const minPrice = Number(settings.minPrice);

    // Calculate number of files needed
    const fileCount = Math.ceil(products.length / productsPerFile);
    const xlsxBuffers: { name: string; buffer: Buffer }[] = [];

    // Generate XLSX files in batches
    for (let fileIndex = 0; fileIndex < fileCount; fileIndex++) {
      const startIdx = fileIndex * productsPerFile;
      const endIdx = Math.min(startIdx + productsPerFile, products.length);
      const batchProducts = products.slice(startIdx, endIdx);

      const buffer = await this.generateXlsxBufferForProducts(
        batchProducts,
        { margin, exchangeRate, minPrice },
        fileIndex + 1,
        fileCount,
      );

      xlsxBuffers.push({
        name: `emag_products_part${fileIndex + 1}_of_${fileCount}.xlsx`,
        buffer,
      });

      this.logger.log(
        `Generated part ${fileIndex + 1}/${fileCount} with ${batchProducts.length} products`,
      );
    }

    // Create ZIP file
    const zipBuffer = await this.createZipFromBuffers(xlsxBuffers);
    const fileName = `emag_products_${new Date().toISOString().split('T')[0]}_${fileCount}files.zip`;

    this.logger.log(
      `Created ZIP with ${fileCount} XLSX files (${(zipBuffer.length / 1024 / 1024).toFixed(2)} MB)`,
    );

    return {
      buffer: zipBuffer,
      fileName,
      fileCount,
      productCount: products.length,
    };
  }

  /**
   * Generate XLSX buffer for a specific batch of products
   */
  private async generateXlsxBufferForProducts(
    products: Product[],
    priceSettings: { margin: number; exchangeRate: number; minPrice: number },
    partNumber?: number,
    totalParts?: number,
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheetName = partNumber
      ? `eMAG Products Part ${partNumber} of ${totalParts}`
      : 'eMAG Products';
    const worksheet = workbook.addWorksheet(sheetName);

    // Define columns
    worksheet.columns = [
      { header: 'Part Number (SKU)', key: 'sku', width: 15 },
      { header: 'PNK (Part Number Key)', key: 'pnk', width: 20 },
      { header: 'Barcode (EAN)', key: 'ean', width: 15 },
      { header: 'Product Name', key: 'name', width: 50 },
      { header: 'Brand', key: 'brand', width: 20 },
      { header: 'Category', key: 'category', width: 30 },
      { header: 'Product Description', key: 'description', width: 60 },
      { header: 'Stock', key: 'stock', width: 10 },
      { header: 'Sale Price', key: 'salePrice', width: 12 },
      { header: 'Product Images Link 1', key: 'image1', width: 50 },
      { header: 'Product Images Link 2', key: 'image2', width: 50 },
      { header: 'Product Images Link 3', key: 'image3', width: 50 },
      { header: 'Product Images Link 4', key: 'image4', width: 50 },
      { header: 'Product Images Link 5', key: 'image5', width: 50 },
      { header: 'Variant / Attributes', key: 'attributes', width: 30 },
      { header: 'Offer ID', key: 'offerId', width: 15 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'VAT (%)', key: 'vat', width: 10 },
      { header: 'Status', key: 'status', width: 10 },
      { header: 'Warranty', key: 'warranty', width: 10 },
      { header: 'Warehouse', key: 'warehouse', width: 15 },
      { header: 'Handling Time (Days)', key: 'handlingTime', width: 18 },
    ];

    // Style header
    worksheet.getRow(1).font = { bold: true };
    worksheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE0E0E0' },
    };

    const { margin, exchangeRate, minPrice } = priceSettings;

    // Add rows
    for (const product of products) {
      const numericId = this.generateNumericId(product.internalSku);
      const salePrice = Math.max(
        Math.round(product.price * margin * exchangeRate * 100) / 100,
        minPrice,
      );
      const images = product.images || [];
      const categoryName = product.categories?.[0]?.name || '';
      const attributes = product.attributes
        ? Object.entries(product.attributes)
            .filter(([_, v]) => v)
            .map(([k, v]) => `${k}: ${v}`)
            .join('; ')
        : '';

      worksheet.addRow({
        sku: product.internalSku,
        pnk: '',
        ean: product.ean || '',
        name: this.truncate(product.title, 255),
        brand: product.brand || '',
        category: categoryName,
        description: product.description || '',
        stock: product.stock,
        salePrice: salePrice,
        image1: images[0] || '',
        image2: images[1] || '',
        image3: images[2] || '',
        image4: images[3] || '',
        image5: images[4] || '',
        attributes: attributes,
        offerId: numericId,
        currency: 'RON',
        vat: 19,
        status: 1,
        warranty: 24,
        warehouse: 1,
        handlingTime: 3,
      });
    }

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  /**
   * Create a ZIP file from multiple buffers
   */
  private createZipFromBuffers(
    files: { name: string; buffer: Buffer }[],
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];

      const archive = archiver('zip', {
        zlib: { level: 9 }, // Maximum compression
      });

      archive.on('data', (chunk) => chunks.push(chunk));
      archive.on('end', () => resolve(Buffer.concat(chunks)));
      archive.on('error', (err) => reject(err));

      // Add each file to the archive
      for (const file of files) {
        archive.append(file.buffer, { name: file.name });
      }

      archive.finalize();
    });
  }
}
