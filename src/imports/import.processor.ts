import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { ImportsService } from './imports.service';
import { ImportsGateway } from './imports.gateway';

interface ImportJobData {
  supplierId: string;
  importLogId: string;
  manual: boolean;
}

@Processor('import')
export class ImportProcessor {
  private readonly logger = new Logger(ImportProcessor.name);

  constructor(
    private importsService: ImportsService,
    private importsGateway: ImportsGateway,
  ) {}

  @Process('import-products')
  async handleImport(job: Job<ImportJobData>) {
    const { supplierId, importLogId, manual } = job.data;

    // this.logger.log(
    //   `Processing import for ${supplierId} (${manual ? 'manual' : 'scheduled'})`,
    // );

    try {
      await this.importsService.processImport(supplierId, importLogId);
      // this.logger.log(`Import completed for ${supplierId}`);
    } catch (error) {
      this.logger.error(
        `Import failed for ${supplierId}: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }
}
