import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class ImageCacheService {
  private readonly logger = new Logger(ImageCacheService.name);

  constructor() {
    // this.logger.log('Image caching disabled to preserve disk space');
  }

  async get(
    _url: string,
    _target: string,
    _removeBackground: boolean,
  ): Promise<Buffer | null> {
    // Caching disabled
    return null;
  }

  async set(
    _url: string,
    _target: string,
    _removeBackground: boolean,
    _buffer: Buffer,
  ): Promise<void> {
    // Caching disabled - no-op
  }
}
