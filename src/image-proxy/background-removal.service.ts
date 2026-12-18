import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class BackgroundRemovalService {
  private readonly logger = new Logger(BackgroundRemovalService.name);
  private removeBackground: ((blob: Blob) => Promise<Blob>) | null = null;
  private isLoading = false;
  private loadPromise: Promise<void> | null = null;

  private async ensureModelLoaded(): Promise<void> {
    if (this.removeBackground) {
      return;
    }

    if (this.loadPromise) {
      await this.loadPromise;
      return;
    }

    this.loadPromise = this.loadModel();
    await this.loadPromise;
  }

  private async loadModel(): Promise<void> {
    if (this.isLoading || this.removeBackground) {
      return;
    }

    this.isLoading = true;
    // this.logger.log('Loading background removal model (ONNX)...');

    try {
      const bgRemoval = await import('@imgly/background-removal');
      this.removeBackground = bgRemoval.removeBackground;
      // this.logger.log('Background removal model loaded successfully');
    } catch (error) {
      this.logger.error(
        `Failed to load background removal model: ${error.message}`,
      );
      this.isLoading = false;
      this.loadPromise = null;
      throw error;
    }

    this.isLoading = false;
  }

  async removeImageBackground(imageBuffer: Buffer): Promise<Buffer> {
    await this.ensureModelLoaded();

    if (!this.removeBackground) {
      throw new Error('Background removal model not loaded');
    }

    // this.logger.log('Removing background from image...');

    try {
      // Convert Buffer to Uint8Array then to Blob
      const uint8Array = new Uint8Array(imageBuffer);
      const blob = new Blob([uint8Array], { type: 'image/png' });

      // Process with background removal
      const resultBlob = await this.removeBackground(blob);

      // Convert Blob back to Buffer
      const arrayBuffer = await resultBlob.arrayBuffer();
      const resultBuffer = Buffer.from(arrayBuffer);

      // this.logger.log('Background removed successfully');
      return resultBuffer;
    } catch (error) {
      this.logger.error(`Background removal failed: ${error.message}`);
      throw error;
    }
  }
}
