/**
 * Amazon Selling Partner API (SP-API)
 * @see https://developer-docs.amazon.com/sp-api/docs/connecting-to-the-selling-partner-api
 */

export interface AmazonSpApiConfig {
  region: 'eu' | 'na' | 'fe';
  endpoint: string;
  marketplaceId: string;
  sellerId: string;
  lwaClientId: string;
  lwaClientSecret: string;
  lwaRefreshToken: string;
  defaultProductType: string;
}

export interface AmazonLwaTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
}

export interface AmazonListingPatch {
  sku: string;
  productType: string;
  attributes: Record<string, unknown>;
}

export interface AmazonExportOptions {
  dryRun?: boolean;
  testMode?: boolean;
  limit?: number;
}

export interface AmazonExportResult {
  success: boolean;
  message: string;
  stats?: {
    total: number;
    submitted: number;
    skipped: number;
    failed: number;
  };
  errors?: { sku: string; error: string }[];
}
