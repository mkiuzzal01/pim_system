import { Controller, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiSecurity } from '@nestjs/swagger';
import { JwtOrApiKeyGuard } from '../auth/guards/jwt-or-api-key.guard';
import { ImportsService } from './imports.service';

/**
 * One-time setup operations — requires JWT (admin) or X-API-Key.
 */
@ApiTags('setup')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('setup')
@UseGuards(JwtOrApiKeyGuard)
export class SetupController {
  constructor(private importsService: ImportsService) {}

  @Post('sync-categories')
  @ApiOperation({ summary: 'One-time category sync for all existing products' })
  async syncCategories() {
    return this.importsService.syncCategoriesForAllProducts();
  }
}
