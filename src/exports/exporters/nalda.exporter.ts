import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as SftpClient from 'ssh2-sftp-client';
import * as fs from 'fs/promises';
import * as path from 'path';
import { classifyError } from '../export-error';
import { GalaxusFormatService } from '../shared/galaxus-format.service';

@Injectable()
export class NaldaExporter {
  private readonly logger = new Logger(NaldaExporter.name);

  constructor(
    private galaxusFormat: GalaxusFormatService,
    private configService: ConfigService,
  ) {}

  async export(options: { uploadToSftp?: boolean } = {}): Promise<{
    success: boolean;
    message: string;
    files?: string[];
    filePaths?: string[];
  }> {
    const { uploadToSftp = false } = options;

    try {
      const bundle = await this.galaxusFormat.buildNaldaNativeBundle();

      const exportDir = path.join(process.cwd(), 'exports', 'nalda');
      await fs.mkdir(exportDir, { recursive: true });

      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `products_from_digifun${timestamp}.csv`;
      const filePath = path.join(exportDir, filename);

      await fs.writeFile(filePath, bundle.csv, 'utf8');

      if (uploadToSftp) {
        const uploaded = await this.uploadToSftp(bundle.csv, filename);
        return {
          success: uploaded,
          message: uploaded
            ? `Exported ${bundle.productCount} products to Nalda via SFTP`
            : 'CSV generated but Nalda SFTP upload failed',
          files: [filename],
          filePaths: [filePath],
        };
      }

      return {
        success: true,
        message: `Generated Nalda CSV for ${bundle.productCount} products`,
        files: [filename],
        filePaths: [filePath],
      };
    } catch (error) {
      const errorType = classifyError(error);
      this.logger.error(`Nalda export failed [${errorType}]: ${error.message}`);
      return {
        success: false,
        message: `Export failed: ${error.message}`,
      };
    }
  }

  private async uploadToSftp(
    csvContent: string,
    filename: string,
  ): Promise<boolean> {
    const sftp = new (SftpClient as any)();

    try {
      const host = this.configService.get<string>('nalda.sftp.host');
      const username = this.configService.get<string>('nalda.sftp.username');
      const password = this.configService.get<string>('nalda.sftp.password');

      if (!host || !username || !password) {
        this.logger.warn('NALDA SFTP credentials missing');
        return false;
      }

      await sftp.connect({
        host,
        port: this.configService.get<number>('nalda.sftp.port') || 22,
        username,
        password,
        readyTimeout: 30000,
      });

      const cwd = await sftp.cwd();
      this.logger.log(`SFTP CWD: ${cwd}`);

      // ❌ HARD FIX: NEVER use ProductData unless confirmed existing
      let remoteDir =
        this.configService.get<string>('nalda.sftp.directory') || '';

      remoteDir = remoteDir.trim();

      // 🔥 SAFETY: force root upload if anything risky
      const isInvalidDir =
        !remoteDir ||
        remoteDir === '/' ||
        remoteDir.toLowerCase() === 'productdata';

      let remotePath: string;

      if (isInvalidDir) {
        remotePath = `/${filename}`; // ✔ safe root upload
      } else {
        remoteDir = remoteDir.replace(/\/+$/, '');
        remotePath = `/${remoteDir}/${filename}`.replace(/\/+/g, '/');
      }

      this.logger.log(`Uploading file to: ${remotePath}`);

      await sftp.put(Buffer.from(csvContent, 'utf8'), remotePath);

      this.logger.log('Nalda SFTP upload completed successfully');
      return true;
    } catch (error) {
      this.logger.error(`Nalda SFTP upload failed: ${error.message}`);
      return false;
    } finally {
      try {
        await sftp.end();
      } catch {}
    }
  }
}
