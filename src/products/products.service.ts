import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Like, FindOptionsWhere } from 'typeorm';
import { Product } from '../database/entities/product.entity';
import { AuditService } from '../imports/audit.service';
import { AuditAction } from '../database/entities/product-audit-log.entity';

export interface ProductFilterDto {
  search?: string;
  supplierId?: string;
  brand?: string;
  isActive?: boolean;
  minPrice?: number;
  maxPrice?: number;
  minStock?: number;
  page?: number;
  limit?: number;
}

import { UpdateProductDto } from './dto/update-product.dto';
export { UpdateProductDto } from './dto/update-product.dto';

@Injectable()
export class ProductsService {
  constructor(
    @InjectRepository(Product)
    private productRepository: Repository<Product>,
    private auditService: AuditService,
  ) {}

  async findAll(filters: ProductFilterDto) {
    const {
      search,
      supplierId,
      brand,
      isActive,
      minPrice,
      maxPrice,
      minStock,
      page = 1,
      limit = 50
    } = filters;

    const where: FindOptionsWhere<Product> = {};

    if (supplierId) where.supplierId = supplierId;
    if (brand) where.brand = brand;
    if (isActive !== undefined) where.isActive = isActive;

    const query = this.productRepository.createQueryBuilder('product');

    // Apply base filters
    Object.keys(where).forEach(key => {
      query.andWhere(`product.${key} = :${key}`, { [key]: where[key] });
    });

    // Search in title, description, internal SKU, supplier SKU, EAN
    if (search) {
      query.andWhere(
        '(product.title ILIKE :search OR product.description ILIKE :search OR product.internal_sku ILIKE :search OR product.supplier_sku ILIKE :search OR product.ean ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    // Price range
    if (minPrice !== undefined) {
      query.andWhere('product.price >= :minPrice', { minPrice });
    }
    if (maxPrice !== undefined) {
      query.andWhere('product.price <= :maxPrice', { maxPrice });
    }

    // Stock filter
    if (minStock !== undefined) {
      query.andWhere('product.stock >= :minStock', { minStock });
    }

    // Pagination
    const skip = (page - 1) * limit;
    query.skip(skip).take(limit);

    // Order by updated date
    query.orderBy('product.updatedAt', 'DESC');

    const [items, total] = await query.getManyAndCount();

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(id: string): Promise<Product> {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: ['categories'],
    });

    if (!product) {
      throw new NotFoundException(`Product ${id} not found`);
    }

    return product;
  }

  async update(
    id: string,
    updateDto: UpdateProductDto,
    userId?: string,
  ): Promise<Product> {
    const product = await this.findOne(id);
    const oldValues = { ...product };

    // Update fields
    Object.assign(product, updateDto);

    const updatedProduct = await this.productRepository.save(product);

    // Create audit log
    await this.auditService.createAuditLog({
      productId: id,
      action: AuditAction.UPDATE,
      oldValues,
      newValues: updatedProduct,
      userId,
    });

    return updatedProduct;
  }

  async toggleActive(id: string, userId?: string): Promise<Product> {
    const product = await this.findOne(id);
    const oldValues = { ...product };

    product.isActive = !product.isActive;

    if (!product.isActive) {
      product.deactivatedAt = new Date();
    } else {
      product.deactivatedAt = null;
    }

    const updatedProduct = await this.productRepository.save(product);

    // Create audit log
    await this.auditService.createAuditLog({
      productId: id,
      action: product.isActive ? AuditAction.REACTIVATE : AuditAction.DEACTIVATE,
      oldValues,
      newValues: updatedProduct,
      userId,
    });

    return updatedProduct;
  }

  async bulkToggleActive(
    productIds: string[],
    isActive: boolean,
    userId?: string,
  ): Promise<{ updated: number }> {
    const products = await this.productRepository.findBy({
      id: productIds as any,
    });

    for (const product of products) {
      const oldValues = { ...product };
      product.isActive = isActive;

      if (!isActive) {
        product.deactivatedAt = new Date();
      } else {
        product.deactivatedAt = null;
      }

      await this.productRepository.save(product);

      await this.auditService.createAuditLog({
        productId: product.id,
        action: isActive ? AuditAction.REACTIVATE : AuditAction.DEACTIVATE,
        oldValues,
        newValues: product,
        userId,
      });
    }

    return { updated: products.length };
  }

  async getStatistics() {
    const totalProducts = await this.productRepository.count();
    const activeProducts = await this.productRepository.count({
      where: { isActive: true },
    });
    const deactivatedProducts = await this.productRepository.count({
      where: { isActive: false },
    });

    // Group by supplier
    const bySupplier = await this.productRepository
      .createQueryBuilder('product')
      .select('product.supplierId', 'supplierId')
      .addSelect('COUNT(*)', 'total')
      .addSelect('SUM(CASE WHEN product.isActive = true THEN 1 ELSE 0 END)', 'active')
      .addSelect('SUM(CASE WHEN product.stock > 0 THEN 1 ELSE 0 END)', 'inStock')
      .groupBy('product.supplierId')
      .getRawMany();

    // Products with low stock
    const lowStock = await this.productRepository.count({
      where: {
        isActive: true,
        stock: 5 as any // TypeORM will handle the comparison
      },
    });

    return {
      total: totalProducts,
      active: activeProducts,
      deactivated: deactivatedProducts,
      lowStock,
      bySupplier,
    };
  }
}