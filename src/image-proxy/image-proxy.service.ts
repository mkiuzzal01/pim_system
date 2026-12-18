import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import * as sharp from 'sharp';
import { BackgroundRemovalService } from './background-removal.service';
import { ImageCacheService } from './image-cache.service';

@Injectable()
export class ImageProxyService {
  private readonly logger = new Logger(ImageProxyService.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly backgroundRemovalService: BackgroundRemovalService,
    private readonly imageCacheService: ImageCacheService,
  ) {}

  async convertImage(
    imageUrl: string,
    aspectRatio: string,
    target?: string,
    removeBackground: boolean = false,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    // Check cache first
    const cached = await this.imageCacheService.get(
      imageUrl,
      target || 'default',
      removeBackground,
    );
    if (cached) {
      // this.logger.log(`Returning cached image for ${imageUrl}`);
      return {
        buffer: cached,
        contentType: removeBackground ? 'image/png' : 'image/jpeg',
      };
    }

    try {
      // Download the original image
      // this.logger.log(`Fetching image: ${imageUrl}`);
      const response = await firstValueFrom(
        this.httpService.get(imageUrl, { responseType: 'arraybuffer' }),
      );
      const imageBuffer = Buffer.from(response.data);

      // Parse aspect ratio (e.g., "3:4", "1:1", "16:9")
      const [widthRatio, heightRatio] = aspectRatio.split(':').map(Number);
      if (!widthRatio || !heightRatio) {
        throw new Error(`Invalid aspect ratio: ${aspectRatio}`);
      }

      // Calculate target dimensions based on aspect ratio and platform
      let targetWidth: number;
      let targetHeight: number;

      if (target === 'aboutyou') {
        // AboutYou requires minimum 1125x1500 (3:4 ratio)
        targetWidth = 1125;
        targetHeight = 1500;
      } else if (widthRatio === 3 && heightRatio === 4) {
        // TEMU apparel -> 1340x1785
        targetWidth = 1340;
        targetHeight = 1785;
      } else if (widthRatio === 1 && heightRatio === 1) {
        // Square images -> 800x800
        targetWidth = 800;
        targetHeight = 800;
      } else {
        // Generic calculation for other ratios
        targetWidth = 800;
        targetHeight = Math.round((800 * heightRatio) / widthRatio);
      }

      // this.logger.log(
      //   `Converting image to ${widthRatio}:${heightRatio} (${targetWidth}x${targetHeight}) for ${target || 'default'}`,
      // );

      // Get original image metadata
      const metadata = await sharp(imageBuffer).metadata();
      const origWidth = metadata.width || 0;
      const origHeight = metadata.height || 0;

      // For AboutYou: upscale if necessary to meet minimum requirements
      let finalWidth = targetWidth;
      let finalHeight = targetHeight;

      if (target === 'aboutyou') {
        // Always ensure minimum 1125x1500, upscale if needed
        if (origWidth < 1125 || origHeight < 1500) {
          // Calculate scale factor to meet minimum
          const scaleW = 1125 / Math.max(origWidth, 1);
          const scaleH = 1500 / Math.max(origHeight, 1);
          const scale = Math.max(scaleW, scaleH);
          finalWidth = Math.max(1125, Math.round(origWidth * scale));
          finalHeight = Math.max(1500, Math.round(origHeight * scale));
          // this.logger.log(
          //   `Upscaling image from ${origWidth}x${origHeight} to ${finalWidth}x${finalHeight}`,
          // );
        }
      }

      let resultBuffer: Buffer;
      let contentType: string;

      if (removeBackground) {
        // Remove background and output as PNG with transparency
        try {
          // this.logger.log('Processing image with background removal...');

          // First remove the background
          const noBgBuffer =
            await this.backgroundRemovalService.removeImageBackground(
              imageBuffer,
            );

          // Then resize to target dimensions (transparent background)
          resultBuffer = await sharp(noBgBuffer)
            .resize(finalWidth, finalHeight, {
              fit: 'contain',
              background: { r: 0, g: 0, b: 0, alpha: 0 },
            })
            .png()
            .toBuffer();

          contentType = 'image/png';
          // this.logger.log('Background removal completed successfully');
        } catch (error) {
          this.logger.error(
            `Background removal failed, falling back to white background: ${error.message}`,
          );
          // Fallback: return JPEG with white background
          resultBuffer = await sharp(imageBuffer)
            .resize(finalWidth, finalHeight, {
              fit: 'contain',
              background: { r: 255, g: 255, b: 255 },
            })
            .jpeg({
              quality: 92,
              progressive: true,
            })
            .toBuffer();
          contentType = 'image/jpeg';
        }
      } else {
        // Standard processing: JPEG with white background
        resultBuffer = await sharp(imageBuffer)
          .resize(finalWidth, finalHeight, {
            fit: 'contain',
            background: { r: 255, g: 255, b: 255 },
          })
          .jpeg({
            quality: 92,
            progressive: true,
          })
          .toBuffer();
        contentType = 'image/jpeg';
      }

      // Cache the result
      await this.imageCacheService.set(
        imageUrl,
        target || 'default',
        removeBackground,
        resultBuffer,
      );

      return {
        buffer: resultBuffer,
        contentType,
      };
    } catch (error) {
      this.logger.error(`Error converting image: ${error.message}`);
      throw error;
    }
  }
}
