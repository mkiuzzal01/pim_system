// Shopify API Types

export interface ShopifyConfig {
  shopName: string;
  accessToken: string;
  apiVersion: string;
  locationId: string;
  margin: number;
  minPrice: number;
}

// GraphQL Product Input
export interface ShopifyProductInput {
  title: string;
  bodyHtml?: string;
  vendor?: string;
  productType?: string;
  tags?: string[];
  options?: string[];
  variants?: ShopifyVariantInput[];
  images?: { src: string }[];
  status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
}

export interface ShopifyVariantInput {
  sku: string;
  price: string;
  inventoryManagement?: 'SHOPIFY' | 'NOT_MANAGED';
  inventoryQuantities?: {
    availableQuantity: number;
    locationId: string;
  }[];
  barcode?: string;
  options?: string[];
  weight?: number;
  weightUnit?: 'KILOGRAMS' | 'GRAMS' | 'POUNDS' | 'OUNCES';
}

// GraphQL Response Types
export interface ShopifyProduct {
  id: string;
  title: string;
  handle: string;
  status: string;
  variants?: {
    edges: Array<{
      node: ShopifyVariant;
    }>;
  };
}

export interface ShopifyVariant {
  id: string;
  sku: string;
  price: string;
  inventoryItem: {
    id: string;
  };
}

export interface ShopifyCollection {
  id: string;
  title: string;
  handle: string;
}

// Export Options
export interface ShopifyExportOptions {
  mode: 'full' | 'inventory';
  testMode?: boolean;
  dryRun?: boolean;
  supplierIds?: string[];
  limit?: number;
}

// Export Result
export interface ShopifyExportResult {
  success: boolean;
  message: string;
  stats: ShopifyExportStats;
  errors: ShopifyExportError[];
  duration: number;
}

export interface ShopifyExportStats {
  total: number;
  created: number;
  updated: number;
  inventoryUpdated: number;
  failed: number;
  skipped: number;
  variantGroups: number;
}

export interface ShopifyExportError {
  sku: string;
  error: string;
}

// Variant Grouping
export interface VariantGroup {
  baseTitle: string;
  products: any[];  // Product entity
  options: VariantOption[];
}

export interface VariantOption {
  name: string;
  values: string[];
}

// GraphQL Mutations
export interface ProductCreateResponse {
  productCreate: {
    product: ShopifyProduct;
    userErrors: ShopifyUserError[];
  };
}

export interface ProductUpdateResponse {
  productUpdate: {
    product: ShopifyProduct;
    userErrors: ShopifyUserError[];
  };
}

export interface InventorySetQuantitiesResponse {
  inventorySetOnHandQuantities: {
    inventoryAdjustmentGroup: {
      createdAt: string;
    };
    userErrors: ShopifyUserError[];
  };
}

export interface CollectionCreateResponse {
  collectionCreate: {
    collection: ShopifyCollection;
    userErrors: ShopifyUserError[];
  };
}

export interface ShopifyUserError {
  field: string[];
  message: string;
}

// Location Query
export interface LocationsQueryResponse {
  locations: {
    edges: Array<{
      node: {
        id: string;
        name: string;
        isActive: boolean;
      };
    }>;
  };
}
