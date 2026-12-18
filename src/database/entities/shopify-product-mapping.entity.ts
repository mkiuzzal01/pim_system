import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity('shopify_product_mappings')
@Index(['pimProductId'], { unique: true })
@Index(['shopifyProductId'])
@Index(['pimSku'])
export class ShopifyProductMapping {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'pim_product_id' })
  pimProductId: string;

  @Column({ name: 'pim_sku', length: 20 })
  pimSku: string;

  @Column({ name: 'shopify_product_id' })
  shopifyProductId: string;

  @Column({ name: 'shopify_variant_id' })
  shopifyVariantId: string;

  @Column({ name: 'shopify_inventory_item_id' })
  shopifyInventoryItemId: string;

  @Column({ name: 'shopify_handle', nullable: true })
  shopifyHandle: string;

  @Column({ name: 'last_synced_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  lastSyncedAt: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
