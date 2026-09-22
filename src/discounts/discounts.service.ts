import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DiscountRule } from '../database/entities';

@Injectable()
export class DiscountsService {
  private readonly logger = new Logger(DiscountsService.name);

  constructor(
    @InjectRepository(DiscountRule)
    private discountRuleRepository: Repository<DiscountRule>,
  ) {}

  async findAll(): Promise<DiscountRule[]> {
    return this.discountRuleRepository.find({
      order: { minPrice: 'ASC' },
    });
  }

  async findActive(supplierId?: string): Promise<DiscountRule[]> {
    const query = this.discountRuleRepository
      .createQueryBuilder('rule')
      .where('rule.is_active = :isActive', { isActive: true });

    if (supplierId) {
      query.andWhere(
        '(rule.supplier_id = :supplierId OR rule.supplier_id IS NULL)',
        {
          supplierId,
        },
      );
    } else {
      query.andWhere('rule.supplier_id IS NULL');
    }

    return query.orderBy('rule.min_price', 'ASC').getMany();
  }

  async findOne(id: string): Promise<DiscountRule | null> {
    return this.discountRuleRepository.findOne({ where: { id } });
  }

  async create(data: Partial<DiscountRule>): Promise<DiscountRule> {
    const rule = this.discountRuleRepository.create(data);
    // this.logger.log(`Created discount rule: ${data.name}`);
    return this.discountRuleRepository.save(rule);
  }

  async update(id: string, data: Partial<DiscountRule>): Promise<DiscountRule> {
    await this.discountRuleRepository.update(id, data);
    // this.logger.log(`Updated discount rule: ${id}`);
    return this.findOne(id);
  }

  async delete(id: string): Promise<void> {
    await this.discountRuleRepository.delete(id);
    // this.logger.log(`Deleted discount rule: ${id}`);
  }

  async toggleActive(id: string): Promise<DiscountRule> {
    const rule = await this.findOne(id);
    if (!rule) {
      throw new Error(`Discount rule ${id} not found`);
    }
    rule.isActive = !rule.isActive;
    return this.discountRuleRepository.save(rule);
  }

  /**
   * Calculate the discount for a given price based on active discount rules
   * Returns the discount percentage to apply (0-100)
   */
  async getDiscountForPrice(
    price: number,
    supplierId?: string,
  ): Promise<number> {
    const rules = await this.findActive(supplierId);

    // Find the best matching rule (highest discount that applies)
    let bestDiscount = 0;

    for (const rule of rules) {
      const minPrice = Number(rule.minPrice);
      const maxPrice = rule.maxPrice ? Number(rule.maxPrice) : Infinity;

      if (price >= minPrice && price < maxPrice) {
        const discount = Number(rule.discountPercent);
        if (discount > bestDiscount) {
          bestDiscount = discount;
        }
      }
    }

    return bestDiscount;
  }

  /**
   * Apply discount to a price
   * Returns the discounted price
   */
  async applyDiscount(
    price: number,
    supplierId?: string,
  ): Promise<{
    originalPrice: number;
    discountPercent: number;
    discountedPrice: number;
  }> {
    const discountPercent = await this.getDiscountForPrice(price, supplierId);
    const discountedPrice = price * (1 - discountPercent / 100);

    return {
      originalPrice: price,
      discountPercent,
      discountedPrice,
    };
  }
}
