import {
  Entity,
  Column,
  PrimaryColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum FeedType {
  CSV = 'CSV',
  XML = 'XML',
  API = 'API',
}

@Entity('suppliers')
export class Supplier {
  @PrimaryColumn({ length: 50 })
  id: string;

  @Column({ length: 255 })
  name: string;

  @Column({ length: 100, nullable: true })
  country: string;

  @Column('text', { name: 'feed_url' })
  feedUrl: string;

  @Column({
    type: 'enum',
    enum: FeedType,
    name: 'feed_type',
  })
  feedType: FeedType;

  @Column('jsonb', { name: 'field_mapping' })
  fieldMapping: Record<string, any>;

  @Column('jsonb', { name: 'pricing_rules', nullable: true })
  pricingRules: {
    multiplier?: number;
    margin?: number;
    minPrice?: number;
  };

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column('text', { nullable: true })
  notes: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}