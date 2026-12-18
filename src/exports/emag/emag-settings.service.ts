import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EmagSettings } from '../../database/entities/emag-settings.entity';

export interface EmagSettingsDto {
  exchangeRate: number;
  margin: number;
  minPrice: number;
}

@Injectable()
export class EmagSettingsService {
  private readonly logger = new Logger(EmagSettingsService.name);
  private settingsCache: EmagSettings | null = null;

  constructor(
    @InjectRepository(EmagSettings)
    private settingsRepository: Repository<EmagSettings>,
  ) {}

  async getSettings(): Promise<EmagSettings> {
    // Return cached settings if available
    if (this.settingsCache) {
      return this.settingsCache;
    }

    // Try to get settings from database
    let settings = await this.settingsRepository.findOne({
      where: { isActive: true },
    });

    // If no settings exist, create default settings
    if (!settings) {
      // this.logger.log('No eMAG settings found, creating defaults');
      settings = this.settingsRepository.create({
        exchangeRate: 4.97, // Default EUR to RON rate
        margin: 1.3, // 30% margin
        minPrice: 50.0, // Minimum 50 RON
        isActive: true,
      });
      await this.settingsRepository.save(settings);
    }

    this.settingsCache = settings;
    return settings;
  }

  async updateSettings(dto: EmagSettingsDto): Promise<EmagSettings> {
    let settings = await this.settingsRepository.findOne({
      where: { isActive: true },
    });

    if (!settings) {
      settings = this.settingsRepository.create({
        ...dto,
        isActive: true,
      });
    } else {
      settings.exchangeRate = dto.exchangeRate;
      settings.margin = dto.margin;
      settings.minPrice = dto.minPrice;
    }

    const saved = await this.settingsRepository.save(settings);
    this.settingsCache = saved;
    // this.logger.log(
    //   `eMAG settings updated: rate=${dto.exchangeRate}, margin=${dto.margin}, minPrice=${dto.minPrice}`,
    // );
    return saved;
  }

  // Calculate price in RON from EUR
  calculatePrice(priceEur: number): number {
    const settings = this.settingsCache;
    if (!settings) {
      // Use defaults if cache not loaded
      return Math.round(priceEur * 1.3 * 4.97 * 100) / 100;
    }

    const priceRon = priceEur * settings.margin * settings.exchangeRate;
    return Math.max(Math.round(priceRon * 100) / 100, settings.minPrice);
  }

  // Async version that loads settings if needed
  async calculatePriceAsync(priceEur: number): Promise<number> {
    const settings = await this.getSettings();
    const priceRon =
      priceEur * Number(settings.margin) * Number(settings.exchangeRate);
    return Math.max(
      Math.round(priceRon * 100) / 100,
      Number(settings.minPrice),
    );
  }

  clearCache(): void {
    this.settingsCache = null;
  }
}
