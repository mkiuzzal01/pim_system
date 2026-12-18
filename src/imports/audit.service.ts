import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ProductAuditLog,
  AuditAction,
} from '../database/entities/product-audit-log.entity';

export interface CreateAuditLogDto {
  productId: string;
  action: AuditAction;
  oldValues?: any;
  newValues?: any;
  userId?: string;
}

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(ProductAuditLog)
    private auditLogRepository: Repository<ProductAuditLog>,
  ) {}

  async createAuditLog(data: CreateAuditLogDto): Promise<ProductAuditLog> {
    const changedFields = this.detectChangedFields(
      data.oldValues,
      data.newValues,
    );

    const auditLog = this.auditLogRepository.create({
      productId: data.productId,
      action: data.action,
      changedFields,
      oldValues: data.oldValues,
      newValues: data.newValues,
      userId: data.userId,
    });

    return this.auditLogRepository.save(auditLog);
  }

  private detectChangedFields(oldValues: any, newValues: any): string[] {
    if (!oldValues || !newValues) {
      return [];
    }

    const changedFields = [];
    const fieldsToCheck = [
      'title',
      'description',
      'price',
      'stock',
      'brand',
      'ean',
      'isActive',
    ];

    for (const field of fieldsToCheck) {
      if (oldValues[field] !== newValues[field]) {
        changedFields.push(field);
      }
    }

    // Check arrays
    if (JSON.stringify(oldValues.images) !== JSON.stringify(newValues.images)) {
      changedFields.push('images');
    }

    if (
      JSON.stringify(oldValues.attributes) !==
      JSON.stringify(newValues.attributes)
    ) {
      changedFields.push('attributes');
    }

    return changedFields;
  }

  async getProductHistory(productId: string): Promise<ProductAuditLog[]> {
    return this.auditLogRepository.find({
      where: { productId },
      order: { createdAt: 'DESC' },
      relations: ['user'],
    });
  }

  async getRecentChanges(limit = 50): Promise<ProductAuditLog[]> {
    return this.auditLogRepository.find({
      order: { createdAt: 'DESC' },
      take: limit,
      relations: ['product', 'user'],
    });
  }
}