import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import { ImageProxyController } from './image-proxy.controller';
import { ImageProxyService } from './image-proxy.service';
import { BackgroundRemovalService } from './background-removal.service';
import { ImageCacheService } from './image-cache.service';

@Module({
  imports: [HttpModule, ConfigModule],
  controllers: [ImageProxyController],
  providers: [ImageProxyService, BackgroundRemovalService, ImageCacheService],
  exports: [ImageProxyService],
})
export class ImageProxyModule {}
