import {
  Controller,
  Post,
  Get,
  Put,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  Res,
  StreamableFile,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { Response } from 'express';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiBody,
  ApiSecurity,
} from '@nestjs/swagger';
import { JwtOrApiKeyGuard } from '../auth/guards/jwt-or-api-key.guard';
import { ExportsService, ExportType } from './exports.service';
import { ChannelCleanupService } from './channel-cleanup.service';
import { EmagExporter } from './emag/emag.exporter';
import { EmagSettingsService, EmagSettingsDto } from './emag/emag-settings.service';
import { AboutYouMasterType } from '../database/entities/aboutyou-master-mapping.entity';
import { TrendyolApiClient } from './trendyol/trendyol.api.client';
import { AmazonExporter } from './amazon/amazon.exporter';

@ApiTags('exports')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('exports')
@UseGuards(JwtOrApiKeyGuard)
export class ExportsController {
  constructor(
    private exportsService: ExportsService,
    private channelCleanupService: ChannelCleanupService,
    private emagExporter: EmagExporter,
    private emagSettingsService: EmagSettingsService,
    private trendyolApiClient: TrendyolApiClient,
    private amazonExporter: AmazonExporter,
  ) {}

  @Post('trigger/:type')
  @ApiOperation({ summary: 'Trigger manual export' })
  @ApiParam({ name: 'type', enum: ExportType })
  @ApiQuery({
    name: 'uploadToSftp',
    required: false,
    type: Boolean,
    description: 'Upload via SFTP (Galaxus / Nalda). Default: false (local files only)',
  })
  async triggerExport(
    @Param('type') type: ExportType,
    @Query('uploadToSftp') uploadToSftp?: boolean
  ) {
    return this.exportsService.triggerExport(type, true, uploadToSftp || false);
  }

  @Get('history')
  @ApiOperation({ summary: 'Get export history' })
  @ApiQuery({ name: 'type', required: false, enum: ExportType })
  async getExportHistory(@Query('type') type?: ExportType) {
    return this.exportsService.getExportHistory(type);
  }

  @Get('statistics')
  @ApiOperation({ summary: 'Get export statistics' })
  async getExportStats() {
    return this.exportsService.getExportStats();
  }

  @Get('overview')
  @ApiOperation({ summary: 'Export dashboard: PIM products, channel status, recent exports' })
  async getOverview() {
    return this.exportsService.getOverview();
  }

  @Get('nalda/download/:filename')
  @ApiOperation({ summary: 'Download generated Nalda CSV file' })
  async downloadNaldaCsv(
    @Res() res: Response,
    @Param('filename') filename: string,
  ) {
    if (!/^[a-zA-Z0-9_\-\.\:\+]+$/.test(filename) || !filename.endsWith('.csv')) {
      throw new BadRequestException('Invalid filename');
    }
    const filePath = path.join(process.cwd(), 'exports', 'nalda', filename);
    
    try {
      await fs.access(filePath);
    } catch {
      throw new NotFoundException('File not found');
    }
    
    res.download(filePath, filename);
  }

  @Get('trendyol/test')
  @ApiOperation({ summary: 'Test Trendyol API v3 connection (EU)' })
  async testTrendyolConnection() {
    return this.trendyolApiClient.testConnection();
  }

  @Get('amazon/test')
  @ApiOperation({ summary: 'Test Amazon SP-API LWA connection' })
  async testAmazonConnection() {
    return this.amazonExporter.testConnection();
  }

  // Shopify Endpoints

  @Post('shopify/full')
  @ApiOperation({ summary: 'Trigger full Shopify product sync' })
  @ApiQuery({ name: 'testMode', required: false, type: Boolean, description: 'Limit to 10 products for testing' })
  @ApiQuery({ name: 'dryRun', required: false, type: Boolean, description: 'Simulate without making API calls' })
  async triggerShopifyFullExport(
    @Query('testMode') testMode?: boolean,
    @Query('dryRun') dryRun?: boolean,
  ) {
    return this.exportsService.triggerShopifyExport({
      mode: 'full',
      testMode: testMode === true || testMode === 'true' as any,
      dryRun: dryRun === true || dryRun === 'true' as any,
    });
  }

  @Post('shopify/inventory')
  @ApiOperation({ summary: 'Trigger Shopify inventory sync only' })
  @ApiQuery({ name: 'testMode', required: false, type: Boolean, description: 'Limit to 10 products for testing' })
  @ApiQuery({ name: 'dryRun', required: false, type: Boolean, description: 'Simulate without making API calls' })
  async triggerShopifyInventoryExport(
    @Query('testMode') testMode?: boolean,
    @Query('dryRun') dryRun?: boolean,
  ) {
    return this.exportsService.triggerShopifyExport({
      mode: 'inventory',
      testMode: testMode === true || testMode === 'true' as any,
      dryRun: dryRun === true || dryRun === 'true' as any,
    });
  }

  @Get('shopify/mappings')
  @ApiOperation({ summary: 'Get Shopify product mappings' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  async getShopifyMappings(
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.exportsService.getShopifyMappings(limit || 100, offset || 0);
  }

  @Get('shopify/test')
  @ApiOperation({ summary: 'Test Shopify API connection' })
  async testShopifyConnection() {
    return this.exportsService.testShopifyConnection();
  }

  @Post('shopify/batch')
  @ApiOperation({ summary: 'Trigger manual batch sync (syncs 50 products)' })
  @ApiQuery({ name: 'batchSize', required: false, type: Number, description: 'Number of products to sync (default: 50, max: 200)' })
  async triggerShopifyBatchSync(@Query('batchSize') batchSize?: number) {
    const size = Math.min(batchSize || 50, 200); // Cap at 200
    return this.exportsService.triggerShopifyBatchSync(size);
  }

  @Get('shopify/progress')
  @ApiOperation({ summary: 'Get Shopify sync progress' })
  async getShopifySyncProgress() {
    return this.exportsService.getShopifySyncProgress();
  }

  @Post('shopify/mark-for-update')
  @ApiOperation({ summary: 'Mark products with Color/Size for tag update (sets updatedAt)' })
  @ApiQuery({ name: 'suppliers', required: false, type: String, description: 'Comma-separated supplier IDs (matterhorn,mwgrosshandel)' })
  async markProductsForTagUpdate(
    @Query('suppliers') suppliers?: string,
  ) {
    const supplierIds = suppliers ? suppliers.split(',').map(s => s.trim()) : undefined;
    return this.exportsService.markProductsForTagUpdate(supplierIds);
  }

  @Post('shopify/update-tags')
  @ApiOperation({ summary: 'Update tags (Color/Size) for synced products in Shopify' })
  @ApiQuery({ name: 'suppliers', required: false, type: String, description: 'Comma-separated supplier IDs (matterhorn,mwgrosshandel)' })
  @ApiQuery({ name: 'batchSize', required: false, type: Number, description: 'Number of products to process (default: 50, max: 200)' })
  async updateTagsForSyncedProducts(
    @Query('suppliers') suppliers?: string,
    @Query('batchSize') batchSize?: number,
  ) {
    const supplierIds = suppliers ? suppliers.split(',').map(s => s.trim()) : undefined;
    const size = Math.min(batchSize || 50, 200);
    return this.exportsService.updateTagsForSyncedProducts(supplierIds, size);
  }

  @Post('shopify/resync-with-options')
  @ApiOperation({ summary: 'Update tags (Color/Size) for synced products - alias for update-tags' })
  @ApiQuery({ name: 'suppliers', required: false, type: String, description: 'Comma-separated supplier IDs' })
  @ApiQuery({ name: 'batchSize', required: false, type: Number, description: 'Number of products to process (default: 50, max: 200)' })
  async forceResyncWithOptions(
    @Query('suppliers') suppliers?: string,
    @Query('batchSize') batchSize?: number,
  ) {
    const supplierIds = suppliers ? suppliers.split(',').map(s => s.trim()) : undefined;
    const size = Math.min(batchSize || 50, 200);
    return this.exportsService.forceResyncShopifyWithOptions(supplierIds, size);
  }

  @Get('shopify/products-needing-options')
  @ApiOperation({ summary: 'Get products that have Color/Size attributes and are synced to Shopify' })
  @ApiQuery({ name: 'suppliers', required: false, type: String, description: 'Comma-separated supplier IDs' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Limit results (default: 100)' })
  async getProductsNeedingOptionsUpdate(
    @Query('suppliers') suppliers?: string,
    @Query('limit') limit?: number,
  ) {
    const supplierIds = suppliers ? suppliers.split(',').map(s => s.trim()) : undefined;
    return this.exportsService.getProductsNeedingOptionsUpdate(supplierIds, limit || 100);
  }

  @Post('shopify/bulk-update-tags')
  @ApiOperation({ summary: 'Start bulk tag update for ALL products (runs in background until done)' })
  @ApiQuery({ name: 'suppliers', required: false, type: String, description: 'Comma-separated supplier IDs (matterhorn,mwgrosshandel)' })
  @ApiQuery({ name: 'batchSize', required: false, type: Number, description: 'Batch size (default: 100)' })
  async startBulkTagUpdate(
    @Query('suppliers') suppliers?: string,
    @Query('batchSize') batchSize?: number,
  ) {
    const supplierIds = suppliers ? suppliers.split(',').map(s => s.trim()) : undefined;
    return this.exportsService.startBulkTagUpdate(supplierIds, batchSize || 100);
  }

  @Get('shopify/tag-update-progress')
  @ApiOperation({ summary: 'Get progress of bulk tag update' })
  async getBulkTagUpdateProgress() {
    return this.exportsService.getBulkTagUpdateProgress();
  }

  @Post('shopify/stop-bulk-update')
  @ApiOperation({ summary: 'Stop the bulk tag update' })
  async stopBulkTagUpdate() {
    return this.exportsService.stopBulkTagUpdate();
  }

  // Channel Cleanup Endpoints

  @Post('cleanup/all')
  @ApiOperation({ summary: 'Clean up deactivated products from all sales channels' })
  async cleanupAllChannels() {
    return this.channelCleanupService.cleanupAllChannels();
  }

  @Post('cleanup/:channel')
  @ApiOperation({ summary: 'Clean up deactivated products from a specific channel' })
  @ApiParam({ name: 'channel', enum: ['shopify', 'woocommerce', 'temu'] })
  async cleanupChannel(@Param('channel') channel: 'shopify' | 'woocommerce' | 'temu') {
    return this.channelCleanupService.cleanupChannel(channel);
  }

  // eMAG Endpoints

  @Post('emag/export')
  @ApiOperation({ summary: 'Trigger eMAG product export' })
  @ApiQuery({ name: 'testMode', required: false, type: Boolean, description: 'Limit to 10 products for testing' })
  @ApiQuery({ name: 'dryRun', required: false, type: Boolean, description: 'Simulate without making API calls' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Limit number of products' })
  async triggerEmagExport(
    @Query('testMode') testMode?: boolean,
    @Query('dryRun') dryRun?: boolean,
    @Query('limit') limit?: number,
  ) {
    return this.exportsService.triggerEmagExport({
      testMode: testMode === true || testMode === 'true' as any,
      dryRun: dryRun === true || dryRun === 'true' as any,
      limit: limit ? parseInt(limit as any) : undefined,
    });
  }

  @Get('emag/test')
  @ApiOperation({ summary: 'Test eMAG API connection' })
  async testEmagConnection() {
    return this.exportsService.testEmagConnection();
  }

  @Get('emag/categories')
  @ApiOperation({ summary: 'Get all eMAG categories' })
  async getEmagCategories() {
    return this.exportsService.getEmagCategories();
  }

  @Get('emag/categories/allowed')
  @ApiOperation({ summary: 'Get allowed eMAG categories' })
  async getAllowedEmagCategories() {
    return this.exportsService.getAllowedEmagCategories();
  }

  @Get('emag/download')
  @ApiOperation({ summary: 'Download eMAG product list as XLSX' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Limit number of products' })
  async downloadEmagXlsx(
    @Res() res: Response,
    @Query('limit') limit?: number,
  ) {
    const buffer = await this.emagExporter.generateXlsxBuffer({
      limit: limit ? parseInt(limit as any) : undefined,
    });

    const fileName = `emag_products_${new Date().toISOString().split('T')[0]}.xlsx`;

    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': buffer.length,
    });

    res.send(buffer);
  }

  @Get('emag/download-split')
  @ApiOperation({ summary: 'Download eMAG product list as ZIP with split XLSX files (max 5MB each)' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Limit number of products' })
  @ApiQuery({ name: 'maxSizeMB', required: false, type: Number, description: 'Max size per file in MB (default: 5)' })
  @ApiQuery({ name: 'productsPerFile', required: false, type: Number, description: 'Override products per file (default: auto-calculated)' })
  async downloadEmagSplitZip(
    @Res() res: Response,
    @Query('limit') limit?: number,
    @Query('maxSizeMB') maxSizeMB?: number,
    @Query('productsPerFile') productsPerFile?: number,
  ) {
    const result = await this.emagExporter.generateSplitXlsxZip({
      limit: limit ? parseInt(limit as any) : undefined,
      maxSizeMB: maxSizeMB ? parseFloat(maxSizeMB as any) : undefined,
      productsPerFile: productsPerFile ? parseInt(productsPerFile as any) : undefined,
    });

    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${result.fileName}"`,
      'Content-Length': result.buffer.length,
      'X-File-Count': result.fileCount.toString(),
      'X-Product-Count': result.productCount.toString(),
    });

    res.send(result.buffer);
  }

  @Get('emag/settings')
  @ApiOperation({ summary: 'Get eMAG export settings' })
  async getEmagSettings() {
    return this.emagSettingsService.getSettings();
  }

  @Put('emag/settings')
  @ApiOperation({ summary: 'Update eMAG export settings' })
  async updateEmagSettings(@Body() dto: EmagSettingsDto) {
    return this.emagSettingsService.updateSettings(dto);
  }

  // ===============================
  // AboutYou Endpoints
  // ===============================

  @Post('aboutyou/export')
  @ApiOperation({ summary: 'Trigger AboutYou product export' })
  @ApiQuery({ name: 'testMode', required: false, type: Boolean, description: 'Limit to 10 products for testing' })
  @ApiQuery({ name: 'dryRun', required: false, type: Boolean, description: 'Simulate without making API calls' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Limit number of products' })
  @ApiQuery({ name: 'suppliers', required: false, type: String, description: 'Comma-separated supplier IDs' })
  @ApiQuery({ name: 'sandbox', required: false, type: Boolean, description: 'Use sandbox environment' })
  async triggerAboutYouExport(
    @Query('testMode') testMode?: boolean,
    @Query('dryRun') dryRun?: boolean,
    @Query('limit') limit?: number,
    @Query('suppliers') suppliers?: string,
    @Query('sandbox') sandbox?: boolean,
  ) {
    const supplierIds = suppliers ? suppliers.split(',').map(s => s.trim()) : undefined;
    return this.exportsService.triggerAboutYouExport({
      testMode: testMode === true || testMode === 'true' as any,
      dryRun: dryRun === true || dryRun === 'true' as any,
      limit: limit ? parseInt(limit as any) : undefined,
      supplierIds,
      sandbox: sandbox === true || sandbox === 'true' as any,
    });
  }

  @Post('aboutyou/stock')
  @ApiOperation({ summary: 'Trigger AboutYou stock sync' })
  @ApiQuery({ name: 'dryRun', required: false, type: Boolean, description: 'Simulate without making API calls' })
  async triggerAboutYouStockSync(
    @Query('dryRun') dryRun?: boolean,
  ) {
    return this.exportsService.triggerAboutYouStockSync({
      dryRun: dryRun === true || dryRun === 'true' as any,
    });
  }

  @Get('aboutyou/test')
  @ApiOperation({ summary: 'Test AboutYou API connection' })
  async testAboutYouConnection() {
    return this.exportsService.testAboutYouConnection();
  }

  @Get('aboutyou/progress')
  @ApiOperation({ summary: 'Get AboutYou sync progress' })
  async getAboutYouSyncProgress() {
    return this.exportsService.getAboutYouSyncProgress();
  }

  @Get('aboutyou/mappings')
  @ApiOperation({ summary: 'Get AboutYou product mappings' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'offset', required: false, type: Number })
  async getAboutYouMappings(
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    return this.exportsService.getAboutYouMappings(limit || 100, offset || 0);
  }

  @Get('aboutyou/failed')
  @ApiOperation({ summary: 'Get failed AboutYou product exports' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getAboutYouFailedProducts(@Query('limit') limit?: number) {
    return this.exportsService.getAboutYouFailedProducts(limit || 100);
  }

  @Post('aboutyou/retry')
  @ApiOperation({ summary: 'Retry failed AboutYou product exports' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async retryAboutYouFailedProducts(@Query('limit') limit?: number) {
    return this.exportsService.retryAboutYouFailedProducts(limit || 100);
  }

  @Get('aboutyou/master-mappings')
  @ApiOperation({ summary: 'Get AboutYou master data mappings (brands, categories, colors)' })
  @ApiQuery({ name: 'type', required: false, enum: AboutYouMasterType, description: 'Filter by mapping type' })
  async getAboutYouMasterMappings(@Query('type') type?: AboutYouMasterType) {
    return this.exportsService.getAboutYouMasterMappings(type);
  }

  @Post('aboutyou/master-mappings')
  @ApiOperation({ summary: 'Add or update AboutYou master data mapping' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['type', 'pimValue', 'aboutYouId'],
      properties: {
        type: { type: 'string', enum: ['brand', 'category', 'color', 'size'] },
        pimValue: { type: 'string', description: 'Value as it appears in PIM' },
        aboutYouId: { type: 'number', description: 'AboutYou internal ID' },
        aboutYouName: { type: 'string', description: 'Official AboutYou name (optional)' },
      },
    },
  })
  async addAboutYouMasterMapping(
    @Body() body: { type: AboutYouMasterType; pimValue: string; aboutYouId: number; aboutYouName?: string },
  ) {
    return this.exportsService.addAboutYouMasterMapping(
      body.type,
      body.pimValue,
      body.aboutYouId,
      body.aboutYouName,
    );
  }

  @Delete('aboutyou/master-mappings/:id')
  @ApiOperation({ summary: 'Delete AboutYou master data mapping' })
  @ApiParam({ name: 'id', type: String })
  async deleteAboutYouMasterMapping(@Param('id') id: string) {
    return this.exportsService.deleteAboutYouMasterMapping(id);
  }

  @Post('aboutyou/reload-caches')
  @ApiOperation({ summary: 'Reload AboutYou master data caches' })
  async reloadAboutYouCaches() {
    return this.exportsService.reloadAboutYouCaches();
  }
}