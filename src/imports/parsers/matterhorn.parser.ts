import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { parseStringPromise } from 'xml2js';
import { firstValueFrom } from 'rxjs';
import * as path from 'path';

@Injectable()
export class MatterhornParser {
  private readonly logger = new Logger(MatterhornParser.name);

  constructor(
    private httpService: HttpService,
    private configService: ConfigService,
  ) {}

  async parse(): Promise<any[]> {
    const feedUrl = this.configService.get('suppliers.matterhorn.feedUrl');
    // Path is relative to process.cwd() so it works both locally and inside the
    // Docker container (host /opt/digifun-pim/data is mounted at /app/data).
    const fallbackFile = path.join(
      process.cwd(),
      'data',
      'feeds',
      'matterhorn-products.xml',
    );

    let xmlData: string;

    try {
      // this.logger.log(`Fetching Matterhorn feed from ${feedUrl}`);

      // Try to download XML from URL
      const response = await firstValueFrom(
        this.httpService.get(feedUrl, {
          responseType: 'text',
          timeout: 600000,
        }),
      );

      xmlData = response.data;
      // this.logger.log('Successfully fetched Matterhorn feed from URL');
    } catch (error) {
      // If download fails (e.g., 403 Cloudflare block), use local fallback
      this.logger.warn(`Failed to fetch from URL: ${error.message}`);
      // this.logger.log(`Using fallback file: ${fallbackFile}`);

      const fs = require('fs');
      if (!fs.existsSync(fallbackFile)) {
        throw new Error(
          `Fallback file not found: ${fallbackFile}. Please download the feed manually and place it at this location.`,
        );
      }

      xmlData = fs.readFileSync(fallbackFile, 'utf-8');
      // this.logger.log('Successfully loaded Matterhorn feed from fallback file');
    }

    try {
      // Parse XML
      const result = await parseStringPromise(xmlData, {
        explicitArray: false,
        ignoreAttrs: false, // Changed to false to parse attributes
        attrkey: '$', // Access attributes via $
        normalizeTags: true,
      });

      const products = result?.products?.product || [];
      const productsArray = Array.isArray(products) ? products : [products];

      // this.logger.log(
      //   `Parsed ${productsArray.length} products from Matterhorn`,
      // );

      // Transform to standard format with variants
      const transformedProducts = [];
      for (const product of productsArray) {
        const variants = this.extractVariants(product);
        if (variants.length > 0) {
          transformedProducts.push(...variants);
        } else {
          transformedProducts.push(this.transformProduct(product));
        }
      }

      return transformedProducts;
    } catch (error) {
      this.logger.error(`Failed to parse Matterhorn feed: ${error.message}`);
      throw error;
    }
  }

  private transformProduct(product: any, variant?: any): any {
    // Access the id from attributes
    const productGroupId = product.$?.id || product.id;
    const variantId = variant?.id;

    // Use variant ID as product_id if available, otherwise use product group ID
    const productId = variantId || productGroupId;

    const extractedPrice = this.extractPrice(product, variant);
    const baseProduct = {
      product_id: productId,
      product_group_id: productGroupId, // Store product group ID for Galaxus SKU
      name: product.name,
      description: product.description || '',
      price: extractedPrice,
      _priceRaw: String(extractedPrice),
      stock: variant ? variant.stock : this.getTotalStock(product),
      brand: product.brand || '',
      category: product.category_path || '',
      ean: variant?.ean || product.ean || '',
      images: this.extractImages(product),
      attributes: {
        color: product.color || '',
        type: product.type || '',
        size: variant?.size || '',
        material: product.material || '',
        productGroupId: productGroupId, // Also store in attributes for easy access
      },
    };

    return baseProduct;
  }

  private extractVariants(product: any): any[] {
    const variants = [];

    // Check for options (from Matterhorn XML structure)
    if (product.options && product.options.option) {
      const options = Array.isArray(product.options.option)
        ? product.options.option
        : [product.options.option];

      for (const option of options) {
        const stock = parseInt(option.stock || option.STOCK) || 0;
        if (stock > 0) {
          const variantData = {
            id: option.$?.id || option.id,
            size: option.option_name?.$?.EU || option.option_name || '',
            stock: stock,
            ean: option.ean || '',
          };
          variants.push(this.transformProduct(product, variantData));
        }
      }
    }

    return variants;
  }

  private extractPrice(product: any, variant?: any): number {
    if (variant && variant.price) {
      return parseFloat(variant.price) || 0;
    }

    if (product.prices && product.prices.price) {
      // prices.price is an array of price objects with currency attribute
      const prices = Array.isArray(product.prices.price)
        ? product.prices.price
        : [product.prices.price];

      // Find EUR price
      const eurPrice = prices.find(
        (p) => p.$?.currency === 'EUR' || p.currency === 'EUR',
      );
      if (eurPrice) {
        // Price value could be in _ property or as direct value
        return parseFloat(eurPrice._ || eurPrice) || 0;
      }
    }

    return 0;
  }

  private getTotalStock(product: any): number {
    let totalStock = 0;

    if (product.options && product.options.option) {
      const options = Array.isArray(product.options.option)
        ? product.options.option
        : [product.options.option];

      for (const option of options) {
        totalStock += parseInt(option.stock || option.STOCK) || 0;
      }
    } else if (product.stock) {
      totalStock = parseInt(product.stock) || 0;
    }

    return totalStock;
  }

  private extractImages(product: any): string[] {
    const images = [];

    if (product.images) {
      if (product.images.image_url) {
        const imageUrls = Array.isArray(product.images.image_url)
          ? product.images.image_url
          : [product.images.image_url];

        images.push(...imageUrls.filter((url) => url));
      }

      if (product.images.main_image) {
        images.unshift(product.images.main_image);
      }
    }

    return [...new Set(images)]; // Remove duplicates
  }
}
