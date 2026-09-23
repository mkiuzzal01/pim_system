import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { AmazonLwaTokenResponse, AmazonSpApiConfig } from './amazon.types';

/** Login with Amazon (LWA) token exchange for SP-API */
@Injectable()
export class AmazonLwaService {
  private readonly logger = new Logger(AmazonLwaService.name);
  private cachedToken: { accessToken: string; expiresAt: number } | null = null;

  constructor(
    private httpService: HttpService,
    private configService: ConfigService,
  ) {}

  getConfig(): AmazonSpApiConfig | null {
    const lwaClientId = this.configService.get<string>('amazon.lwaClientId');
    const lwaClientSecret = this.configService.get<string>('amazon.lwaClientSecret');
    const lwaRefreshToken = this.configService.get<string>('amazon.lwaRefreshToken');
    const sellerId = this.configService.get<string>('amazon.sellerId');
    const marketplaceId = this.configService.get<string>('amazon.marketplaceId');

    if (!lwaClientId || !lwaClientSecret || !lwaRefreshToken || !sellerId) {
      return null;
    }

    const region = (this.configService.get<string>('amazon.region') || 'eu') as
      | 'eu'
      | 'na'
      | 'fe';

    const endpoints: Record<string, string> = {
      eu: 'https://sellingpartnerapi-eu.amazon.com',
      na: 'https://sellingpartnerapi-na.amazon.com',
      fe: 'https://sellingpartnerapi-fe.amazon.com',
    };

    return {
      region,
      endpoint: endpoints[region] || endpoints.eu,
      marketplaceId: marketplaceId || 'A1PA6795UKMFR9',
      sellerId,
      lwaClientId,
      lwaClientSecret,
      lwaRefreshToken,
      defaultProductType:
        this.configService.get<string>('amazon.defaultProductType') || 'PRODUCT',
    };
  }

  isConfigured(): boolean {
    return !!this.getConfig();
  }

  async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt - 60_000) {
      return this.cachedToken.accessToken;
    }

    const cfg = this.getConfig();
    if (!cfg) {
      throw new Error('Amazon SP-API is not configured');
    }

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: cfg.lwaRefreshToken,
      client_id: cfg.lwaClientId,
      client_secret: cfg.lwaClientSecret,
    });

    const response = await firstValueFrom(
      this.httpService.post<AmazonLwaTokenResponse>(
        'https://api.amazon.com/auth/o2/token',
        body.toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: 30000,
        },
      ),
    );

    this.cachedToken = {
      accessToken: response.data.access_token,
      expiresAt: Date.now() + response.data.expires_in * 1000,
    };

    return this.cachedToken.accessToken;
  }
}
