import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Product } from '../../database/entities';
import { ExportsGateway } from '../exports.gateway';
import axios, { AxiosInstance } from 'axios';

interface WooCommerceProduct {
  id: number;
  name: string;
  sku: string;
  slug?: string;
  permalink?: string;
  status: 'publish' | 'pending' | 'draft' | 'private';
  stock_quantity: number | null;
  manage_stock: boolean;
  stock_status: 'instock' | 'outofstock' | 'onbackorder';
  regular_price: string;
  sale_price?: string;
  categories?: Array<{ id: number; name: string }>;
  images?: Array<{ id: number; src: string }>;
}

export interface SyncResult {
  sku: string;
  wooId?: number;
  status: 'created' | 'updated' | 'deactivated' | 'not_found' | 'error';
  message?: string;
}

@Injectable()
export class AmorubiExporter {
  private readonly logger = new Logger(AmorubiExporter.name);
  private wooClient: AxiosInstance;

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private configService: ConfigService,
    @Optional() private exportsGateway?: ExportsGateway,
  ) {
    // Initialize WooCommerce API client
    const baseURL = this.configService.get('amorubi.woocommerce.url');
    const consumerKey = this.configService.get(
      'amorubi.woocommerce.consumerKey',
    );
    const consumerSecret = this.configService.get(
      'amorubi.woocommerce.consumerSecret',
    );

    if (baseURL && consumerKey && consumerSecret) {
      this.wooClient = axios.create({
        baseURL: `${baseURL}/wp-json/wc/v3`,
        auth: {
          username: consumerKey,
          password: consumerSecret,
        },
        headers: {
          'Content-Type': 'application/json',
        },
      });
    }
  }

  async export(
    options: {
      dryRun?: boolean;
      updateStock?: boolean;
      updateStatus?: boolean;
      createNew?: boolean;
    } = {},
  ): Promise<{
    success: boolean;
    message: string;
    results?: SyncResult[];
    summary?: {
      total: number;
      created: number;
      updated: number;
      deactivated: number;
      notFound: number;
      errors: number;
    };
  }> {
    const {
      dryRun = false,
      updateStock = true,
      updateStatus = true,
      createNew = false,
    } = options;

    if (!this.wooClient) {
      return {
        success: false,
        message: 'WooCommerce API credentials not configured',
      };
    }

    try {
      // this.logger.log(`Starting Amorubi sync (dryRun: ${dryRun}, updateStock: ${updateStock}, updateStatus: ${updateStatus}, createNew: ${createNew})`);

      // Get all products from our database
      const products = await this.productRepository.find({
        relations: ['categories'],
      });

      // this.logger.log(`Found ${products.length} products in PIM database`);

      const results: SyncResult[] = [];
      const summary = {
        total: products.length,
        created: 0,
        updated: 0,
        deactivated: 0,
        notFound: 0,
        errors: 0,
      };

      // Process each product
      let processedCount = 0;
      for (const product of products) {
        try {
          const result = await this.syncProduct(product, {
            dryRun,
            updateStock,
            updateStatus,
            createNew,
          });

          results.push(result);

          // Update summary
          switch (result.status) {
            case 'created':
              summary.created++;
              break;
            case 'updated':
              summary.updated++;
              break;
            case 'deactivated':
              summary.deactivated++;
              break;
            case 'not_found':
              summary.notFound++;
              break;
            case 'error':
              summary.errors++;
              break;
          }

          // Update progress
          processedCount++;
          if (this.exportsGateway?.server && processedCount % 10 === 0) {
            this.exportsGateway.emitExportProgress(
              'amorubi',
              processedCount,
              products.length,
              `Processing: ${summary.created} created, ${summary.updated} updated, ${summary.errors} errors`,
              summary,
            );
          }

          // Add delay to avoid overwhelming the API
          await new Promise((resolve) => setTimeout(resolve, 100));
        } catch (error) {
          this.logger.error(
            `Error syncing product ${product.internalSku}: ${error.message}`,
          );
          results.push({
            sku: product.internalSku,
            status: 'error',
            message: error.message,
          });
          summary.errors++;
        }
      }

      const message = dryRun
        ? `Dry run completed: ${summary.updated} would be updated, ${summary.deactivated} would be deactivated, ${summary.created} would be created`
        : `Sync completed: ${summary.updated} updated, ${summary.deactivated} deactivated, ${summary.created} created, ${summary.notFound} not found, ${summary.errors} errors`;

      // this.logger.log(message);

      return {
        success: true,
        message,
        results,
        summary,
      };
    } catch (error) {
      this.logger.error(`Amorubi sync failed: ${error.message}`);
      return {
        success: false,
        message: `Sync failed: ${error.message}`,
      };
    }
  }

  private async syncProduct(
    product: Product,
    options: {
      dryRun: boolean;
      updateStock: boolean;
      updateStatus: boolean;
      createNew: boolean;
    },
  ): Promise<SyncResult> {
    // Search for product by SKU in WooCommerce
    const wooProduct = await this.findProductBySku(product.internalSku);

    if (!wooProduct) {
      // Product not found in WooCommerce
      if (options.createNew && product.isActive) {
        // Create new product if option is enabled and product is active
        if (!options.dryRun) {
          const created = await this.createProduct(product);

          // Save WooCommerce URL to database
          const wooUrl = this.buildWooCommerceUrl(created);
          await this.saveWooCommerceUrl(product.id, wooUrl);

          return {
            sku: product.internalSku,
            wooId: created.id,
            status: 'created',
            message: `Created new product in WooCommerce`,
          };
        } else {
          return {
            sku: product.internalSku,
            status: 'created',
            message: `Would create new product in WooCommerce`,
          };
        }
      } else {
        return {
          sku: product.internalSku,
          status: 'not_found',
          message: 'Product not found in WooCommerce',
        };
      }
    }

    // Product found - check what needs updating
    const updates: Partial<WooCommerceProduct> = {};
    const updateMessages: string[] = [];

    // Check if status needs updating
    if (options.updateStatus) {
      const targetStatus = product.isActive ? 'publish' : 'draft';
      if (wooProduct.status !== targetStatus) {
        updates.status = targetStatus;
        updateMessages.push(`status: ${wooProduct.status} → ${targetStatus}`);
      }
    }

    // Check if stock needs updating
    if (options.updateStock) {
      // Update stock quantity
      if (
        wooProduct.manage_stock &&
        wooProduct.stock_quantity !== product.stock
      ) {
        updates.stock_quantity = product.stock;
        updates.manage_stock = true;
        updateMessages.push(
          `stock: ${wooProduct.stock_quantity} → ${product.stock}`,
        );
      }

      // Update stock status based on quantity
      const targetStockStatus = product.stock > 0 ? 'instock' : 'outofstock';
      if (wooProduct.stock_status !== targetStockStatus) {
        updates.stock_status = targetStockStatus;
        updateMessages.push(
          `stock_status: ${wooProduct.stock_status} → ${targetStockStatus}`,
        );
      }
    }

    // Check if price needs updating (optional)
    const wooPrice = parseFloat(wooProduct.regular_price || '0');
    if (Math.abs(wooPrice - product.price) > 0.01) {
      updates.regular_price = product.price.toString();
      updateMessages.push(`price: ${wooPrice} → ${product.price}`);
    }

    // Save or update WooCommerce URL if product was found
    if (!options.dryRun && wooProduct) {
      const wooUrl = this.buildWooCommerceUrl(wooProduct);
      await this.saveWooCommerceUrl(product.id, wooUrl);
    }

    // Apply updates if any
    if (Object.keys(updates).length > 0) {
      if (!options.dryRun) {
        await this.updateProduct(wooProduct.id, updates);
        return {
          sku: product.internalSku,
          wooId: wooProduct.id,
          status: product.isActive ? 'updated' : 'deactivated',
          message: `Updated: ${updateMessages.join(', ')}`,
        };
      } else {
        return {
          sku: product.internalSku,
          wooId: wooProduct.id,
          status: product.isActive ? 'updated' : 'deactivated',
          message: `Would update: ${updateMessages.join(', ')}`,
        };
      }
    } else {
      return {
        sku: product.internalSku,
        wooId: wooProduct.id,
        status: 'updated',
        message: 'No changes needed',
      };
    }
  }

  private async findProductBySku(
    sku: string,
  ): Promise<WooCommerceProduct | null> {
    try {
      const response = await this.wooClient.get('/products', {
        params: {
          sku,
          per_page: 1,
        },
      });

      if (response.data && response.data.length > 0) {
        return response.data[0];
      }

      return null;
    } catch (error) {
      if (error.response?.status === 404) {
        return null;
      }
      throw error;
    }
  }

  private async updateProduct(
    productId: number,
    updates: Partial<WooCommerceProduct>,
  ): Promise<WooCommerceProduct> {
    const response = await this.wooClient.put(
      `/products/${productId}`,
      updates,
    );
    return response.data;
  }

  private async createProduct(product: Product): Promise<WooCommerceProduct> {
    const wooProduct: Partial<WooCommerceProduct> = {
      name: product.title,
      sku: product.internalSku,
      status: 'publish',
      regular_price: product.price.toString(),
      manage_stock: true,
      stock_quantity: product.stock,
      stock_status: product.stock > 0 ? 'instock' : 'outofstock',
    };

    // Add description if available
    if (product.description) {
      (wooProduct as any).description = product.description;
    }

    // Add images if available
    if (product.images && product.images.length > 0) {
      wooProduct.images = product.images.map((url, index) => ({
        id: 0, // Will be assigned by WooCommerce
        src: url,
      }));
    }

    const response = await this.wooClient.post('/products', wooProduct);
    return response.data;
  }

  private buildWooCommerceUrl(product: WooCommerceProduct): string {
    // Get the base URL from configuration
    const baseUrl = this.configService.get('amorubi.woocommerce.url');
    if (!baseUrl) {
      return null;
    }
    // Build the product URL (usually the permalink is provided by WooCommerce)
    // If permalink is not available, construct URL using the product slug
    if (product.permalink) {
      return product.permalink;
    }
    // Fallback: construct URL using product ID
    return `${baseUrl}/produkt/${product.slug || `p${product.id}`}/`;
  }

  private async saveWooCommerceUrl(
    productId: string,
    url: string,
  ): Promise<void> {
    if (!url) return;

    try {
      await this.productRepository.update(productId, {
        woocommerceUrl: url,
      });
    } catch (error) {
      this.logger.error(
        `Failed to save WooCommerce URL for product ${productId}: ${error.message}`,
      );
    }
  }

  async testConnection(): Promise<{
    success: boolean;
    message: string;
    storeInfo?: any;
  }> {
    if (!this.wooClient) {
      return {
        success: false,
        message: 'WooCommerce API credentials not configured',
      };
    }

    try {
      // Test connection by fetching store info
      const response = await this.wooClient.get('/system_status');

      return {
        success: true,
        message: 'Successfully connected to WooCommerce API',
        storeInfo: {
          store_name: response.data.settings?.store_name,
          wc_version: response.data.environment?.version,
          currency: response.data.settings?.currency,
        },
      };
    } catch (error) {
      return {
        success: false,
        message: `Connection failed: ${error.message}`,
      };
    }
  }

  // Deactivate products that are marked as inactive in PIM
  async deactivateInactiveProducts(): Promise<{
    success: boolean;
    message: string;
    stats: { total: number; deactivated: number; failed: number };
  }> {
    const stats = { total: 0, deactivated: 0, failed: 0 };

    if (!this.wooClient) {
      return {
        success: false,
        message: 'WooCommerce API credentials not configured',
        stats,
      };
    }

    try {
      // Get all inactive products with WooCommerce URL
      const inactiveProducts = await this.productRepository.find({
        where: {
          isActive: false,
        },
      });

      // Filter to only those with WooCommerce URLs (previously exported)
      const productsWithWooUrl = inactiveProducts.filter(
        (p) => p.woocommerceUrl,
      );
      stats.total = productsWithWooUrl.length;

      // this.logger.log(
      //   `Found ${productsWithWooUrl.length} inactive products with WooCommerce URLs`,
      // );

      for (const product of productsWithWooUrl) {
        try {
          // Find product in WooCommerce
          const wooProduct = await this.findProductBySku(product.internalSku);

          if (wooProduct && wooProduct.status !== 'draft') {
            // Set to draft
            await this.updateProduct(wooProduct.id, { status: 'draft' });
            stats.deactivated++;
            this.logger.debug(
              `Deactivated WooCommerce product: ${product.internalSku}`,
            );
          }

          // Rate limiting
          await new Promise((resolve) => setTimeout(resolve, 100));
        } catch (error) {
          stats.failed++;
          this.logger.error(
            `Failed to deactivate WooCommerce product ${product.internalSku}: ${error.message}`,
          );
        }
      }

      return {
        success: stats.failed === 0,
        message: `WooCommerce cleanup: ${stats.deactivated} deactivated, ${stats.failed} failed`,
        stats,
      };
    } catch (error) {
      this.logger.error(`WooCommerce deactivation failed: ${error.message}`);
      return {
        success: false,
        message: `Deactivation failed: ${error.message}`,
        stats,
      };
    }
  }
}
