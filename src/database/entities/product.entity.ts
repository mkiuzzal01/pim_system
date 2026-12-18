import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  OneToMany,
  ManyToMany,
  JoinTable,
} from 'typeorm';
import { ProductAuditLog } from './product-audit-log.entity';
import { Category } from './category.entity';

@Entity('products')
@Index(['supplierId', 'supplierProductId'], { unique: true })
@Index(['internalSku'], { unique: true })
@Index(['ean'])
@Index(['supplierId'])
@Index(['isActive'])
@Index(['isActive', 'supplierId'])
@Index(['updatedAt'])
export class Product {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'supplier_id', length: 50 })
  supplierId: string;

  @Column({ name: 'supplier_product_id', length: 255 })
  supplierProductId: string;

  @Column({ name: 'internal_sku', length: 10, unique: true })
  internalSku: string;

  @Column({ name: 'supplier_sku', length: 100 })
  supplierSku: string;

  @Column('text')
  title: string;

  @Column('text', { nullable: true })
  description: string;

  @Column({ length: 255, nullable: true })
  brand: string;

  @Column({ length: 50, nullable: true })
  ean: string;

  @Column('decimal', { precision: 10, scale: 2, nullable: true })
  price: number;

  @Column('int', { default: 0 })
  stock: number;

  @Column('jsonb', { nullable: true })
  images: string[];

  @Column('jsonb', { nullable: true })
  attributes: Record<string, any>;

  @Column('jsonb', { nullable: true, name: 'raw_data' })
  rawData: Record<string, any>;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ name: 'deactivated_at', type: 'timestamp', nullable: true })
  deactivatedAt: Date;

  @Column({ name: 'woocommerce_url', length: 500, nullable: true })
  woocommerceUrl: string;

  @Column({ name: 'temu_goods_id', length: 100, nullable: true })
  temuGoodsId: string;

  @Column({ name: 'shopify_url', length: 500, nullable: true })
  shopifyUrl: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @OneToMany(() => ProductAuditLog, (auditLog) => auditLog.product)
  auditLogs: ProductAuditLog[];

  @ManyToMany(() => Category, (category) => category.products)
  @JoinTable({
    name: 'product_categories',
    joinColumn: { name: 'product_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'category_id', referencedColumnName: 'id' },
  })
  categories: Category[];
}