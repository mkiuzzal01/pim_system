import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export enum AboutYouSyncStatus {
  PENDING = 'pending',
  SYNCED = 'synced',
  FAILED = 'failed',
}

@Entity('aboutyou_product_mappings')
@Index(['pimProductId'], { unique: true })
@Index(['aboutYouStyleKey'])
@Index(['pimSku'])
@Index(['status'])
export class AboutYouProductMapping {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'pim_product_id' })
  pimProductId: string;

  @Column({ name: 'pim_sku', length: 100 })
  pimSku: string;

  @Column({ name: 'aboutyou_style_key', length: 100 })
  aboutYouStyleKey: string;

  @Column({ name: 'aboutyou_batch_id', nullable: true, length: 100 })
  aboutYouBatchId: string;

  @Column({
    name: 'status',
    type: 'enum',
    enum: AboutYouSyncStatus,
    default: AboutYouSyncStatus.PENDING,
  })
  status: AboutYouSyncStatus;

  @Column({ name: 'error', type: 'text', nullable: true })
  error: string;

  @Column({ name: 'last_synced_at', type: 'timestamp', nullable: true })
  lastSyncedAt: Date;

  @Column({ name: 'sync_attempts', type: 'int', default: 0 })
  syncAttempts: number;

  @Column({ name: 'aboutyou_brand_id', type: 'int', nullable: true })
  aboutYouBrandId: number;

  @Column({ name: 'aboutyou_category_id', type: 'int', nullable: true })
  aboutYouCategoryId: number;

  @Column({ name: 'aboutyou_color_id', type: 'int', nullable: true })
  aboutYouColorId: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
