import {
  Controller,
  Post,
  Body,
  Get,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiBody,
} from '@nestjs/swagger';
import { AmorubiExporter } from './exporters/amorubi.exporter';

interface SyncOptions {
  dryRun?: boolean;
  updateStock?: boolean;
  updateStatus?: boolean;
  createNew?: boolean;
}

@ApiTags('exports')
@ApiBearerAuth()
@Controller('exports/amorubi')
@UseGuards(AuthGuard('jwt'))
export class AmorubiController {
  constructor(private amorubiExporter: AmorubiExporter) {}

  @Post('sync')
  @ApiOperation({ summary: 'Sync products with Amorubi/WooCommerce' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        dryRun: { type: 'boolean', default: false },
        updateStock: { type: 'boolean', default: true },
        updateStatus: { type: 'boolean', default: true },
        createNew: { type: 'boolean', default: false },
      },
    },
  })
  async syncProducts(@Body() options: SyncOptions) {
    return this.amorubiExporter.export(options);
  }

  @Get('test-connection')
  @ApiOperation({ summary: 'Test WooCommerce API connection' })
  async testConnection() {
    return this.amorubiExporter.testConnection();
  }
}