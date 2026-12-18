import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as SftpClient from 'ssh2-sftp-client';
import { classifyError } from '../export-error';
import { GalaxusFormatService } from '../shared/galaxus-format.service';

@Injectable()
export class GalaxusExporter {
  private readonly logger = new Logger(GalaxusExporter.name);

  constructor(
    private galaxusFormat: GalaxusFormatService,
    private configService: ConfigService,
  ) {}

  async export(options: { uploadToSftp?: boolean } = {}): Promise<{
    success: boolean;
    message: string;
    files?: string[];
  }> {
    const { uploadToSftp = false } = options;

    try {
      this.logger.log(
        `Starting Galaxus export (upload: ${uploadToSftp ? 'yes' : 'local only'})`,
      );

      const bundle = await this.galaxusFormat.buildExportBundle('excl_vat');

      if (uploadToSftp) {
        const uploadSuccess = await this.uploadToSFTP(
          bundle.productsCsv,
          bundle.pricesChCsv,
          bundle.pricesDeCsv,
        );

        return {
          success: uploadSuccess,
          message: uploadSuccess
            ? `Successfully exported ${bundle.productCount} products to Galaxus via SFTP`
            : 'Export generated but SFTP upload failed',
          files: ['products.csv', 'prices_ch.csv', 'prices_de.csv'],
        };
      }

      return {
        success: true,
        message: `Successfully generated CSV for ${bundle.productCount} products (excl. VAT, no upload)`,
        files: ['products.csv', 'prices_ch.csv', 'prices_de.csv'],
      };
    } catch (error) {
      const errorType = classifyError(error);
      this.logger.error(
        `Galaxus export failed [${errorType}]: ${error.message}`,
      );

      return {
        success: false,
        message: `Export failed: ${error.message}`,
      };
    }
  }

  private async uploadToSFTP(
    productsCSV: string,
    pricesCHCSV: string,
    pricesDECSV: string,
  ): Promise<boolean> {
    const sftp = new (SftpClient as any)();

    try {
      const host = this.configService.get<string>('galaxus.sftp.host');
      const username = this.configService.get<string>('galaxus.sftp.username');
      const password = this.configService.get<string>('galaxus.sftp.password');

      if (!host || !username || !password) {
        this.logger.warn('Galaxus SFTP credentials missing');
        return false;
      }

      const port = this.configService.get<number>('galaxus.sftp.port') || 22;

      await sftp.connect({
        host,
        port,
        username,
        password,
        readyTimeout: 30000,
      });

      const cwd = await sftp.cwd();
      this.logger.log(`Galaxus SFTP CWD: ${cwd}`);

      // 🔥 SAFE DIR HANDLING
      let remoteDir =
        this.configService.get<string>('galaxus.sftp.directory') || '';

      remoteDir = remoteDir.trim();

      const basePath =
        !remoteDir || remoteDir === '/' || remoteDir === '.'
          ? ''
          : remoteDir.replace(/\/+$/, '');

      const buildPath = (file: string) =>
        basePath ? `${basePath}/${file}`.replace(/\/+/g, '/') : file;

      const paths = {
        products: buildPath('products.csv'),
        pricesCH: buildPath('prices_ch.csv'),
        pricesDE: buildPath('prices_de.csv'),
      };

      this.logger.log(`Uploading files to: ${JSON.stringify(paths)}`);

      // upload files
      await sftp.put(Buffer.from(productsCSV, 'utf8'), paths.products);
      await sftp.put(Buffer.from(pricesCHCSV, 'utf8'), paths.pricesCH);
      await sftp.put(Buffer.from(pricesDECSV, 'utf8'), paths.pricesDE);

      // 🔥 VERIFICATION STEP
      const verify1 = await sftp.exists(paths.products);
      const verify2 = await sftp.exists(paths.pricesCH);
      const verify3 = await sftp.exists(paths.pricesDE);

      this.logger.log(
        `Verification: products=${verify1}, ch=${verify2}, de=${verify3}`,
      );

      const success = verify1 && verify2 && verify3;

      if (!success) {
        throw new Error('Upload verification failed');
      }

      this.logger.log('Galaxus SFTP upload completed successfully');
      return true;
    } catch (error) {
      this.logger.error(`SFTP upload failed: ${error.message}`);
      return false;
    } finally {
      try {
        await sftp.end();
      } catch {}
    }
  }
}
