import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';

export interface EmagProductOffer {
  id: number; // Seller internal product id (1-16777215)
  category_id: number; // eMAG category id
  name: string; // Product name (max 255 chars)
  brand: string; // Brand name
  part_number_key?: string; // eMAG part_number_key for existing products
  description?: string;
  ean?: string[];
  images?: Array<{ url: string; display_type: number }>;
  sale_price: number; // Price in local currency
  min_sale_price?: number;
  max_sale_price?: number;
  recommended_price?: number;
  currency_type?: string;
  vat_rate?: number; // VAT rate (e.g., 0.19 for 19%)
  stock?: Array<{ warehouse_id: number; value: number }>;
  handling_time?: Array<{ warehouse_id: number; value: number }>;
  status?: number; // 1 = active, 0 = inactive
  warranty?: number; // Warranty in months
  characteristics?: Array<{ id: number; value: string }>;
  vendor_category_id?: string; // Seller internal category id
}

export interface EmagApiResponse<T = any> {
  isError: boolean;
  messages: string[];
  errors?: any[];
  results: T[];
}

export interface EmagCategory {
  id: number;
  name: string;
  parent_id?: number;
  is_allowed: number;
  is_ean_mandatory: boolean;
  characteristics?: Array<{
    id: number;
    name: string;
    is_mandatory: number;
  }>;
}

@Injectable()
export class EmagApiClient {
  private readonly logger = new Logger(EmagApiClient.name);
  private client: AxiosInstance;
  private configured = false;

  constructor(private configService: ConfigService) {
    this.initializeClient();
  }

  private initializeClient(): void {
    const username =
      this.configService.get('EMAG_API_USERNAME') || 'info_digifun-ag_com';
    const password = this.configService.get('EMAG_API_PASSWORD');
    const market = this.configService.get('EMAG_MARKET') || 'ro';

    if (!password) {
      this.logger.warn('eMAG API credentials not configured');
      return;
    }

    const baseURL = `https://marketplace-api.emag.${market}/api-3`;
    const auth = Buffer.from(`${username}:${password}`).toString('base64');

    this.client = axios.create({
      baseURL,
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      timeout: 30000,
    });

    this.configured = true;
    // this.logger.log(`eMAG API client initialized for market: ${market}`);
  }

  isConfigured(): boolean {
    return this.configured;
  }

  async testConnection(): Promise<{
    success: boolean;
    message: string;
    data?: any;
  }> {
    if (!this.configured) {
      return { success: false, message: 'eMAG API credentials not configured' };
    }

    try {
      const response = await this.client.post<EmagApiResponse<EmagCategory>>(
        '/category/read',
        'data={}',
      );

      if (response.data.isError) {
        return {
          success: false,
          message: response.data.messages.join(', '),
        };
      }

      return {
        success: true,
        message: `Connected successfully. Found ${response.data.results.length} categories.`,
        data: { categoryCount: response.data.results.length },
      };
    } catch (error) {
      return {
        success: false,
        message: `Connection failed: ${error.message}`,
      };
    }
  }

  async getCategories(): Promise<EmagCategory[]> {
    const response = await this.client.post<EmagApiResponse<EmagCategory>>(
      '/category/read',
      'data={}',
    );

    if (response.data.isError) {
      throw new Error(response.data.messages.join(', '));
    }

    return response.data.results;
  }

  async getAllowedCategories(): Promise<EmagCategory[]> {
    const categories = await this.getCategories();
    return categories.filter((c) => c.is_allowed === 1);
  }

  async saveProductOffer(
    products: EmagProductOffer[],
  ): Promise<EmagApiResponse> {
    if (products.length > 50) {
      throw new Error('Maximum 50 products per request');
    }

    // eMAG API requires form-urlencoded data with 'data' key
    const params = new URLSearchParams();
    params.append('data', JSON.stringify(products));

    const response = await this.client.post<EmagApiResponse>(
      '/product_offer/save',
      params.toString(),
    );

    return response.data;
  }

  async readProductOffers(ids: number[]): Promise<EmagApiResponse> {
    const response = await this.client.post<EmagApiResponse>(
      '/product_offer/read',
      `data=${encodeURIComponent(JSON.stringify({ id: ids }))}`,
    );

    return response.data;
  }

  async countProductOffers(): Promise<number> {
    const response = await this.client.post<EmagApiResponse<{ count: number }>>(
      '/product_offer/count',
      'data={}',
    );

    if (response.data.isError) {
      throw new Error(response.data.messages.join(', '));
    }

    return response.data.results[0]?.count || 0;
  }

  async getVatRates(): Promise<any[]> {
    const response = await this.client.post<EmagApiResponse>(
      '/vat/read',
      'data={}',
    );

    if (response.data.isError) {
      throw new Error(response.data.messages.join(', '));
    }

    return response.data.results;
  }

  getMarket(): string {
    return this.configService.get('EMAG_MARKET') || 'ro';
  }
}
