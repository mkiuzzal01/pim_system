import { Injectable, Logger } from '@nestjs/common';
import { Product } from '../../database/entities';
import { VariantGroup, VariantOption } from './shopify.types';

@Injectable()
export class ShopifyVariantGrouper {
  private readonly logger = new Logger(ShopifyVariantGrouper.name);

  // Size patterns to remove from title
  private readonly sizePatterns = [
    /\s+(XS|S|M|L|XL|XXL|XXXL|2XL|3XL|4XL|5XL)\s*$/i,
    /\s+(xs|s|m|l|xl|xxl|xxxl)\s*$/i,
    /\s+(\d{2,3})\s*$/, // Numeric sizes like 38, 40, 42
    /\s+(EU\s*\d{2})\s*$/i,
    /\s+(Gr\.\s*\d{2})\s*$/i,
    /\s+(Size\s+\w+)\s*$/i,
  ];

  // Color patterns to remove from title
  private readonly colorPatterns = [
    // German colors
    /\s+(schwarz|weiss|wei\u00df|rot|blau|gruen|gr\u00fcn|gelb|pink|lila|grau|braun|orange|beige|creme|gold|silber|nude|bordeaux|weinrot|navy|mint|petrol|koralle|fuchsia|magenta|tuerkis|t\u00fcrkis)\s*$/i,
    // English colors
    /\s+(black|white|red|blue|green|yellow|pink|purple|grey|gray|brown|orange|beige|cream|gold|silver|nude|bordeaux|navy|mint|coral|fuchsia|magenta|turquoise)\s*$/i,
    // Polish colors
    /\s+(czarny|bialy|bia\u0142y|czerwony|niebieski|zielony|zolty|\u017c\u00f3\u0142ty|rozowy|r\u00f3\u017cowy|fioletowy|szary|brazowy|br\u0105zowy)\s*$/i,
    // Spanish colors
    /\s+(negro|blanco|rojo|azul|verde|amarillo|rosa|morado|gris|marron|marr\u00f3n)\s*$/i,
  ];

  /**
   * Normalizes the title by removing size and color suffixes
   */
  normalizeTitle(title: string): string {
    if (!title) return '';

    let normalized = title.trim();

    // Remove size patterns
    for (const pattern of this.sizePatterns) {
      normalized = normalized.replace(pattern, '');
    }

    // Remove color patterns
    for (const pattern of this.colorPatterns) {
      normalized = normalized.replace(pattern, '');
    }

    // Remove trailing hyphens, underscores, or slashes
    normalized = normalized.replace(/[\-_\/\s]+$/, '').trim();

    return normalized;
  }

  /**
   * Groups products by normalized title
   */
  groupProducts(products: Product[]): VariantGroup[] {
    const groups = new Map<string, Product[]>();

    for (const product of products) {
      const baseTitle = this.normalizeTitle(product.title);
      const key = this.createGroupKey(baseTitle, product);

      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key)!.push(product);
    }

    const result: VariantGroup[] = [];

    for (const [key, groupProducts] of groups.entries()) {
      const baseTitle = this.normalizeTitle(groupProducts[0].title);
      const options = this.extractOptions(groupProducts);

      result.push({
        baseTitle: baseTitle || groupProducts[0].title,
        products: groupProducts,
        options,
      });
    }

    // this.logger.log(`Grouped ${products.length} products into ${result.length} variant groups`);

    return result;
  }

  /**
   * Creates a unique key for grouping products
   * Products with same base title, brand, and supplier are grouped together
   */
  private createGroupKey(baseTitle: string, product: Product): string {
    const parts = [
      baseTitle.toLowerCase(),
      product.brand?.toLowerCase() || '',
      product.supplierId?.toLowerCase() || '',
    ];
    return parts.join('|');
  }

  /**
   * Extracts variant options (Size, Color) from grouped products
   */
  extractOptions(products: Product[]): VariantOption[] {
    const sizes = new Set<string>();
    const colors = new Set<string>();

    for (const product of products) {
      const attrs = product.attributes || {};

      // Get size from attributes
      if (attrs.size) {
        sizes.add(this.normalizeOptionValue(attrs.size));
      }

      // Get color from attributes
      if (attrs.color) {
        colors.add(this.normalizeOptionValue(attrs.color));
      }

      // Try to extract from title if not in attributes
      if (!attrs.size) {
        const extractedSize = this.extractSizeFromTitle(product.title);
        if (extractedSize) {
          sizes.add(this.normalizeOptionValue(extractedSize));
        }
      }

      if (!attrs.color) {
        const extractedColor = this.extractColorFromTitle(product.title);
        if (extractedColor) {
          colors.add(this.normalizeOptionValue(extractedColor));
        }
      }
    }

    const options: VariantOption[] = [];

    if (sizes.size > 0) {
      options.push({
        name: 'Size',
        values: this.sortSizes(Array.from(sizes)),
      });
    }

    if (colors.size > 0) {
      options.push({
        name: 'Color',
        values: Array.from(colors).sort(),
      });
    }

    return options;
  }

  /**
   * Extracts size from title
   */
  private extractSizeFromTitle(title: string): string | null {
    for (const pattern of this.sizePatterns) {
      const match = title.match(pattern);
      if (match) {
        return match[1];
      }
    }
    return null;
  }

  /**
   * Extracts color from title
   */
  private extractColorFromTitle(title: string): string | null {
    for (const pattern of this.colorPatterns) {
      const match = title.match(pattern);
      if (match) {
        return match[1];
      }
    }
    return null;
  }

  /**
   * Normalizes option value (capitalize first letter)
   */
  private normalizeOptionValue(value: string): string {
    if (!value) return '';
    return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
  }

  /**
   * Sorts sizes in logical order (XS, S, M, L, XL, XXL, numeric)
   */
  private sortSizes(sizes: string[]): string[] {
    const sizeOrder: Record<string, number> = {
      Xs: 1,
      XS: 1,
      S: 2,
      M: 3,
      L: 4,
      Xl: 5,
      XL: 5,
      Xxl: 6,
      XXL: 6,
      '2xl': 6,
      '2XL': 6,
      Xxxl: 7,
      XXXL: 7,
      '3xl': 7,
      '3XL': 7,
      '4xl': 8,
      '4XL': 8,
      '5xl': 9,
      '5XL': 9,
    };

    return sizes.sort((a, b) => {
      const orderA = sizeOrder[a] || parseInt(a) || 100;
      const orderB = sizeOrder[b] || parseInt(b) || 100;
      return orderA - orderB;
    });
  }

  /**
   * Checks if a group should be exported as variants
   * At least 2 products with different options
   */
  shouldGroupAsVariants(group: VariantGroup): boolean {
    return group.products.length > 1 && group.options.length > 0;
  }

  /**
   * Gets variant option values for a specific product
   */
  getVariantOptions(product: Product, options: VariantOption[]): string[] {
    const values: string[] = [];

    for (const option of options) {
      let value = '';

      if (option.name === 'Size') {
        value =
          product.attributes?.size ||
          this.extractSizeFromTitle(product.title) ||
          'One Size';
      } else if (option.name === 'Color') {
        value =
          product.attributes?.color ||
          this.extractColorFromTitle(product.title) ||
          'Default';
      }

      values.push(this.normalizeOptionValue(value));
    }

    return values;
  }
}
