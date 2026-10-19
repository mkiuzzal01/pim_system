import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bull';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Product } from '../database/entities';
import { Queue } from 'bull';
import { Cron, CronExpression } from '@nestjs/schedule';
import { GalaxusExporter } from './exporters/galaxus.exporter';
import { TemuExporter } from './exporters/temu.exporter';
import { TrendyolExporter } from './exporters/trendyol.exporter';
import { AmorubiExporter } from './exporters/amorubi.exporter';
import { ShopifyExporter } from './exporters/shopify.exporter';
import { EmagExporter } from './emag/emag.exporter';
import { AboutYouExporter } from './aboutyou/aboutyou.exporter';
import { AboutYouExportOptions } from './aboutyou/aboutyou.types';
import { NaldaExporter } from './exporters/nalda.exporter';
import { AmazonExporter } from './amazon/amazon.exporter';
import { AboutYouMasterType } from '../database/entities/aboutyou-master-mapping.entity';
import { ExportsGateway } from './exports.gateway';
import {
  ExportHistory,
  ExportStatus,
} from '../database/entities/ExportHistory.entity';
import { ShopifyExportOptions } from './shopify/shopify.types';
import { EmagExportOptions } from './emag/emag.exporter';

export enum ExportType {
  GALAXUS = 'galaxus',
  NALDA = 'nalda',
  TEMU = 'temu',
  TRENDYOL = 'trendyol',
  AMORUBI = 'amorubi',
  SHOPIFY = 'shopify',
  SHOPIFY_INVENTORY = 'shopify_inventory',
  EMAG = 'emag',
  ABOUTYOU = 'aboutyou',
  ABOUTYOU_STOCK = 'aboutyou_stock',
  AMAZON = 'amazon',
}

export interface ExportJobData {
  type: ExportType;
  manual?: boolean;
  uploadToSftp?: boolean;
}

@Injectable()
export class ExportsService {
  private readonly logger = new Logger(ExportsService.name);
  private exportHistory: any[] = []; // Keep for backward compatibility temporarily

  constructor(
    @InjectQueue('export')
    private exportQueue: Queue,
    private galaxusExporter: GalaxusExporter,
    private naldaExporter: NaldaExporter,
    private temuExporter: TemuExporter,
    private trendyolExporter: TrendyolExporter,
    private amazonExporter: AmazonExporter,
    private amorubiExporter: AmorubiExporter,
    private shopifyExporter: ShopifyExporter,
    private emagExporter: EmagExporter,
    private aboutYouExporter: AboutYouExporter,
    @InjectRepository(ExportHistory)
    private exportHistoryRepository: Repository<ExportHistory>,
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private configService: ConfigService,
    @Optional() private exportsGateway?: ExportsGateway,
  ) {}

  async triggerExport(type: ExportType, manual = true, uploadToSftp = false) {
    // this.logger.log(
    //   `Triggering ${type} export (${manual ? 'manual' : 'scheduled'}, upload: ${uploadToSftp ? 'yes' : 'local only'})`,
    // );

    const job = await this.exportQueue.add('export-products', {
      type,
      manual,
      uploadToSftp,
    });

    return {
      jobId: job.id,
      type,
      status: 'queued',
      message: `${type} export has been queued (${uploadToSftp ? 'with upload' : 'local only'})`,
    };
  }

  async processExport(type: ExportType, uploadToSftp = false) {
    const startTime = new Date();
    let result: any;

    try {
      switch (type) {
        case ExportType.GALAXUS:
          result = await this.galaxusExporter.export({ uploadToSftp });
          break;
        case ExportType.NALDA:
          result = await this.naldaExporter.export({ uploadToSftp });
          break;
        case ExportType.TEMU:
          result = await this.temuExporter.export();
          break;
        case ExportType.TRENDYOL:
          result = await this.trendyolExporter.export();
          break;
        case ExportType.AMAZON:
          result = await this.amazonExporter.export();
          break;
        case ExportType.ABOUTYOU:
          result = await this.aboutYouExporter.export();
          break;
        case ExportType.ABOUTYOU_STOCK:
          result = await this.aboutYouExporter.exportStock();
          break;
        case ExportType.AMORUBI:
          // For Amorubi, we do a sync rather than export
          // Default options: updateStock=true, updateStatus=true, createNew=true, dryRun=false
          result = await this.amorubiExporter.export({
            dryRun: false,
            updateStock: true,
            updateStatus: true,
            createNew: true,
          });
          break;
        case ExportType.SHOPIFY:
          result = await this.shopifyExporter.export({ mode: 'full' });
          break;
        case ExportType.SHOPIFY_INVENTORY:
          result = await this.shopifyExporter.export({ mode: 'inventory' });
          break;
        case ExportType.EMAG:
          result = await this.emagExporter.export({});
          break;
        default:
          throw new Error(`Unknown export type: ${type}`);
      }

      const exportLog = this.buildExportLog(type, startTime, result);
      await this.addToHistory(exportLog);
      this.logger.log(`${type} export completed: ${result.message}`);

      // Emit WebSocket event for completion
      if (this.exportsGateway?.server) {
        this.exportsGateway.emitExportComplete(type, {
          success: result.success,
          message: result.message,
          summary: result.summary || result,
        });
      }

      return exportLog;
    } catch (error) {
      const exportLog = this.buildExportLog(type, startTime, null, error);
      await this.addToHistory(exportLog);
      this.logger.error(`${type} export failed: ${error.message}`);

      // Emit WebSocket event for failure
      if (this.exportsGateway?.server) {
        this.exportsGateway.emitExportFailed(type, error.message);
      }

      throw error;
    }
  }

  private buildExportLog(
    type: ExportType,
    startTime: Date,
    result: any,
    error?: Error,
  ) {
    const endTime = new Date();
    const stats = result?.stats || result?.summary || {};
    const total = result?.productCount ?? stats.total ?? stats.submitted ?? 0;
    const successful =
      stats.submitted ??
      stats.successful ??
      stats.imported ??
      (result?.success && total ? total : 0);
    const failed = stats.failed ?? 0;

    const filePath =
      result?.filePaths?.[0] ||
      (result?.file ? `exports/${type}/${result.file}` : null);

    return {
      type,
      startTime,
      endTime,
      duration: endTime.getTime() - startTime.getTime(),
      success: error ? false : Boolean(result?.success),
      message: error?.message || result?.message || '',
      totalProducts: total,
      processedProducts: total,
      successfulProducts: successful,
      failedProducts: failed,
      error: error?.message || null,
      errorDetails: error ? [{ error: error.message }] : result?.errors || null,
      filePath,
      metadata: {
        message: error?.message || result?.message,
        mode: result?.mode,
        files: result?.files,
        batchRequestId: result?.batchRequestId,
        details: result,
      },
      triggeredBy: 'manual',
    };
  }

  private mapHistoryRow(h: ExportHistory) {
    const message =
      h.metadata?.message ||
      h.error ||
      (h.success ? 'Export completed' : 'Export failed');

    return {
      id: h.id,
      type: h.type,
      success: h.success,
      status: h.status,
      message,
      startTime: h.startedAt?.toISOString(),
      startedAt: h.startedAt?.toISOString(),
      endedAt: h.completedAt?.toISOString(),
      duration: h.durationMs,
      totalProducts: h.totalProducts,
      processedProducts: h.processedProducts,
      successfulProducts: h.successfulProducts,
      failedProducts: h.failedProducts,
      error: h.error,
      filePath: h.filePath,
      fileSize: h.fileSize,
      metadata: h.metadata,
      triggeredBy: h.triggeredBy,
      isTest: h.isTest,
    };
  }

  private async addToHistory(log: any) {
    this.exportHistory.unshift(log);
    if (this.exportHistory.length > 100) {
      this.exportHistory = this.exportHistory.slice(0, 100);
    }

    try {
      const row = this.exportHistoryRepository.create({
        type: log.type,
        status: log.success ? ExportStatus.COMPLETED : ExportStatus.FAILED,
        success: log.success || false,
        startedAt: log.startTime ? new Date(log.startTime) : new Date(),
        completedAt: log.endTime ? new Date(log.endTime) : new Date(),
        totalProducts: log.totalProducts || 0,
        processedProducts: log.processedProducts || log.totalProducts || 0,
        successfulProducts: log.successfulProducts || 0,
        failedProducts: log.failedProducts || 0,
        error: log.error || null,
        errorDetails: log.errorDetails || null,
        metadata: log.metadata || { message: log.message },
        filePath: log.filePath || null,
        fileSize: log.fileSize || null,
        isTest: log.isTest || false,
        triggeredBy: log.triggeredBy || 'manual',
        durationMs: log.duration || null,
      });

      const saved = await this.exportHistoryRepository.save(row);
      log.id = saved.id;
    } catch (error) {
      this.logger.error('Failed to save export history to database:', error);
    }
  }

  async getExportHistory(type?: ExportType) {
    try {
      const whereCondition = type ? { type } : {};
      const history = await this.exportHistoryRepository.find({
        where: whereCondition,
        order: { startedAt: 'DESC' },
        take: 100,
      });

      return history.map((h) => this.mapHistoryRow(h));
    } catch (error) {
      this.logger.error('Failed to get export history from database:', error);
      return this.exportHistory
        .filter((log) => (type ? log.type === type : true))
        .map((log) => ({
          id: log.id,
          ...log,
          startTime: log.startTime?.toISOString?.() || log.startTime,
          message: log.message,
        }));
    }
  }

  async getOverview() {
    const [totalProducts, activeProducts] = await Promise.all([
      this.productRepository.count(),
      this.productRepository.count({ where: { isActive: true } }),
    ]);

    const history = await this.getExportHistory();
    const stats = await this.getExportStats();

    const channels = [
      {
        id: 'galaxus',
        name: 'Galaxus.ch',
        configured: Boolean(this.configService.get('galaxus.sftp.username')),
        mode: 'csv_sftp',
      },
      {
        id: 'nalda',
        name: 'Nalda.ch',
        configured: Boolean(this.configService.get('nalda.sftp.host')),
        mode: 'csv_sftp_vat_incl',
      },
      {
        id: 'trendyol',
        name: 'Trendyol.com',
        configured: Boolean(this.configService.get('trendyol.apiKey')),
        mode: 'api_v3',
      },
      {
        id: 'aboutyou',
        name: 'AboutYou.com',
        configured: Boolean(
          this.configService.get('aboutyou.apiKey') ||
            this.configService.get('aboutyou.sandboxApiKey'),
        ),
        mode: 'api',
      },
      {
        id: 'temu',
        name: 'TEMU EU',
        configured: Boolean(this.configService.get('temu.appKey')),
        mode: 'api',
      },
      {
        id: 'amazon',
        name: 'Amazon SP-API',
        configured: Boolean(this.configService.get('amazon.lwaClientId')),
        mode: 'api',
      },
    ].map((ch) => ({
      ...ch,
      stats: stats.byType[ch.id] || { total: 0, successful: 0, failed: 0 },
      lastExport: stats.byType[ch.id]?.lastExport || null,
    }));

    return {
      products: { total: totalProducts, active: activeProducts },
      exportStats: stats,
      channels,
      recentExports: history.slice(0, 10),
    };
  }

  // Scheduled exports - DISABLED (manual trigger only)
  // @Cron('0 6 * * *') // Daily at 6 AM
  // async runGalaxusExport() {
  //   this.logger.log('Running scheduled Galaxus export');
  //   await this.triggerExport(ExportType.GALAXUS, false);
  // }

  // @Cron('0 7 * * *') // Daily at 7 AM
  // async runTemuExport() {
  //   this.logger.log('Running scheduled TEMU export');
  //   await this.triggerExport(ExportType.TEMU, false);
  // }

  // @Cron('0 8 * * *') // Daily at 8 AM
  // async runTrendyolExport() {
  //   this.logger.log('Running scheduled Trendyol export');
  //   await this.triggerExport(ExportType.TRENDYOL, false);
  // }

  // Shopify-specific export method
  async triggerShopifyExport(options: ShopifyExportOptions) {
    // this.logger.log(
    //   `Triggering Shopify ${options.mode} export (testMode: ${options.testMode}, dryRun: ${options.dryRun})`,
    // );

    const startTime = new Date();

    try {
      const result = await this.shopifyExporter.export(options);

      const exportLog = {
        id: Date.now().toString(),
        type:
          options.mode === 'inventory'
            ? ExportType.SHOPIFY_INVENTORY
            : ExportType.SHOPIFY,
        startTime,
        endTime: new Date(),
        duration: result.duration,
        success: result.success,
        message: result.message,
        details: result,
      };

      await this.addToHistory(exportLog);

      // Emit WebSocket event
      if (this.exportsGateway?.server) {
        this.exportsGateway.emitExportComplete('shopify', {
          success: result.success,
          message: result.message,
          summary: result.stats,
        });
      }

      return result;
    } catch (error) {
      this.logger.error(`Shopify export failed: ${error.message}`);

      if (this.exportsGateway?.server) {
        this.exportsGateway.emitExportFailed('shopify', error.message);
      }

      throw error;
    }
  }

  // Get Shopify mappings
  async getShopifyMappings(limit = 100, offset = 0) {
    return this.shopifyExporter.getExportMappings(limit, offset);
  }

  // Test Shopify connection
  async testShopifyConnection() {
    return this.shopifyExporter.testConnection();
  }

  // Trigger batch sync
  async triggerShopifyBatchSync(batchSize = 50) {
    // this.logger.log(`Triggering Shopify batch sync with ${batchSize} products`);
    return this.shopifyExporter.syncBatch(batchSize);
  }

  // Get Shopify sync progress
  async getShopifySyncProgress() {
    return this.shopifyExporter.getSyncProgress();
  }

  // Mark products with Color/Size for tag update
  async markProductsForTagUpdate(supplierIds?: string[]) {
    // this.logger.log(
    //   `Marking products for tag update (suppliers: ${supplierIds?.join(', ') || 'all'})`,
    // );
    return this.shopifyExporter.markProductsForTagUpdate(supplierIds);
  }

  // Update tags for synced products (sends to Shopify)
  async updateTagsForSyncedProducts(
    supplierIds?: string[],
    batchSize?: number,
  ) {
    // this.logger.log(
    //   `Updating Shopify tags (suppliers: ${supplierIds?.join(', ') || 'all'}, batchSize: ${batchSize || 50})`,
    // );
    return this.shopifyExporter.updateTagsForSyncedProducts(
      supplierIds,
      batchSize,
    );
  }

  // Keep old method name for backwards compatibility
  async forceResyncShopifyWithOptions(
    supplierIds?: string[],
    batchSize?: number,
  ) {
    return this.updateTagsForSyncedProducts(supplierIds, batchSize);
  }

  // Start bulk tag update (runs in background until done)
  async startBulkTagUpdate(supplierIds?: string[], batchSize?: number) {
    // this.logger.log(
    //   `Starting bulk tag update (suppliers: ${supplierIds?.join(', ') || 'all'})`,
    // );
    return this.shopifyExporter.updateAllTagsInBackground(
      supplierIds,
      batchSize,
    );
  }

  // Get bulk tag update progress
  getBulkTagUpdateProgress() {
    return this.shopifyExporter.getBulkTagUpdateProgress();
  }

  // Stop bulk tag update
  stopBulkTagUpdate() {
    return this.shopifyExporter.stopBulkTagUpdate();
  }

  // Get products that need options update
  async getProductsNeedingOptionsUpdate(
    supplierIds?: string[],
    limit?: number,
  ) {
    return this.shopifyExporter.getProductsNeedingOptionsUpdate(
      supplierIds,
      limit,
    );
  }

  // eMAG-specific export method
  async triggerEmagExport(options: EmagExportOptions) {
    // this.logger.log(
    //   `Triggering eMAG export (testMode: ${options.testMode}, dryRun: ${options.dryRun})`,
    // );

    const startTime = new Date();

    try {
      const result = await this.emagExporter.export(options);

      const exportLog = {
        id: Date.now().toString(),
        type: ExportType.EMAG,
        startTime,
        endTime: new Date(),
        duration: result.duration,
        success: result.success,
        message: result.message,
        details: result,
      };

      await this.addToHistory(exportLog);

      // Emit WebSocket event
      if (this.exportsGateway?.server) {
        this.exportsGateway.emitExportComplete('emag', {
          success: result.success,
          message: result.message,
          summary: result.stats,
        });
      }

      return result;
    } catch (error) {
      this.logger.error(`eMAG export failed: ${error.message}`);

      if (this.exportsGateway?.server) {
        this.exportsGateway.emitExportFailed('emag', error.message);
      }

      throw error;
    }
  }

  // Test eMAG connection
  async testEmagConnection() {
    return this.emagExporter.testConnection();
  }

  // Get eMAG categories
  async getEmagCategories() {
    return this.emagExporter.getCategories();
  }

  // Get allowed eMAG categories
  async getAllowedEmagCategories() {
    return this.emagExporter.getAllowedCategories();
  }

  // Export statistics (from database)
  async getExportStats() {
    const all = await this.exportHistoryRepository.find({
      order: { startedAt: 'DESC' },
      take: 500,
    });

    const mapped = all.map((h) => this.mapHistoryRow(h));
    const last24hCutoff = Date.now() - 24 * 60 * 60 * 1000;
    const recentExports = mapped.filter(
      (log) =>
        log.startTime && new Date(log.startTime).getTime() > last24hCutoff,
    );

    const stats: any = {
      total: mapped.length,
      last24h: recentExports.length,
      successful: mapped.filter((log) => log.success).length,
      failed: mapped.filter((log) => !log.success).length,
      byType: {},
      lastExport: mapped[0] || null,
    };

    for (const type of Object.values(ExportType)) {
      const typeExports = mapped.filter((log) => log.type === type);
      stats.byType[type] = {
        total: typeExports.length,
        successful: typeExports.filter((log) => log.success).length,
        failed: typeExports.filter((log) => !log.success).length,
        lastExport: typeExports[0] || null,
      };
    }

    return stats;
  }

  // ===============================
  // AboutYou Export Methods
  // ===============================

  // AboutYou-specific export method
  async triggerAboutYouExport(options: AboutYouExportOptions) {
    // this.logger.log(
    //   `Triggering AboutYou export (testMode: ${options.testMode}, dryRun: ${options.dryRun})`,
    // );

    const startTime = new Date();

    try {
      const result = await this.aboutYouExporter.export(options);

      const exportLog = {
        id: Date.now().toString(),
        type: ExportType.ABOUTYOU,
        startTime,
        endTime: new Date(),
        duration: result.duration,
        success: result.success,
        message: result.message,
        details: result,
      };

      await this.addToHistory(exportLog);

      // Emit WebSocket event
      if (this.exportsGateway?.server) {
        this.exportsGateway.emitExportComplete('aboutyou', {
          success: result.success,
          message: result.message,
          summary: result.stats,
        });
      }

      return result;
    } catch (error) {
      this.logger.error(`AboutYou export failed: ${error.message}`);

      if (this.exportsGateway?.server) {
        this.exportsGateway.emitExportFailed('aboutyou', error.message);
      }

      throw error;
    }
  }

  // AboutYou stock sync
  async triggerAboutYouStockSync(options: AboutYouExportOptions = {}) {
    // this.logger.log('Triggering AboutYou stock sync');
    return this.aboutYouExporter.exportStock(options);
  }

  // Test AboutYou connection
  async testAboutYouConnection() {
    return this.aboutYouExporter.testConnection();
  }

  // Get AboutYou sync progress
  async getAboutYouSyncProgress() {
    return this.aboutYouExporter.getSyncProgress();
  }

  // Get AboutYou mappings
  async getAboutYouMappings(limit = 100, offset = 0) {
    return this.aboutYouExporter.getMappings(limit, offset);
  }

  // Get AboutYou failed products
  async getAboutYouFailedProducts(limit = 100) {
    return this.aboutYouExporter.getFailedProducts(limit);
  }

  // Retry AboutYou failed products
  async retryAboutYouFailedProducts(limit = 100) {
    return this.aboutYouExporter.retryFailedProducts(limit);
  }

  // Get AboutYou master mappings
  async getAboutYouMasterMappings(type?: AboutYouMasterType) {
    return this.aboutYouExporter.getMasterMappings(type);
  }

  // Add AboutYou master mapping
  async addAboutYouMasterMapping(
    type: AboutYouMasterType,
    pimValue: string,
    aboutYouId: number,
    aboutYouName?: string,
  ) {
    return this.aboutYouExporter.addMasterMapping(
      type,
      pimValue,
      aboutYouId,
      aboutYouName,
    );
  }

  // Delete AboutYou master mapping
  async deleteAboutYouMasterMapping(id: string) {
    return this.aboutYouExporter.deleteMasterMapping(id);
  }

  // Reload AboutYou caches
  async reloadAboutYouCaches() {
    return this.aboutYouExporter.reloadCaches();
  }
}
