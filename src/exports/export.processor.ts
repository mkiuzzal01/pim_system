import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { ExportsService, ExportJobData } from './exports.service';

@Processor('export')
export class ExportProcessor {
  private readonly logger = new Logger(ExportProcessor.name);

  constructor(private exportsService: ExportsService) {}

  @Process('export-products')
  async handleExport(job: Job<ExportJobData>) {
    const { type, manual, uploadToSftp } = job.data;

    // this.logger.log(
    //   `Processing ${type} export (${manual ? 'manual' : 'scheduled'}, upload: ${uploadToSftp ? 'yes' : 'local only'})`,
    // );

    try {
      const result = await this.exportsService.processExport(
        type,
        uploadToSftp,
      );
      // this.logger.log(`Export completed for ${type}`);
      return result;
    } catch (error) {
      this.logger.error(
        `Export failed for ${type}: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }
}
