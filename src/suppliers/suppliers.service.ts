import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Supplier } from '../database/entities';

@Injectable()
export class SuppliersService {
  private readonly logger = new Logger(SuppliersService.name);

  constructor(
    @InjectRepository(Supplier)
    private supplierRepository: Repository<Supplier>,
  ) {}

  async findAll(): Promise<Supplier[]> {
    return this.supplierRepository.find({
      order: { name: 'ASC' },
    });
  }

  async findOne(id: string): Promise<Supplier | null> {
    return this.supplierRepository.findOne({ where: { id } });
  }

  async updatePricingRules(
    id: string,
    pricingRules: {
      multiplier?: number;
      margin?: number;
      minPrice?: number;
    },
  ): Promise<Supplier> {
    const supplier = await this.supplierRepository.findOne({ where: { id } });
    if (!supplier) {
      throw new Error(`Supplier ${id} not found`);
    }

    supplier.pricingRules = {
      ...supplier.pricingRules,
      ...pricingRules,
    };

    // this.logger.log(`Updated pricing rules for supplier ${id}: ${JSON.stringify(pricingRules)}`);
    return this.supplierRepository.save(supplier);
  }

  async getPricingRules(supplierId: string): Promise<{
    multiplier: number;
    margin: number;
    minPrice: number;
  }> {
    const supplier = await this.supplierRepository.findOne({
      where: { id: supplierId },
    });

    return {
      multiplier: supplier?.pricingRules?.multiplier ?? 1.0,
      margin: supplier?.pricingRules?.margin ?? 1.2,
      minPrice: supplier?.pricingRules?.minPrice ?? 30,
    };
  }
}
