// AboutYou API Types
// Based on https://partner.aboutyou.com/api/v1/openapi.json

export interface AboutYouConfig {
  apiKey: string;
  baseUrl: string;
  rateLimit: number; // requests per minute
  batchSize: number; // max items per request
}

// Price object for a specific country
export interface AboutYouPrice {
  country: string; // ISO 3166-1 alpha-2 (DE, AT, CH, etc.)
  currency: string; // ISO 4217 (EUR, CHF)
  price: number; // in cents
  original_price?: number; // in cents, for strikethrough price
  tax_rate?: number; // e.g., 19 for 19%
}

// Image object
export interface AboutYouImage {
  url: string;
  position?: number;
  type?: 'product' | 'model' | 'detail' | 'other';
}

// Variant/SKU level data
export interface AboutYouVariant {
  sku: string;
  ean?: string;
  size?: string; // Size label (S, M, L, 38, 40, etc.)
  size_id?: number; // AboutYou internal size ID
  stock?: number;
  prices: AboutYouPrice[];
  images?: AboutYouImage[];
  weight?: number; // in grams
  length?: number; // in cm
  width?: number; // in cm
  height?: number; // in cm
}

// Product input for create/update - matches AboutYou API spec
export interface AboutYouProductInput {
  style_key: string; // Master product identifier
  sku: string; // Variant SKU
  ean?: string; // EAN/GTIN
  name: string;
  descriptions?: Record<string, string>; // Descriptions by country/locale
  brand: number; // AboutYou brand ID
  category: number; // AboutYou category ID
  color: number; // AboutYou color ID
  size: number; // AboutYou size ID
  second_size?: number; // Optional second size
  quantity: number; // Stock quantity
  weight: number; // in grams
  countries: string[]; // Countries where product is available
  country_of_origin: string; // ISO 3166-1 alpha-2
  attributes: number[]; // Array of attribute IDs
  prices: AboutYouApiPrice[]; // Prices per country
  images: string[]; // Array of image URLs (strings only)
  hs_code?: string; // Customs tariff number
  material_composition_textile?: any[];
  material_composition_non_textile?: any[];
}

// Price format for API
export interface AboutYouApiPrice {
  country_code: string;
  retail_price: number; // in EUR (decimal, e.g., 29.99)
  sale_price?: number; // in EUR (decimal, optional)
}

// Stock update input
export interface AboutYouStockUpdate {
  sku: string;
  stock: number;
  warehouse_id?: string;
}

// Price update input
export interface AboutYouPriceUpdate {
  sku: string;
  prices: AboutYouPrice[];
}

// API Response types - AboutYou uses camelCase in responses
export interface AboutYouBatchResponse {
  batchRequestId: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  createdAt?: string;
  itemsTotal?: number;
  itemsProcessed?: number;
  itemsSuccessful?: number;
  itemsFailed?: number;
}

export interface AboutYouBatchStatusResponse {
  batchRequestId: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  createdAt?: string;
  completedAt?: string;
  itemsTotal?: number;
  itemsProcessed?: number;
  itemsSuccessful?: number;
  itemsFailed?: number;
  errors?: AboutYouBatchError[];
}

export interface AboutYouBatchError {
  sku?: string;
  style_key?: string;
  field?: string;
  message: string;
  code?: string;
}

// Brand lookup response
export interface AboutYouBrand {
  id: number;
  name: string;
  slug?: string;
}

// Category lookup response
export interface AboutYouCategory {
  id: number;
  name: string;
  parent_id?: number;
  path?: string;
}

// Color lookup response
export interface AboutYouColor {
  id: number;
  name: string;
  hex_code?: string;
}

// Size lookup response
export interface AboutYouSize {
  id: number;
  name: string;
  category_id: number;
}

// Export options
export interface AboutYouExportOptions {
  testMode?: boolean;
  dryRun?: boolean;
  limit?: number;
  supplierIds?: string[];
  brands?: string[]; // Filter by brand names
  updateStock?: boolean;
  updatePrices?: boolean;
  createNew?: boolean;
  sandbox?: boolean; // Use sandbox environment
}

// Export result
export interface AboutYouExportResult {
  success: boolean;
  message: string;
  duration: number;
  stats: {
    total: number;
    created: number;
    updated: number;
    failed: number;
    skipped: number;
  };
  batchIds?: string[];
  errors?: AboutYouBatchError[];
}

// Mapping entity for tracking synced products
export interface AboutYouProductMapping {
  pimProductId: string;
  aboutYouStyleKey: string;
  lastSyncedAt: Date;
  status: 'synced' | 'failed' | 'pending';
  error?: string;
}

// Country configuration
export const ABOUTYOU_COUNTRIES = {
  DE: { currency: 'EUR', taxRate: 19 },
  AT: { currency: 'EUR', taxRate: 20 },
  CH: { currency: 'CHF', taxRate: 7.7 },
  NL: { currency: 'EUR', taxRate: 21 },
  BE: { currency: 'EUR', taxRate: 21 },
  FR: { currency: 'EUR', taxRate: 20 },
  PL: { currency: 'PLN', taxRate: 23 },
  CZ: { currency: 'CZK', taxRate: 21 },
} as const;

export type AboutYouCountryCode = keyof typeof ABOUTYOU_COUNTRIES;
