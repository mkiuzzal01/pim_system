import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('discount_rules')
export class DiscountRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 255 })
  name: string;

  @Column('decimal', { precision: 10, scale: 2, name: 'min_price' })
  minPrice: number;

  @Column('decimal', { precision: 10, scale: 2, name: 'max_price', nullable: true })
  maxPrice: number | null;

  @Column('decimal', { precision: 5, scale: 2, name: 'discount_percent' })
  discountPercent: number;

  @Column({ name: 'supplier_id', length: 50, nullable: true })
  supplierId: string | null;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ default: 0 })
  priority: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
