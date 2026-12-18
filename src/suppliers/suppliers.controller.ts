import {
  Controller,
  Get,
  Param,
  Put,
  Body,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SuppliersService } from './suppliers.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { UserRole } from '../database/entities/user.entity';

@Controller('suppliers')
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class SuppliersController {
  constructor(private readonly suppliersService: SuppliersService) {}

  @Get()
  async findAll() {
    return this.suppliersService.findAll();
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.suppliersService.findOne(id);
  }

  @Put(':id/pricing')
  @Roles(UserRole.ADMIN, UserRole.MANAGER)
  async updatePricingRules(
    @Param('id') id: string,
    @Body()
    pricingRules: {
      multiplier?: number;
      margin?: number;
      minPrice?: number;
    },
  ) {
    return this.suppliersService.updatePricingRules(id, pricingRules);
  }
}
