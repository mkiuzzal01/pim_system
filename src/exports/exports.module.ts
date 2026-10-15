import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bull';
import { ExportsService } from './exports.service';
import { ExportsController } from './exports.controller';
import { AmorubiController } from './amorubi.controller';
import { ExportsGateway } from './exports.gateway';
import { GalaxusExporter } from './exporters/galaxus.exporter';
import { NaldaExporter } from './exporters/nalda.exporter';
import { GalaxusFormatService } from './shared/galaxus-format.service';
import { TemuExporter } from './exporters/temu.exporter';
import { TrendyolExporter } from './exporters/trendyol.exporter';
import { TrendyolApiClient } from './trendyol/trendyol.api.client';
import { AmazonExporter } from './amazon/amazon.exporter';
import { AmazonLwaService } from './amazon/amazon.lwa.service';
import { AmazonSpApiClient } from './amazon/amazon.sp-api.client';
import { AmorubiExporter } from './exporters/amorubi.exporter';
import { ShopifyExporter } from './exporters/shopify.exporter';
import { ShopifyApiClient } from './shopify/shopify.api.client';
import { ShopifyVariantGrouper } from './shopify/shopify.variant-grouper';
import { ShopifyCategoryMapper } from './shopify/shopify.category-mapper';
import { EmagApiClient } from './emag/emag.api.client';
import { EmagExporter } from './emag/emag.exporter';
import { ChannelCleanupService } from './channel-cleanup.service';
import { ExportProcessor } from './export.processor';
import { ProductsModule } from '../products/products.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { DiscountsModule } from '../discounts/discounts.module';
import { Product } from '../database/entities';
import { ExportHistory } from '../database/entities/ExportHistory.entity';
import { ShopifyProductMapping } from '../database/entities/shopify-product-mapping.entity';
import { ShopifyCollectionMapping } from '../database/entities/shopify-collection-mapping.entity';
import { EmagSettings } from '../database/entities/emag-settings.entity';
import { EmagSettingsService } from './emag/emag-settings.service';
import { AboutYouApiClient } from './aboutyou/aboutyou.api.client';
import { AboutYouExporter } from './aboutyou/aboutyou.exporter';
import { AboutYouProductMapping } from '../database/entities/aboutyou-product-mapping.entity';
import { AboutYouMasterMapping } from '../database/entities/aboutyou-master-mapping.entity';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      Product,
      ExportHistory,
      ShopifyProductMapping,
      ShopifyCollectionMapping,
      EmagSettings,
      AboutYouProductMapping,
      AboutYouMasterMapping,
    ]),
    HttpModule,
    BullModule.registerQueue({
      name: 'export',
    }),
    ProductsModule,
    SuppliersModule,
    DiscountsModule,
  ],
  controllers: [ExportsController, AmorubiController],
  providers: [
    ExportsService,
    ExportsGateway,
    ExportProcessor,
    GalaxusFormatService,
    GalaxusExporter,
    NaldaExporter,
    TemuExporter,
    TrendyolExporter,
    TrendyolApiClient,
    AmazonExporter,
    AmazonLwaService,
    AmazonSpApiClient,
    AmorubiExporter,
    ShopifyExporter,
    ShopifyApiClient,
    ShopifyVariantGrouper,
    ShopifyCategoryMapper,
    EmagApiClient,
    EmagExporter,
    EmagSettingsService,
    AboutYouApiClient,
    AboutYouExporter,
    ChannelCleanupService,
  ],
  exports: [ExportsService, ShopifyExporter, ChannelCleanupService, AmorubiExporter, EmagExporter, EmagSettingsService, AboutYouExporter],
})
export class ExportsModule {}