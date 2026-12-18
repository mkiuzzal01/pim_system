import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  CreateDateColumn,
} from 'typeorm';

export enum ImportStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

@Entity('import_logs')
export class ImportLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'supplier_id', length: 50 })
  supplierId: string;

  @Column('text', { name: 'file_name', nullable: true })
  fileName: string;

  @Column({ name: 'started_at', type: 'timestamp' })
  startedAt: Date;

  @Column({ name: 'completed_at', type: 'timestamp', nullable: true })
  completedAt: Date;

  @Column('int', { name: 'total_products', default: 0 })
  totalProducts: number;

  @Column('int', { default: 0 })
  imported: number;

  @Column('int', { default: 0 })
  updated: number;

  @Column('int', { default: 0 })
  deactivated: number;

  @Column('int', { default: 0 })
  errors: number;

  @Column('jsonb', { name: 'error_details', nullable: true })
  errorDetails: any[];

  @Column({
    type: 'enum',
    enum: ImportStatus,
    default: ImportStatus.PENDING,
  })
  status: ImportStatus;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}