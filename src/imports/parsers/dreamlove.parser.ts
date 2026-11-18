import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { parse } from 'csv-parse/sync';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class DreamloveParser {
  private readonly logger = new Logger(DreamloveParser.name);

  constructor(
    private httpService: HttpService,
    private configService: ConfigService,
  ) {}

  async parse(): Promise<any[]> {
    const feedUrl = this.configService.get('suppliers.dreamlove.feedUrl');
    // this.logger.log(`Fetching Dreamlove feed from ${feedUrl}`);

    try {
      // Download CSV
      const response = await firstValueFrom(
        this.httpService.get(feedUrl, {
          responseType: 'text',
          timeout: 600000,
        }),
      );

      // Parse CSV
      const records = parse(response.data, {
        delimiter: ';',
        columns: true,
        skip_empty_lines: true,
        encoding: 'utf8',
        relax_quotes: true,
      });

      // this.logger.log(`Parsed ${records.length} products from Dreamlove`);

      // Transform to standard format
      return records.map((record) => this.transformProduct(record));
    } catch (error) {
      this.logger.error(`Failed to parse Dreamlove feed: ${error.message}`);
      throw error;
    }
  }

  private transformProduct(record: any): any {
    return {
      product_id: record.product_id,
      name: record.name,
      sku: record.sku,
      description: record.description || '',
      price: parseFloat(record.dealer_price) || 0,
      stock: parseInt(record.available_stock) || 0,
      _priceRaw: record.dealer_price,
      brand: record.brand || '',
      category: record.main_category || '',
      ean: record.ean || '',
      images: this.parseImages(record),
      attributes: {
        color: record.color || '',
        size: record.size || '',
        material: record.material || '',
      },
    };
  }

  private parseImages(record: any): string[] {
    const images = [];

    if (record.main_image_url) {
      images.push(record.main_image_url);
    }

    if (
      record.main_image_url_big &&
      record.main_image_url_big !== record.main_image_url
    ) {
      images.push(record.main_image_url_big);
    }

    // Add additional image fields if they exist
    for (let i = 1; i <= 5; i++) {
      const imageField = `image_${i}`;
      if (record[imageField]) {
        images.push(record[imageField]);
      }
    }

    return images;
  }
}
