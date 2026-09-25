import { Injectable, Logger, Optional } from '@nestjs/common';
import { ShopifyExporter } from './exporters/shopify.exporter';
import { AmorubiExporter } from './exporters/amorubi.exporter';
import { TemuExporter } from './exporters/temu.exporter';

export interface ChannelCleanupResult {
  channel: string;
  success: boolean;
  message: string;
  stats: {
    total: number;
    deactivated: number;
    failed: number;
  };
}

@Injectable()
export class ChannelCleanupService {
  private readonly logger = new Logger(ChannelCleanupService.name);

  constructor(
    @Optional() private shopifyExporter?: ShopifyExporter,
    @Optional() private amorubiExporter?: AmorubiExporter,
    @Optional() private temuExporter?: TemuExporter,
  ) {}

  /**
   * Clean up deactivated products from all sales channels
   * This should be called after products are deactivated in the PIM
   */
  async cleanupAllChannels(): Promise<{
    success: boolean;
    message: string;
    results: ChannelCleanupResult[];
  }> {
    // this.logger.log('Starting channel cleanup for deactivated products');

    const results: ChannelCleanupResult[] = [];
    let overallSuccess = true;

    // 1. Shopify Cleanup
    if (this.shopifyExporter) {
      try {
        const shopifyResult =
          await this.shopifyExporter.unpublishDeactivatedProducts();
        results.push({
          channel: 'shopify',
          success: shopifyResult.success,
          message: shopifyResult.message,
          stats: {
            total: shopifyResult.stats.total,
            deactivated: shopifyResult.stats.unpublished,
            failed: shopifyResult.stats.failed,
          },
        });
        if (!shopifyResult.success) overallSuccess = false;
      } catch (error) {
        this.logger.error(`Shopify cleanup failed: ${error.message}`);
        results.push({
          channel: 'shopify',
          success: false,
          message: `Error: ${error.message}`,
          stats: { total: 0, deactivated: 0, failed: 0 },
        });
        overallSuccess = false;
      }
    }

    // 2. WooCommerce (Amorubi) Cleanup
    if (this.amorubiExporter) {
      try {
        const wooResult =
          await this.amorubiExporter.deactivateInactiveProducts();
        results.push({
          channel: 'woocommerce',
          success: wooResult.success,
          message: wooResult.message,
          stats: wooResult.stats,
        });
        if (!wooResult.success) overallSuccess = false;
      } catch (error) {
        this.logger.error(`WooCommerce cleanup failed: ${error.message}`);
        results.push({
          channel: 'woocommerce',
          success: false,
          message: `Error: ${error.message}`,
          stats: { total: 0, deactivated: 0, failed: 0 },
        });
        overallSuccess = false;
      }
    }

    // 3. TEMU Cleanup (Note: TEMU API may not support product deactivation)
    // TEMU products are typically managed through their seller portal
    // We log a warning for now since TEMU may not have an API endpoint for this
    if (this.temuExporter) {
      this.logger.warn(
        'TEMU product deactivation via API is not yet implemented',
      );
      results.push({
        channel: 'temu',
        success: true,
        message:
          'TEMU API does not support product deactivation - please manage via seller portal',
        stats: { total: 0, deactivated: 0, failed: 0 },
      });
    }

    const totalDeactivated = results.reduce(
      (sum, r) => sum + r.stats.deactivated,
      0,
    );
    const totalFailed = results.reduce((sum, r) => sum + r.stats.failed, 0);

    const message = `Channel cleanup completed: ${totalDeactivated} products deactivated across ${results.length} channels, ${totalFailed} failed`;
    // this.logger.log(message);

    return {
      success: overallSuccess,
      message,
      results,
    };
  }

  /**
   * Clean up a specific channel only
   */
  async cleanupChannel(
    channel: 'shopify' | 'woocommerce' | 'temu',
  ): Promise<ChannelCleanupResult> {
    // this.logger.log(`Starting cleanup for channel: ${channel}`);

    switch (channel) {
      case 'shopify':
        if (!this.shopifyExporter) {
          return {
            channel,
            success: false,
            message: 'Shopify exporter not available',
            stats: { total: 0, deactivated: 0, failed: 0 },
          };
        }
        const shopifyResult =
          await this.shopifyExporter.unpublishDeactivatedProducts();
        return {
          channel,
          success: shopifyResult.success,
          message: shopifyResult.message,
          stats: {
            total: shopifyResult.stats.total,
            deactivated: shopifyResult.stats.unpublished,
            failed: shopifyResult.stats.failed,
          },
        };

      case 'woocommerce':
        if (!this.amorubiExporter) {
          return {
            channel,
            success: false,
            message: 'WooCommerce exporter not available',
            stats: { total: 0, deactivated: 0, failed: 0 },
          };
        }
        const wooResult =
          await this.amorubiExporter.deactivateInactiveProducts();
        return {
          channel,
          success: wooResult.success,
          message: wooResult.message,
          stats: wooResult.stats,
        };

      case 'temu':
        return {
          channel,
          success: true,
          message:
            'TEMU API does not support product deactivation - please manage via seller portal',
          stats: { total: 0, deactivated: 0, failed: 0 },
        };

      default:
        return {
          channel,
          success: false,
          message: `Unknown channel: ${channel}`,
          stats: { total: 0, deactivated: 0, failed: 0 },
        };
    }
  }
}
