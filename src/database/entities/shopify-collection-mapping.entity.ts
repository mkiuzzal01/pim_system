import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity('shopify_collection_mappings')
@Index(['pimCategoryId'])
@Index(['shopifyCollectionId'])
@Index(['shopifyCollectionHandle'])
export class ShopifyCollectionMapping {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'pim_category_id', nullable: true })
  pimCategoryId: string;

  @Column({ name: 'pim_category_name', length: 255 })
  pimCategoryName: string;

  @Column({ name: 'shopify_collection_id', nullable: true })
  shopifyCollectionId: string;

  @Column({ name: 'shopify_collection_handle', length: 255 })
  shopifyCollectionHandle: string;

  @Column({ name: 'shopify_collection_title', length: 255 })
  shopifyCollectionTitle: string;

  @Column({ name: 'supplier_id', length: 50, nullable: true })
  supplierId: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
