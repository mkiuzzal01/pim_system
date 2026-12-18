import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MoreThanOrEqual, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { Product } from '../../database/entities';
import { SuppliersService } from '../../suppliers/suppliers.service';
import { DiscountsService } from '../../discounts/discounts.service';
import * as fs from 'fs/promises';
import * as path from 'path';

export type GalaxusPriceMode = 'excl_vat' | 'incl_vat';

export interface GalaxusCsvBundle {
  productsCsv: string;
  pricesChCsv: string;
  pricesDeCsv: string;
  productCount: number;
  blacklistedCount: number;
}

/**
 * Galaxus / Nalda marketplace product feed format (semicolon CSV).
 * Nalda uses the same layout with VAT-inclusive price columns (partner spec).
 */
@Injectable()
export class GalaxusFormatService {
  private readonly logger = new Logger(GalaxusFormatService.name);
  private blacklistedEans = new Set<string>();

  private readonly manufacturerKeyPrefix: Record<string, string> = {
    matterhorn: 'MH',
    dreamlove: 'DL',
    mwgrosshandel: 'MW',
  };

  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private configService: ConfigService,
    private suppliersService: SuppliersService,
    private discountsService: DiscountsService,
  ) {}

  async loadBlacklist(): Promise<void> {
    try {
      const blacklistPath = path.join(
        process.cwd(),
        'data',
        'invalid_gtins.txt',
      );
      const content = await fs.readFile(blacklistPath, 'utf-8');
      const gtins = content
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      this.blacklistedEans = new Set(gtins);
      // this.logger.log(`Loaded GTIN blacklist: ${this.blacklistedEans.size} entries`);
    } catch {
      this.blacklistedEans = new Set();
    }
  }

  isBlacklisted(ean: string): boolean {
    if (!ean || this.blacklistedEans.size === 0) return false;
    if (this.blacklistedEans.has(ean)) return true;
    if (ean.startsWith('0')) {
      return this.blacklistedEans.has(ean.substring(1));
    }
    return this.blacklistedEans.has('0' + ean);
  }

  async buildExportBundle(
    priceMode: GalaxusPriceMode,
  ): Promise<GalaxusCsvBundle> {
    await this.loadBlacklist();

    const allProducts = await this.productRepository.find({
      where: { isActive: true, stock: MoreThanOrEqual(2) },
      relations: ['categories'],
    });

    const products = allProducts.filter((p) => !this.isBlacklisted(p.ean));
    const blacklistedCount = allProducts.length - products.length;

    return {
      productsCsv: await this.generateProductsCSV(products),
      pricesChCsv: await this.generatePricesChCSV(products, priceMode),
      pricesDeCsv: await this.generatePricesDeCSV(products, priceMode),
      productCount: products.length,
      blacklistedCount,
    };
  }

  generateProviderKey(product: Product): string {
    if (product.supplierId === 'matterhorn') {
      const modelMatch = product.title?.match(/model\s+(\d+)/i);
      const variantId = product.supplierProductId.replace(/^M/, '');
      if (modelMatch) {
        return `MH${modelMatch[1]}-${variantId}`;
      }
      return `MH${variantId}`;
    }
    if (product.supplierId === 'dreamlove') {
      const rawSku = product.rawData?.sku;
      if (rawSku) return rawSku;
    }
    return product.supplierProductId;
  }

  private getManufacturerKey(product: Product): string {
    const prefix = this.manufacturerKeyPrefix[product.supplierId] || '';
    return `${prefix}${product.supplierProductId}`;
  }

  private async generateProductsCSV(products: Product[]): Promise<string> {
    const headers = [
      'ProviderKey',
      'EAN',
      'ManufacturerKey',
      'BrandName',
      'WeightG',
      'LengthM',
      'WidthM',
      'HeightM',
      'ProductTitle_DE',
      'ProductTitle_EN',
      'ShortDescription_DE',
      'ShortDescription_EN',
      'LongDescription_DE',
      'LongDescription_EN',
      'MainImageURL',
      'ImageURL_1',
      'ImageURL_2',
      'ImageURL_3',
      'ATTR_COLOR',
      'ATTR_SIZE',
      'CategoryGroup_1',
      'ProductCategory',
      'CountryOfOrigin',
    ];

    const rows = [headers.join(';')];

    for (const product of products) {
      const supplier = this.configService.get(
        `suppliers.${product.supplierId}`,
      );
      const countryOfOrigin = supplier?.country || 'Unknown';

      const row = [
        this.generateProviderKey(product),
        product.ean || '',
        this.getManufacturerKey(product),
        product.brand || '',
        product.attributes?.weight || '0',
        product.attributes?.length || '0',
        product.attributes?.width || '0',
        product.attributes?.height || '0',
        product.title,
        product.title,
        this.truncateText(product.description, 200),
        this.truncateText(product.description, 200),
        product.description || '',
        product.description || '',
        product.images?.[0] || '',
        product.images?.[1] || '',
        product.images?.[2] || '',
        product.images?.[3] || '',
        product.attributes?.color || '',
        product.attributes?.size || '',
        product.categories?.[0]?.name || '',
        product.categories?.[0]?.name || '',
        countryOfOrigin,
      ];

      rows.push(row.map((field) => this.escapeCsvField(field)).join(';'));
    }

    return rows.join('\n');
  }

  private async generatePricesChCSV(
    products: Product[],
    priceMode: GalaxusPriceMode,
  ): Promise<string> {
    const priceHeader =
      priceMode === 'incl_vat'
        ? 'SalesPriceInclVat_CHF'
        : 'SalesPriceExclVat_CHF';

    const headers = [
      'ProviderKey',
      'EAN',
      'QuantityOnStock',
      'MinimumOrderQuantity',
      'MaximumOrderQuantity',
      'OrderQuantitySteps',
      'WarehouseCountry',
      'ShipmentType',
      'VatRatePercentage',
      priceHeader,
    ];

    const rows = [headers.join(';')];
    const vatRate = 8.1;

    for (const product of products) {
      const finalPriceEUR = await this.calculateRetailPrice(product);
      const priceChf = this.applyVat(finalPriceEUR * 0.95, vatRate, priceMode);

      rows.push(
        [
          this.generateProviderKey(product),
          product.ean || '',
          product.stock.toString(),
          '1',
          '1',
          '1',
          'CH',
          'DHL',
          vatRate.toString(),
          priceChf.toFixed(2),
        ].join(';'),
      );
    }

    return rows.join('\n');
  }

  private async generatePricesDeCSV(
    products: Product[],
    priceMode: GalaxusPriceMode,
  ): Promise<string> {
    const priceHeader =
      priceMode === 'incl_vat'
        ? 'SalesPriceInclVat_EUR'
        : 'SalesPriceExclVat_EUR';

    const headers = [
      'ProviderKey',
      'EAN',
      'QuantityOnStock',
      'MinimumOrderQuantity',
      'MaximumOrderQuantity',
      'OrderQuantitySteps',
      'WarehouseCountry',
      'ShipmentType',
      'VatRatePercentage',
      priceHeader,
    ];

    const rows = [headers.join(';')];
    const vatRate = 19.0;

    for (const product of products) {
      const finalPriceEUR = await this.calculateRetailPrice(product);
      const priceEur = this.applyVat(finalPriceEUR, vatRate, priceMode);

      rows.push(
        [
          this.generateProviderKey(product),
          product.ean || '',
          product.stock.toString(),
          '1',
          '1',
          '1',
          'CH',
          'DHL',
          vatRate.toString(),
          priceEur.toFixed(2),
        ].join(';'),
      );
    }

    return rows.join('\n');
  }

  private applyVat(
    amountExclVat: number,
    vatRatePercent: number,
    mode: GalaxusPriceMode,
  ): number {
    if (mode === 'incl_vat') {
      return amountExclVat * (1 + vatRatePercent / 100);
    }
    return amountExclVat;
  }

  private async calculateRetailPrice(product: Product): Promise<number> {
    let finalPrice = Number(product.price);
    const discountResult = await this.discountsService.applyDiscount(
      finalPrice,
      product.supplierId,
    );
    finalPrice = discountResult.discountedPrice;

    const pricingRules = await this.suppliersService.getPricingRules(
      product.supplierId,
    );
    const minPriceCHF = 39;
    const minPriceEURForCHF = minPriceCHF / 0.95;
    return Math.max(finalPrice, pricingRules.minPrice, minPriceEURForCHF);
  }

  private truncateText(text: string, maxLength: number): string {
    if (!text) return '';
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength - 3) + '...';
  }

  escapeCsvField(field: string | number): string {
    const str = String(field || '');
    if (/^[=+@\-]/.test(str)) {
      return `"'${str.replace(/"/g, '""')}"`;
    }
    if (str.includes(';') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  async buildNaldaNativeBundle(): Promise<{
    csv: string;
    productCount: number;
    blacklistedCount: number;
  }> {
    await this.loadBlacklist();

    const allProducts = await this.productRepository.find({
      where: { isActive: true, stock: MoreThanOrEqual(2) },
      relations: ['categories'],
    });

    const products = allProducts.filter((p) => !this.isBlacklisted(p.ean));
    const blacklistedCount = allProducts.length - products.length;

    const headers = [
      'gtin',
      'title',
      'country',
      'condition',
      'price',
      'tax',
      'currency',
      'delivery_time_days',
      'stock',
      'return_days',
      'main_image_url',
      'brand',
      'category',
      'google_category',
      'seller_category',
      'description',
      'height_mm',
      'width_mm',
      'length_mm',
      'weight_g',
      'shipping_length_mm',
      'shipping_width_mm',
      'shipping_height_mm',
      'shipping_weight_g',
      'volume_ml',
      'color',
      'extra_image_1',
      'extra_image_2',
      'extra_image_3',
      'extra_image_4',
      'is_battery_product',
      'author',
      'language',
      'format',
      'year',
      'publisher',
    ];

    const rows = [headers.join(';')];
    const vatRate = 8.1;

    for (const product of products) {
      const finalPriceEUR = await this.calculateRetailPrice(product);
      // Convert EUR to CHF based on the platform's logic (EUR * 0.95 -> CHF equivalent)
      const priceChf = this.applyVat(finalPriceEUR * 0.95, vatRate, 'incl_vat');

      const category = product.categories?.[0]?.name || '';

      const row = [
        product.ean || '',
        product.title || '',
        'CH',
        'new',
        priceChf.toFixed(2),
        vatRate.toString(),
        'CHF',
        '3', // default delivery_time_days
        product.stock.toString(),
        '14', // default return_days
        product.images?.[0] || '',
        product.brand || '',
        category,
        '', // google_category
        category, // seller_category
        product.description || '',
        product.attributes?.height || '',
        product.attributes?.width || '',
        product.attributes?.length || '',
        product.attributes?.weight || '',
        '', // shipping_length_mm
        '', // shipping_width_mm
        '', // shipping_height_mm
        '', // shipping_weight_g
        '', // volume_ml
        product.attributes?.color || '',
        product.images?.[1] || '',
        product.images?.[2] || '',
        product.images?.[3] || '',
        product.images?.[4] || '',
        '', // is_battery_product
        '', // author
        '', // language
        '', // format
        '', // year
        '', // publisher
      ];

      rows.push(row.map((field) => this.escapeCsvField(field)).join(';'));
    }

    return {
      csv: rows.join('\n'),
      productCount: products.length,
      blacklistedCount,
    };
  }
}
