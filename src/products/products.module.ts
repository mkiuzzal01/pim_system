import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductsService } from './products.service';
import { ProductsController } from './products.controller';
import { CategoriesService } from './categories.service';
import { CategoriesController } from './categories.controller';
import { Product, Category, ProductAuditLog } from '../database/entities';
import { AuditService } from '../imports/audit.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, Category, ProductAuditLog]),
  ],
  controllers: [ProductsController, CategoriesController],
  providers: [ProductsService, CategoriesService, AuditService],
  exports: [ProductsService, CategoriesService],
})
export class ProductsModule {}