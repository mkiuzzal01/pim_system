import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Product } from '../../database/entities';
import { AmazonSpApiClient } from './amazon.sp-api.client';
import { AmazonLwaService } from './amazon.lwa.service';
import { AmazonExportOptions, AmazonExportResult } from './amazon.types';
import { classifyError } from '../export-error';

/**
 * Amazon SP-API listing export (EU marketplace).
 * Full attribute mapping depends on Amazon product type JSON schema — extend per category.
 */
@Injectable()
export class AmazonExporter {
  private readonly logger = new Logger(AmazonExporter.name);

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private lwaService: AmazonLwaService,
    private spApiClient: AmazonSpApiClient,
  ) {}

  async export(options: AmazonExportOptions = {}): Promise<AmazonExportResult> {
    if (!this.lwaService.isConfigured()) {
      return {
        success: false,
        message:
          'Amazon SP-API not configured. Add AMAZON_* env vars from Seller Central developer console.',
      };
    }

    try {
      const cfg = this.lwaService.getConfig();
      const limit = options.testMode ? Math.min(options.limit || 5, 5) : options.limit;

      const products = await this.productRepository.find({
        where: { isActive: true },
        take: limit,
      });

      const stats = { total: products.length, submitted: 0, skipped: 0, failed: 0 };
      const errors: { sku: string; error: string }[] = [];

      for (const product of products) {
        if (!product.ean) {
          stats.skipped++;
          continue;
        }

        const attributes = this.buildMinimalAttributes(product);

        if (options.dryRun) {
          stats.submitted++;
          continue;
        }

        try {
          await this.spApiClient.putListingsItem(
            product.internalSku,
            cfg.defaultProductType,
            attributes,
          );
          stats.submitted++;
        } catch (error) {
          stats.failed++;
          errors.push({ sku: product.internalSku, error: error.message });
          this.logger.warn(`Amazon listing failed for ${product.internalSku}: ${error.message}`);
        }
      }

      return {
        success: stats.failed === 0,
        message: options.dryRun
          ? `Dry run: ${stats.submitted} listings ready for Amazon ${cfg.marketplaceId}`
          : `Amazon: ${stats.submitted} submitted, ${stats.failed} failed, ${stats.skipped} skipped`,
        stats,
        errors: errors.length ? errors : undefined,
      };
    } catch (error) {
      const errorType = classifyError(error);
      this.logger.error(`Amazon export failed [${errorType}]: ${error.message}`);
      return { success: false, message: error.message };
    }
  }

  async testConnection() {
    return this.spApiClient.testConnection();
  }

  /** Minimal OFFER-only style payload — replace with category-specific schema */
  private buildMinimalAttributes(product: Product): Record<string, unknown> {
    return {
      condition_type: [{ value: 'new_new', marketplace_id: this.lwaService.getConfig()?.marketplaceId }],
      purchasable_offer: [
        {
          currency: 'EUR',
          our_price: [{ schedule: [{ value_with_tax: Number(product.price) }] }],
          marketplace_id: this.lwaService.getConfig()?.marketplaceId,
        },
      ],
      fulfillment_availability: [
        {
          fulfillment_channel_code: 'DEFAULT',
          quantity: product.stock,
          marketplace_id: this.lwaService.getConfig()?.marketplaceId,
        },
      ],
      externally_assigned_product_identifier: [
        {
          type: 'ean',
          value: product.ean,
          marketplace_id: this.lwaService.getConfig()?.marketplaceId,
        },
      ],
    };
  }
}
