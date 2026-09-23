import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { AmazonLwaService } from './amazon.lwa.service';
import { AmazonSpApiConfig } from './amazon.types';

/**
 * SP-API Listings Items API (simplified)
 * @see https://developer-docs.amazon.com/sp-api/docs/listings-items-api
 */
@Injectable()
export class AmazonSpApiClient {
  private readonly logger = new Logger(AmazonSpApiClient.name);

  constructor(
    private httpService: HttpService,
    private lwaService: AmazonLwaService,
  ) {}

  private async request<T>(
    method: 'GET' | 'PUT' | 'PATCH' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const cfg = this.lwaService.getConfig();
    if (!cfg) {
      throw new Error('Amazon SP-API not configured');
    }

    const accessToken = await this.lwaService.getAccessToken();
    const url = `${cfg.endpoint}${path}`;

    const response = await firstValueFrom(
      this.httpService.request<T>({
        method,
        url,
        data: body,
        headers: {
          'x-amz-access-token': accessToken,
          'Content-Type': 'application/json',
          'User-Agent': 'DigiFunPIM/1.0 (Language=Node)',
        },
        timeout: 120000,
      }),
    );

    return response.data;
  }

  /**
   * PUT /listings/2021-08-01/items/{sellerId}/{sku}
   * Requires valid productType + attributes per Amazon product type schema.
   */
  async putListingsItem(
    sku: string,
    productType: string,
    attributes: Record<string, unknown>,
  ): Promise<unknown> {
    const cfg = this.lwaService.getConfig() as AmazonSpApiConfig;
    const encodedSku = encodeURIComponent(sku);

    return this.request(
      'PUT',
      `/listings/2021-08-01/items/${cfg.sellerId}/${encodedSku}?marketplaceIds=${cfg.marketplaceId}`,
      {
        productType,
        requirements: 'LISTING',
        attributes,
      },
    );
  }

  async testConnection(): Promise<{ success: boolean; message: string }> {
    try {
      if (!this.lwaService.isConfigured()) {
        return {
          success: false,
          message:
            'Set AMAZON_LWA_CLIENT_ID, AMAZON_LWA_CLIENT_SECRET, AMAZON_LWA_REFRESH_TOKEN, AMAZON_SELLER_ID',
        };
      }
      await this.lwaService.getAccessToken();
      return { success: true, message: 'Amazon LWA token obtained successfully' };
    } catch (error) {
      return { success: false, message: error.message };
    }
  }
}
