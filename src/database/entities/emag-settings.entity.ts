import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('emag_settings')
export class EmagSettings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'decimal', precision: 10, scale: 4, default: 4.97 })
  exchangeRate: number; // EUR to RON exchange rate

  @Column({ type: 'decimal', precision: 5, scale: 2, default: 1.30 })
  margin: number; // Margin multiplier (1.30 = 30% margin)

  @Column({ type: 'decimal', precision: 10, scale: 2, default: 50.00 })
  minPrice: number; // Minimum price in RON

  @Column({ default: true })
  isActive: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
