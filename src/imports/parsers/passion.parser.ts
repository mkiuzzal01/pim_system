import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { parse } from 'csv-parse/sync';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class PassionParser {
  private readonly logger = new Logger(PassionParser.name);

  constructor(
    private httpService: HttpService,
    private configService: ConfigService,
  ) {}

  async parse(): Promise<any[]> {
    const feedUrl = this.configService.get('suppliers.mwgrosshandel.feedUrl');
    // this.logger.log(`Fetching MW Grosshandel/Passion feed from ${feedUrl}`);

    try {
      // Download CSV
      const response = await firstValueFrom(
        this.httpService.get(feedUrl, {
          responseType: 'arraybuffer',
          timeout: 600000,
        }),
      );

      // Try UTF-8 first, then fallback to ISO-8859-1
      let csvContent: string;
      try {
        const decoder = new TextDecoder('utf-8', { fatal: true });
        csvContent = decoder.decode(response.data);
      } catch {
        // Fallback to ISO-8859-1 if UTF-8 fails
        const decoder = new TextDecoder('iso-8859-1');
        csvContent = decoder.decode(response.data);
      }

      // Fix common encoding issues (UTF-8 interpreted as Latin-1)
      csvContent = this.fixEncoding(csvContent);

      // Parse CSV
      const records = parse(csvContent, {
        delimiter: ';',
        columns: true,
        skip_empty_lines: true,
        relax_quotes: true,
        relax_column_count: true,
      });

      // this.logger.log(
      //   `Parsed ${records.length} products from MW Grosshandel/Passion`,
      // );

      // Transform to standard format
      return records.map((record) => this.transformProduct(record));
    } catch (error) {
      this.logger.error(
        `Failed to parse MW Grosshandel/Passion feed: ${error.message}`,
      );
      throw error;
    }
  }

  private transformProduct(record: any): any {
    // Map Passion Deutschland field names
    return {
      product_id: record['produkt-id'] || record['product-id'] || '',
      name: record['product-name'] || record['produkt-name'] || '',
      modelNumber: record['model-number'] || record['artikelnummer'] || '',
      description: this.cleanDescription(
        record['product-description'] || record['beschreibung'] || '',
      ),
      price: this.parsePrice(record['item-price'] || record['preis'] || '0'),
      stock: parseInt(record.stock || record.lagerbestand || '0') || 0,
      _priceRaw: record['item-price'] || record['preis'],
      brand: record.brand || record.marke || '',
      category: record.category || record.kategorie || '',
      ean: record.ean || record.gtin || '',
      images: this.parseImages(record),
      attributes: {
        color: record.color || record.farbe || '',
        size: record.size || record.groesse || '',
        material: record.material || '',
        weight: record.weight || record.gewicht || '',
      },
    };
  }

  private cleanDescription(description: string): string {
    // Remove HTML tags if present
    return description
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .trim();
  }

  private parsePrice(priceStr: string): number {
    // Handle different price formats (e.g., "12,50" or "12.50")
    const cleanPrice = priceStr.replace(/[^0-9,.-]/g, '').replace(',', '.');

    return parseFloat(cleanPrice) || 0;
  }

  private fixEncoding(text: string): string {
    // Fix common UTF-8 to Latin-1 encoding issues
    const replacements: [RegExp, string][] = [
      [/Ã¼/g, 'ü'],
      [/Ã¤/g, 'ä'],
      [/Ã¶/g, 'ö'],
      [/Ã\u0084/g, 'Ä'],
      [/Ã\u0096/g, 'Ö'],
      [/Ã\u009C/g, 'Ü'],
      [/ÃŸ/g, 'ß'],
      [/Ã©/g, 'é'],
      [/Ã¨/g, 'è'],
      [/Ã /g, 'à'],
      [/Ã¢/g, 'â'],
      [/Ã®/g, 'î'],
      [/Ã´/g, 'ô'],
      [/Ã»/g, 'û'],
      [/Ã§/g, 'ç'],
      [/Ã±/g, 'ñ'],
      [/â‚¬/g, '€'],
      [/â€"/g, '–'],
      [/â€œ/g, '"'],
      [/â€/g, '"'],
      [/â€™/g, '\u2019'],
      [/â€˜/g, '\u2018'],
      [/Â /g, ' '],
      [/Â©/g, '©'],
      [/Â®/g, '®'],
      [/Â°/g, '°'],
    ];

    let result = text;
    for (const [pattern, replacement] of replacements) {
      result = result.replace(pattern, replacement);
    }

    return result;
  }

  private parseImages(record: any): string[] {
    const images = [];

    // Check various possible image field names
    const imageFields = [
      'image-url',
      'image_url',
      'bild-url',
      'bild_url',
      'main-image',
      'hauptbild',
    ];

    for (const field of imageFields) {
      if (record[field]) {
        images.push(record[field]);
      }
    }

    // Check for additional numbered images
    for (let i = 1; i <= 10; i++) {
      const imageField1 = `image-${i}`;
      const imageField2 = `bild-${i}`;
      const imageField3 = `image_${i}`;

      if (record[imageField1]) images.push(record[imageField1]);
      if (record[imageField2]) images.push(record[imageField2]);
      if (record[imageField3]) images.push(record[imageField3]);
    }

    return [...new Set(images)]; // Remove duplicates
  }
}
