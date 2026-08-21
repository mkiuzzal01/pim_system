import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export enum AboutYouMasterType {
  BRAND = 'brand',
  CATEGORY = 'category',
  COLOR = 'color',
  SIZE = 'size',
}

@Entity('aboutyou_master_mappings')
@Index(['type', 'pimValue'], { unique: true })
@Index(['type', 'aboutYouId'])
export class AboutYouMasterMapping {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({
    name: 'type',
    type: 'enum',
    enum: AboutYouMasterType,
  })
  type: AboutYouMasterType;

  @Column({ name: 'pim_value', length: 255 })
  pimValue: string; // The value as it appears in PIM (e.g., "Nike", "Schwarz", "T-Shirts")

  @Column({ name: 'aboutyou_id', type: 'int' })
  aboutYouId: number; // The AboutYou internal ID

  @Column({ name: 'aboutyou_name', length: 255, nullable: true })
  aboutYouName: string; // The official AboutYou name (for reference)

  @Column({ name: 'is_auto_mapped', default: false })
  isAutoMapped: boolean; // True if auto-mapped by name match, false if manually mapped

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
