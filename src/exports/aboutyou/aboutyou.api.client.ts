import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as pathMod from 'path';
import * as crypto from 'crypto';
import {
  AboutYouConfig,
  AboutYouProductInput,
  AboutYouStockUpdate,
  AboutYouPriceUpdate,
  AboutYouBatchResponse,
  AboutYouBatchStatusResponse,
  AboutYouBrand,
  AboutYouCategory,
  AboutYouColor,
  AboutYouSize,
} from './aboutyou.types';

@Injectable()
export class AboutYouApiClient {
  private readonly logger = new Logger(AboutYouApiClient.name);
  private config: AboutYouConfig;
  private initialized = false;
  private liveApiKey: string;
  private sandboxApiKey: string;
  private currentApiKey: string;
  private useSandbox = false;
  private baseHost = 'partner.aboutyou.com';
  private basePath = '/api/v1';

  // Rate limiting for product operations (100 req/min)
  private lastRequestTime = 0;
  private requestCount = 0;
  private rateLimitResetTime = 0;

  // Separate rate limiting for stock operations (1000 req/min)
  private stockLastRequestTime = 0;
  private stockRequestCount = 0;
  private stockRateLimitResetTime = 0;
  private readonly STOCK_RATE_LIMIT = 1000;
  private readonly STOCK_MIN_INTERVAL = 60; // 60ms between requests (1000 req/min)

  constructor(private configService: ConfigService) {
    this.initializeClient();
  }

  private initializeClient() {
    this.liveApiKey = this.configService.get<string>('ABOUTYOU_API_KEY') || '';
    this.sandboxApiKey =
      this.configService.get<string>('ABOUTYOU_SANDBOX_API_KEY') || '';
    const baseUrl =
      this.configService.get<string>('ABOUTYOU_BASE_URL') ||
      'https://partner.aboutyou.com/api/v1';

    if (!this.liveApiKey && !this.sandboxApiKey) {
      this.logger.warn('AboutYou API keys not configured');
      return;
    }

    // Default to live key, fallback to sandbox
    this.currentApiKey = this.liveApiKey || this.sandboxApiKey;

    // Parse base URL to extract host and path
    try {
      const url = new URL(baseUrl);
      this.baseHost = url.hostname;
      this.basePath = url.pathname;
    } catch {
      // Use defaults
    }

    this.config = {
      apiKey: this.currentApiKey,
      baseUrl,
      rateLimit: 30, // Reduced to avoid Cloudflare blocks
      batchSize: 100, // Max 100 products per request
    };

    this.initialized = true;
    // this.logger.log(`AboutYou API client initialized (live: ${!!this.liveApiKey}, sandbox: ${!!this.sandboxApiKey})`);
  }

  /**
   * Switch between live and sandbox environment
   */
  setSandboxMode(useSandbox: boolean): void {
    this.useSandbox = useSandbox;
    if (useSandbox && this.sandboxApiKey) {
      this.currentApiKey = this.sandboxApiKey;
      // this.logger.log('Switched to SANDBOX environment');
    } else if (!useSandbox && this.liveApiKey) {
      this.currentApiKey = this.liveApiKey;
      // this.logger.log('Switched to LIVE environment');
    }
  }

  isSandboxMode(): boolean {
    return this.useSandbox;
  }

  // Use curl to bypass Cloudflare detection, avoiding command line length limits
  private async request<T>(
    method: string,
    path: string,
    data?: any,
  ): Promise<T> {
    const fullPath = this.basePath + path;
    const url = `https://${this.baseHost}${fullPath}`;
    const postData = data ? JSON.stringify(data) : null;

    let tempFilePath: string | null = null;
    const args = [
      '-s',
      '-X',
      method,
      '-H',
      `X-API-Key: ${this.currentApiKey}`,
      '-H',
      'Accept: application/json',
      '-H',
      'Content-Type: application/json',
      '--max-time',
      '60',
    ];

    if (postData) {
      const fileName = `aboutyou_req_${crypto.randomUUID()}.json`;
      tempFilePath = pathMod.join(os.tmpdir(), fileName);
      fs.writeFileSync(tempFilePath, postData, 'utf-8');
      args.push('-d', `@${tempFilePath}`);
    }

    args.push(url);
    args.push('-w', '\\n%{http_code}');

    try {
      const result = spawnSync('curl', args, {
        encoding: 'utf-8',
        maxBuffer: 50 * 1024 * 1024, // 50MB buffer
      });

      if (tempFilePath) {
        try {
          fs.unlinkSync(tempFilePath);
        } catch (e) {}
      }

      if (result.error) {
        throw result.error;
      }

      const stdout = result.stdout;

      if (!stdout || stdout.trim() === '') {
        return {} as T;
      }

      const lines = stdout.trim().split('\n');
      const httpCodeStr = lines.pop() || '200';
      const httpCode = parseInt(httpCodeStr, 10);
      const responseBody = lines.join('\n');

      if (httpCode === 404) {
        throw new Error(`API Endpoint not found (404)`);
      }

      // Check if response is HTML (Cloudflare block or other error page)
      if (
        responseBody.includes('<!DOCTYPE') ||
        responseBody.includes('<html')
      ) {
        throw new Error(
          'AboutYou API returned HTML - this usually indicates a Cloudflare block or system error.',
        );
      }

      if (httpCode >= 400) {
        const error: any = new Error(`HTTP Error ${httpCode}`);
        error.statusCode = httpCode;
        error.responseData = responseBody;
        throw error;
      }

      if (!responseBody.trim()) {
        return {} as T;
      }

      try {
        const parsed = JSON.parse(responseBody);
        const mapped = this.mapKeysToCamelCase(parsed);
        return mapped as T;
      } catch {
        return responseBody as unknown as T;
      }
    } catch (error: any) {
      if (tempFilePath) {
        try {
          fs.unlinkSync(tempFilePath);
        } catch (e) {}
      }
      if (error.message?.includes('forbidden')) {
        throw error;
      }
      throw new Error(`AboutYou API request failed: ${error.message}`);
    }
  }

  isConfigured(): boolean {
    return this.initialized;
  }

  getConfig(): AboutYouConfig {
    return this.config;
  }

  // Rate-limited request execution
  private async executeWithRateLimit<T>(fn: () => Promise<T>): Promise<T> {
    const now = Date.now();

    // Reset counter if minute has passed
    if (now - this.rateLimitResetTime > 60000) {
      this.requestCount = 0;
      this.rateLimitResetTime = now;
    }

    // Wait if we've hit the rate limit
    if (this.requestCount >= this.config.rateLimit) {
      const waitTime = 60000 - (now - this.rateLimitResetTime);
      if (waitTime > 0) {
        this.logger.debug(`Rate limit reached, waiting ${waitTime}ms`);
        await this.sleep(waitTime);
        this.requestCount = 0;
        this.rateLimitResetTime = Date.now();
      }
    }

    // Minimum 2000ms between requests to avoid Cloudflare detection
    const timeSinceLastRequest = now - this.lastRequestTime;
    if (timeSinceLastRequest < 2000) {
      await this.sleep(2000 - timeSinceLastRequest);
    }

    this.requestCount++;
    this.lastRequestTime = Date.now();

    return fn();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Rate-limited request execution for stock operations (higher limit)
  private async executeWithStockRateLimit<T>(fn: () => Promise<T>): Promise<T> {
    const now = Date.now();

    // Reset counter if minute has passed
    if (now - this.stockRateLimitResetTime > 60000) {
      this.stockRequestCount = 0;
      this.stockRateLimitResetTime = now;
    }

    // Wait if we've hit the rate limit
    if (this.stockRequestCount >= this.STOCK_RATE_LIMIT) {
      const waitTime = 60000 - (now - this.stockRateLimitResetTime);
      if (waitTime > 0) {
        this.logger.debug(`Stock rate limit reached, waiting ${waitTime}ms`);
        await this.sleep(waitTime);
        this.stockRequestCount = 0;
        this.stockRateLimitResetTime = Date.now();
      }
    }

    // Minimum interval between requests
    const timeSinceLastRequest = now - this.stockLastRequestTime;
    if (timeSinceLastRequest < this.STOCK_MIN_INTERVAL) {
      await this.sleep(this.STOCK_MIN_INTERVAL - timeSinceLastRequest);
    }

    this.stockRequestCount++;
    this.stockLastRequestTime = Date.now();

    return fn();
  }

  // ===============================
  // Product Operations
  // ===============================

  /**
   * Create or update products in batch
   * Max 100 products per request
   */
  async createOrUpdateProducts(
    products: AboutYouProductInput[],
  ): Promise<AboutYouBatchResponse> {
    if (!this.initialized) {
      throw new Error('AboutYou API client not configured');
    }

    if (products.length > this.config.batchSize) {
      throw new Error(
        `Batch size exceeds maximum of ${this.config.batchSize} products`,
      );
    }

    return this.executeWithRateLimit(async () => {
      try {
        // AboutYou API expects: { "items": [...products] }
        return await this.request<AboutYouBatchResponse>('POST', '/products/', {
          items: products,
        });
      } catch (error) {
        this.handleApiError(error, 'createOrUpdateProducts');
        throw error;
      }
    });
  }

  /**
   * Get batch request status
   * Uses /results/products endpoint with batch_request_id query parameter
   * Note: Bypasses rate limiter since results endpoint has separate 200 req/min limit
   */
  async getBatchStatus(
    batchRequestId: string,
  ): Promise<AboutYouBatchStatusResponse> {
    if (!this.initialized) {
      throw new Error('AboutYou API client not configured');
    }

    // Bypass rate limiter - results endpoint has its own limit
    try {
      const response = await this.request<AboutYouBatchStatusResponse>(
        'GET',
        `/results/products?batch_request_id=${batchRequestId}`,
      );

      return response;
    } catch (error) {
      this.handleApiError(error, 'getBatchStatus');
      throw error;
    }
  }

  /**
   * Wait for batch to complete
   */
  async waitForBatchCompletion(
    batchRequestId: string,
    timeoutMs: number = 300000, // 5 minutes
    pollIntervalMs: number = 5000, // 5 seconds
  ): Promise<AboutYouBatchStatusResponse> {
    const startTime = Date.now();

    while (Date.now() - startTime < timeoutMs) {
      const status = await this.getBatchStatus(batchRequestId);

      if (status.status === 'completed' || status.status === 'failed') {
        return status;
      }

      this.logger.debug(
        `Batch ${batchRequestId} status: ${status.status}, progress: ${status.itemsProcessed}/${status.itemsTotal}`,
      );
      await this.sleep(pollIntervalMs);
    }

    throw new Error(`Batch ${batchRequestId} timed out after ${timeoutMs}ms`);
  }

  // ===============================
  // Stock Operations (higher rate limit: 1000 req/min)
  // ===============================

  /**
   * Update stock levels in batch
   * Uses higher rate limit (1000 req/min instead of 100)
   */
  async updateStock(
    stockUpdates: AboutYouStockUpdate[],
  ): Promise<AboutYouBatchResponse> {
    if (!this.initialized) {
      throw new Error('AboutYou API client not configured');
    }

    return this.executeWithStockRateLimit(async () => {
      try {
        return await this.request<AboutYouBatchResponse>('POST', '/stock/', {
          items: stockUpdates,
        });
      } catch (error) {
        this.handleApiError(error, 'updateStock');
        throw error;
      }
    });
  }

  // ===============================
  // Price Operations
  // ===============================

  /**
   * Update prices in batch
   */
  async updatePrices(
    priceUpdates: AboutYouPriceUpdate[],
  ): Promise<AboutYouBatchResponse> {
    if (!this.initialized) {
      throw new Error('AboutYou API client not configured');
    }

    return this.executeWithRateLimit(async () => {
      try {
        return await this.request<AboutYouBatchResponse>('POST', '/prices/', {
          items: priceUpdates,
        });
      } catch (error) {
        this.handleApiError(error, 'updatePrices');
        throw error;
      }
    });
  }

  // ===============================
  // Lookup Operations (for mapping to AboutYou IDs)
  // ===============================

  /**
   * Get all brands
   */
  async getBrands(): Promise<AboutYouBrand[]> {
    if (!this.initialized) {
      throw new Error('AboutYou API client not configured');
    }

    return this.executeWithRateLimit(async () => {
      try {
        const response = await this.request<any>('GET', '/brands/');
        return response.brands || response.items || response;
      } catch (error) {
        this.handleApiError(error, 'getBrands');
        throw error;
      }
    });
  }

  /**
   * Get all categories
   */
  async getCategories(): Promise<AboutYouCategory[]> {
    if (!this.initialized) {
      throw new Error('AboutYou API client not configured');
    }

    return this.executeWithRateLimit(async () => {
      try {
        const response = await this.request<any>('GET', '/categories/');
        return response.categories || response.items || response;
      } catch (error) {
        this.handleApiError(error, 'getCategories');
        throw error;
      }
    });
  }

  /**
   * Get all colors
   */
  async getColors(): Promise<AboutYouColor[]> {
    if (!this.initialized) {
      throw new Error('AboutYou API client not configured');
    }

    return this.executeWithRateLimit(async () => {
      try {
        const response = await this.request<any>('GET', '/colors/');
        return response.colors || response.items || response;
      } catch (error) {
        this.handleApiError(error, 'getColors');
        throw error;
      }
    });
  }

  /**
   * Get sizes for a category
   */
  async getSizes(categoryId?: number): Promise<AboutYouSize[]> {
    if (!this.initialized) {
      throw new Error('AboutYou API client not configured');
    }

    return this.executeWithRateLimit(async () => {
      try {
        const path = categoryId
          ? `/sizes/?category_id=${categoryId}`
          : '/sizes/';
        const response = await this.request<any>('GET', path);
        return response.sizes || response.items || response;
      } catch (error) {
        this.handleApiError(error, 'getSizes');
        throw error;
      }
    });
  }

  // ===============================
  // Test Connection
  // ===============================

  async testConnection(): Promise<{
    success: boolean;
    message: string;
    details?: any;
  }> {
    if (!this.initialized) {
      return {
        success: false,
        message: 'AboutYou API credentials not configured',
      };
    }

    try {
      // Try to fetch brands as a simple test
      const brands = await this.getBrands();
      return {
        success: true,
        message: `Connected successfully. Found ${brands.length} brands.`,
        details: {
          brandCount: brands.length,
          sampleBrands: brands.slice(0, 5).map((b) => b.name),
        },
      };
    } catch (error) {
      return {
        success: false,
        message: `Connection failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      };
    }
  }

  // ===============================
  // Error Handling
  // ===============================

  private handleApiError(error: any, operation: string): void {
    const statusCode = error.statusCode;
    const responseData = error.responseData;

    this.logger.error(
      `AboutYou API error in ${operation}: ${statusCode || 'unknown'} - ${responseData || error.message}`,
    );

    if (statusCode === 401) {
      throw new Error('AboutYou API authentication failed - check API key');
    }
    if (statusCode === 403) {
      throw new Error('AboutYou API access forbidden - check permissions');
    }
    if (statusCode === 422) {
      try {
        const data = JSON.parse(responseData || '{}');
        const validationErrors =
          data?.errors || data?.message || 'Validation failed';
        throw new Error(
          `AboutYou validation error: ${JSON.stringify(validationErrors)}`,
        );
      } catch {
        throw new Error(`AboutYou validation error: ${responseData}`);
      }
    }
    if (statusCode === 429) {
      throw new Error('AboutYou API rate limit exceeded');
    }

    throw error;
  }

  private mapKeysToCamelCase(obj: any): any {
    if (Array.isArray(obj)) {
      return obj.map((item) => this.mapKeysToCamelCase(item));
    } else if (obj !== null && typeof obj === 'object') {
      const result: any = {};
      for (const key of Object.keys(obj)) {
        const camelKey = key.replace(/_([a-z])/g, (_, letter) =>
          letter.toUpperCase(),
        );
        result[camelKey] = this.mapKeysToCamelCase(obj[key]);
      }
      return result;
    }
    return obj;
  }
}
