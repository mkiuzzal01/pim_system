/**
 * Trendyol International Marketplace API v3.0 (EU)
 * @see https://developers.trendyol.com/v3.0/docs/getting-started-1
 * Base URL: https://apigw.trendyol.com
 */

export interface TrendyolConfig {
  baseUrl: string;
  supplierId: string;
  apiKey: string;
  apiSecret: string;
  integrationName: string;
  defaultBrandId?: number;
  defaultCategoryId?: number;
  currencyType: string;
  vatRate: number;
  cargoCompanyId?: number;
}

export interface TrendyolProductItem {
  barcode: string;
  title: string;
  productMainId: string;
  brandId: number;
  categoryId: number;
  quantity: number;
  stockCode: string;
  dimensionalWeight: number;
  description: string;
  currencyType: string;
  listPrice: number;
  salePrice: number;
  vatRate: number;
  cargoCompanyId?: number;
  images: { url: string }[];
  attributes?: { attributeId: number; attributeValueId?: number; customAttributeValue?: string }[];
}

export interface TrendyolCreateProductsRequest {
  items: TrendyolProductItem[];
}

export interface TrendyolBatchRequestResponse {
  batchRequestId: string;
}

export interface TrendyolPriceInventoryItem {
  barcode: string;
  quantity: number;
  salePrice: number;
  listPrice: number;
}

export interface TrendyolPriceInventoryRequest {
  items: TrendyolPriceInventoryItem[];
}

export interface TrendyolExportOptions {
  dryRun?: boolean;
  testMode?: boolean;
  limit?: number;
  useExcelFallback?: boolean;
}

export interface TrendyolExportResult {
  success: boolean;
  message: string;
  mode: 'api' | 'excel';
  batchRequestId?: string;
  file?: string;
  stats?: {
    total: number;
    submitted: number;
    skipped: number;
    failed: number;
  };
}
