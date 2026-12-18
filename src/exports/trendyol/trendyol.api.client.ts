import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import {
  TrendyolConfig,
  TrendyolCreateProductsRequest,
  TrendyolPriceInventoryRequest,
  TrendyolBatchRequestResponse,
} from './trendyol.types';

/**
 * Trendyol Partner API v3.0 — International (EU)
 * Auth: HTTP Basic (apiKey:apiSecret)
 * Required header: User-Agent = "{supplierId} - {IntegrationName}"
 */
@Injectable()
export class TrendyolApiClient {
  private readonly logger = new Logger(TrendyolApiClient.name);
  private config: TrendyolConfig | null = null;

  constructor(
    private httpService: HttpService,
    private configService: ConfigService,
  ) {
    this.loadConfig();
  }

  loadConfig(): TrendyolConfig | null {
    const supplierId = this.configService.get<string>('trendyol.supplierId');
    const apiKey = this.configService.get<string>('trendyol.apiKey');
    const apiSecret = this.configService.get<string>('trendyol.apiSecret');

    if (!supplierId || !apiKey || !apiSecret) {
      this.config = null;
      return null;
    }

    this.config = {
      baseUrl:
        this.configService.get<string>('trendyol.baseUrl') ||
        'https://apigw.trendyol.com',
      supplierId,
      apiKey,
      apiSecret,
      integrationName:
        this.configService.get<string>('trendyol.integrationName') ||
        'SelfIntegration',
      defaultBrandId: parseInt(
        this.configService.get<string>('trendyol.defaultBrandId') || '',
        10,
      ) || undefined,
      defaultCategoryId: parseInt(
        this.configService.get<string>('trendyol.defaultCategoryId') || '',
        10,
      ) || undefined,
      currencyType:
        this.configService.get<string>('trendyol.currencyType') || 'EUR',
      vatRate: parseFloat(
        this.configService.get<string>('trendyol.vatRate') || '19',
      ),
      cargoCompanyId: parseInt(
        this.configService.get<string>('trendyol.cargoCompanyId') || '',
        10,
      ) || undefined,
    };

    return this.config;
  }

  isConfigured(): boolean {
    return !!this.loadConfig();
  }

  getConfig(): TrendyolConfig {
    if (!this.config) {
      throw new Error('Trendyol API is not configured');
    }
    return this.config;
  }

  private getAuthHeader(): string {
    const cfg = this.getConfig();
    const token = Buffer.from(`${cfg.apiKey}:${cfg.apiSecret}`).toString('base64');
    return `Basic ${token}`;
  }

  private getUserAgent(): string {
    const cfg = this.getConfig();
    const name = cfg.integrationName.slice(0, 30).replace(/[^a-zA-Z0-9 ]/g, '');
    return `${cfg.supplierId} - ${name}`;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const cfg = this.getConfig();
    const url = `${cfg.baseUrl}${path}`;

    const response = await firstValueFrom(
      this.httpService.request<T>({
        method,
        url,
        data: body,
        headers: {
          Authorization: this.getAuthHeader(),
          'User-Agent': this.getUserAgent(),
          'Content-Type': 'application/json',
        },
        timeout: 120000,
      }),
    );

    return response.data;
  }

  /** POST /integration/product/sellers/{sellerId}/products */
  async createProducts(
    payload: TrendyolCreateProductsRequest,
  ): Promise<TrendyolBatchRequestResponse> {
    const cfg = this.getConfig();
    return this.request<TrendyolBatchRequestResponse>(
      'POST',
      `/integration/product/sellers/${cfg.supplierId}/products`,
      payload,
    );
  }

  /** PUT /integration/product/sellers/{sellerId}/products */
  async updateProducts(
    payload: TrendyolCreateProductsRequest,
  ): Promise<TrendyolBatchRequestResponse> {
    const cfg = this.getConfig();
    return this.request<TrendyolBatchRequestResponse>(
      'PUT',
      `/integration/product/sellers/${cfg.supplierId}/products`,
      payload,
    );
  }

  /** POST /integration/inventory/sellers/{sellerId}/products/price-and-inventory */
  async updatePriceAndInventory(
    payload: TrendyolPriceInventoryRequest,
  ): Promise<TrendyolBatchRequestResponse> {
    const cfg = this.getConfig();
    return this.request<TrendyolBatchRequestResponse>(
      'POST',
      `/integration/inventory/sellers/${cfg.supplierId}/products/price-and-inventory`,
      payload,
    );
  }

  /** GET batch status */
  async getBatchResult(batchRequestId: string): Promise<unknown> {
    const cfg = this.getConfig();
    return this.request(
      'GET',
      `/integration/product/sellers/${cfg.supplierId}/products/batch-requests/${batchRequestId}`,
    );
  }

  async testConnection(): Promise<{ success: boolean; message: string }> {
    try {
      if (!this.isConfigured()) {
        return {
          success: false,
          message: 'Missing TRENDYOL_SUPPLIER_ID, TRENDYOL_API_KEY, or TRENDYOL_API_SECRET',
        };
      }
      const cfg = this.getConfig();
      await this.request(
        'GET',
        `/integration/product/sellers/${cfg.supplierId}/products?page=0&size=1`,
      );
      return { success: true, message: 'Trendyol API connection OK' };
    } catch (error) {
      return { success: false, message: error.message };
    }
  }
}
