import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Product } from '../../database/entities';
import * as ExcelJS from 'exceljs';
import * as fs from 'fs/promises';
import * as path from 'path';
import { TrendyolApiClient } from '../trendyol/trendyol.api.client';
import {
  TrendyolExportOptions,
  TrendyolExportResult,
  TrendyolProductItem,
} from '../trendyol/trendyol.types';
import { classifyError } from '../export-error';

@Injectable()
export class TrendyolExporter {
  private readonly logger = new Logger(TrendyolExporter.name);

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private configService: ConfigService,
    private trendyolApi: TrendyolApiClient,
  ) {}

  async export(options: TrendyolExportOptions = {}): Promise<TrendyolExportResult> {
    const useApi =
      this.trendyolApi.isConfigured() && options.useExcelFallback !== true;

    if (useApi) {
      return this.exportViaApi(options);
    }

    this.logger.warn(
      'Trendyol API credentials not set — falling back to Excel export. ' +
        'Set TRENDYOL_SUPPLIER_ID, TRENDYOL_API_KEY, TRENDYOL_API_SECRET for v3 API.',
    );
    return this.exportViaExcel(options);
  }

  private async exportViaApi(options: TrendyolExportOptions): Promise<TrendyolExportResult> {
    try {
      const cfg = this.trendyolApi.getConfig();

      if (!cfg.defaultBrandId || !cfg.defaultCategoryId) {
        return {
          success: false,
          message:
            'Trendyol API requires TRENDYOL_DEFAULT_BRAND_ID and TRENDYOL_DEFAULT_CATEGORY_ID',
          mode: 'api',
        };
      }

      const limit = options.testMode ? Math.min(options.limit || 10, 10) : options.limit;
      const products = await this.productRepository.find({
        where: { isActive: true },
        relations: ['categories'],
        take: limit,
      });

      const items: TrendyolProductItem[] = [];
      let skipped = 0;

      for (const product of products) {
        if (!product.ean) {
          skipped++;
          continue;
        }

        const salePrice = this.calculateTrendyolPrice(product);
        const listPrice = Math.round(salePrice * 1.15 * 100) / 100;

        items.push({
          barcode: product.ean,
          title: product.title?.slice(0, 100) || product.internalSku,
          productMainId: product.internalSku,
          brandId: cfg.defaultBrandId,
          categoryId: cfg.defaultCategoryId,
          quantity: Math.max(product.stock, 0),
          stockCode: product.internalSku,
          dimensionalWeight: 1,
          description: (product.description || product.title || '').slice(0, 30000),
          currencyType: cfg.currencyType,
          listPrice,
          salePrice,
          vatRate: cfg.vatRate,
          cargoCompanyId: cfg.cargoCompanyId,
          images: (product.images || [])
            .filter(Boolean)
            .slice(0, 8)
            .map((url) => ({ url })),
        });
      }

      if (options.dryRun) {
        return {
          success: true,
          message: `Dry run: would submit ${items.length} products to Trendyol API`,
          mode: 'api',
          stats: { total: products.length, submitted: items.length, skipped, failed: 0 },
        };
      }

      const batchSize = 100;
      let submitted = 0;
      let failed = 0;
      let lastBatchId: string | undefined;

      for (let i = 0; i < items.length; i += batchSize) {
        const chunk = items.slice(i, i + batchSize);
        try {
          const response = await this.trendyolApi.createProducts({ items: chunk });
          lastBatchId = response.batchRequestId;
          submitted += chunk.length;
        } catch (error) {
          failed += chunk.length;
          this.logger.error(`Trendyol batch failed: ${error.message}`);
        }
      }

      return {
        success: failed === 0,
        message: `Trendyol API: submitted ${submitted} products (${failed} failed)`,
        mode: 'api',
        batchRequestId: lastBatchId,
        stats: {
          total: products.length,
          submitted,
          skipped,
          failed,
        },
      };
    } catch (error) {
      const errorType = classifyError(error);
      this.logger.error(`Trendyol API export failed [${errorType}]: ${error.message}`);
      return { success: false, message: error.message, mode: 'api' };
    }
  }

  private async exportViaExcel(
    options: TrendyolExportOptions,
  ): Promise<TrendyolExportResult> {
    try {
      const products = await this.productRepository.find({
        where: { isActive: true },
        relations: ['categories'],
        take: options.testMode ? 10 : options.limit,
      });

      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet('Products');

      worksheet.columns = [
        { header: 'Product URL', key: 'productUrl', width: 50 },
        { header: 'Barcode', key: 'barcode', width: 20 },
        { header: 'Model Code', key: 'modelCode', width: 20 },
        { header: 'Price', key: 'price', width: 15 },
        { header: 'Stock', key: 'stock', width: 10 },
        { header: 'Brand', key: 'brand', width: 20 },
        { header: 'Title', key: 'title', width: 50 },
        { header: 'Category', key: 'category', width: 30 },
      ];

      worksheet.getRow(1).font = { bold: true };

      for (const product of products) {
        worksheet.addRow({
          productUrl: product.woocommerceUrl || '',
          barcode: product.ean || '',
          modelCode: product.internalSku,
          price: this.calculateTrendyolPrice(product),
          stock: product.stock,
          brand: product.brand || '',
          title: product.title,
          category: product.categories?.[0]?.name || '',
        });
      }

      const exportDir = path.join(process.cwd(), 'exports', 'trendyol');
      await fs.mkdir(exportDir, { recursive: true });
      const fileName = `trendyol_export_${new Date().toISOString().split('T')[0]}.xlsx`;
      const filePath = path.join(exportDir, fileName);
      await workbook.xlsx.writeFile(filePath);

      return {
        success: true,
        message: `Excel export: ${products.length} products → exports/trendyol/${fileName}`,
        mode: 'excel',
        file: fileName,
        stats: { total: products.length, submitted: products.length, skipped: 0, failed: 0 },
      };
    } catch (error) {
      return { success: false, message: error.message, mode: 'excel' };
    }
  }

  async testConnection() {
    return this.trendyolApi.testConnection();
  }

  private calculateTrendyolPrice(product: Product): number {
    const margin = parseFloat(
      this.configService.get<string>('trendyol.margin') || '1.25',
    );
    const minPrice = parseFloat(
      this.configService.get<string>('trendyol.minPrice') || '25',
    );
    return Math.max(Number(product.price) * margin, minPrice);
  }
}
