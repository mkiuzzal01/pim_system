import {
  Controller,
  Get,
  Query,
  Res,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { ImageProxyService } from './image-proxy.service';

@Controller('img')
export class ImageProxyController {
  constructor(private readonly imageProxyService: ImageProxyService) {}

  @Get()
  async getImage(
    @Query('url') url: string,
    @Query('ratio') ratio: string,
    @Query('target') target: string,
    @Query('removeBackground') removeBackground: string,
    @Res() res: Response,
  ) {
    if (!url) {
      throw new HttpException(
        'URL parameter is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Default ratio based on target platform
    let aspectRatio = ratio || '1:1';
    if (target === 'aboutyou' && !ratio) {
      aspectRatio = '3:4'; // AboutYou default 3:4 ratio (1125x1500)
    }

    // Parse removeBackground parameter
    const shouldRemoveBackground =
      removeBackground === 'true' || removeBackground === '1';

    try {
      const { buffer, contentType } =
        await this.imageProxyService.convertImage(
          url,
          aspectRatio,
          target,
          shouldRemoveBackground,
        );

      res.set({
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400', // Cache for 24 hours
      });

      res.send(buffer);
    } catch (error) {
      throw new HttpException(
        `Failed to process image: ${error.message}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
