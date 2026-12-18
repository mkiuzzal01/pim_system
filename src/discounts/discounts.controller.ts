import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { DiscountsService } from './discounts.service';
import { DiscountRule } from '../database/entities';
import { CreateDiscountDto } from './dto/create-discount.dto';

@Controller('discounts')
@UseGuards(AuthGuard('jwt'))
export class DiscountsController {
  constructor(private readonly discountsService: DiscountsService) {}

  @Get()
  async findAll() {
    return this.discountsService.findAll();
  }

  @Get('active')
  async findActive(@Query('supplierId') supplierId?: string) {
    return this.discountsService.findActive(supplierId);
  }

  @Get('calculate')
  async calculateDiscount(
    @Query('price') price: string,
    @Query('supplierId') supplierId?: string,
  ) {
    return this.discountsService.applyDiscount(Number(price), supplierId);
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    return this.discountsService.findOne(id);
  }

  @Post()
  async create(@Body() data: CreateDiscountDto) {
    return this.discountsService.create(data);
  }

  @Put(':id')
  async update(@Param('id') id: string, @Body() data: Partial<DiscountRule>) {
    return this.discountsService.update(id, data);
  }

  @Delete(':id')
  async delete(@Param('id') id: string) {
    await this.discountsService.delete(id);
    return { success: true };
  }

  @Post(':id/toggle-active')
  async toggleActive(@Param('id') id: string) {
    return this.discountsService.toggleActive(id);
  }
}
