import {
  Controller,
  Post,
  Get,
  Param,
  UseGuards,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiSecurity,
} from '@nestjs/swagger';
import { JwtOrApiKeyGuard } from '../auth/guards/jwt-or-api-key.guard';
import { ImportsService } from './imports.service';
import { AuditService } from './audit.service';

@ApiTags('imports')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('imports')
@UseGuards(JwtOrApiKeyGuard)
export class ImportsController {
  constructor(
    private importsService: ImportsService,
    private auditService: AuditService,
  ) {}

  @Post('trigger/:supplierId')
  @ApiOperation({ summary: 'Trigger manual import for a supplier' })
  @ApiParam({ name: 'supplierId', enum: ['dreamlove', 'matterhorn', 'mwgrosshandel'] })
  async triggerImport(@Param('supplierId') supplierId: string) {
    return this.importsService.triggerImport(supplierId, true);
  }

  @Get('history')
  @ApiOperation({ summary: 'Get import history' })
  @ApiQuery({ name: 'supplierId', required: false })
  async getImportHistory(@Query('supplierId') supplierId?: string) {
    return this.importsService.getImportHistory(supplierId);
  }

  @Get('audit/product/:productId')
  @ApiOperation({ summary: 'Get audit history for a product' })
  @ApiParam({ name: 'productId' })
  async getProductAuditHistory(@Param('productId') productId: string) {
    return this.auditService.getProductHistory(productId);
  }

  @Get('audit/recent')
  @ApiOperation({ summary: 'Get recent audit changes' })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  async getRecentChanges(@Query('limit') limit = 50) {
    return this.auditService.getRecentChanges(limit);
  }

  @Post('sync-categories')
  @ApiOperation({ summary: 'Sync categories for all existing products from raw data' })
  async syncCategories() {
    return this.importsService.syncCategoriesForAllProducts();
  }
}