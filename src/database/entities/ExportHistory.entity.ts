import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn } from 'typeorm';

export enum ExportStatus {
  STARTED = 'started',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
  FAILED = 'failed'
}

@Entity('export_history')
export class ExportHistory {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({
    type: 'varchar',
    length: 50,
    comment: 'Type of export (galaxus, temu, amorubi, etc.)'
  })
  type: string;

  @Column({
    type: 'enum',
    enum: ExportStatus,
    default: ExportStatus.STARTED
  })
  status: ExportStatus;

  @Column({
    type: 'boolean',
    default: false
  })
  success: boolean;

  @CreateDateColumn({
    name: 'started_at',
    comment: 'When the export started'
  })
  startedAt: Date;

  @Column({
    type: 'timestamp',
    nullable: true,
    name: 'completed_at',
    comment: 'When the export completed'
  })
  completedAt: Date;

  @Column({
    type: 'integer',
    default: 0,
    name: 'total_products',
    comment: 'Total number of products to export'
  })
  totalProducts: number;

  @Column({
    type: 'integer',
    default: 0,
    name: 'processed_products',
    comment: 'Number of products processed'
  })
  processedProducts: number;

  @Column({
    type: 'integer',
    default: 0,
    name: 'successful_products',
    comment: 'Number of products successfully exported'
  })
  successfulProducts: number;

  @Column({
    type: 'integer',
    default: 0,
    name: 'failed_products',
    comment: 'Number of products that failed to export'
  })
  failedProducts: number;

  @Column({
    type: 'text',
    nullable: true,
    comment: 'Error message if export failed'
  })
  error: string;

  @Column({
    type: 'jsonb',
    nullable: true,
    name: 'error_details',
    comment: 'Detailed error information in JSON format'
  })
  errorDetails: any;

  @Column({
    type: 'jsonb',
    nullable: true,
    comment: 'Additional metadata and statistics'
  })
  metadata: any;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'file_path',
    comment: 'Path to the generated export file'
  })
  filePath: string;

  @Column({
    type: 'integer',
    nullable: true,
    name: 'file_size',
    comment: 'Size of the generated file in bytes'
  })
  fileSize: number;

  @Column({
    type: 'boolean',
    default: false,
    name: 'is_test',
    comment: 'Whether this was a test/dry run export'
  })
  isTest: boolean;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'triggered_by',
    comment: 'User or system that triggered the export'
  })
  triggeredBy: string;

  @Column({
    type: 'integer',
    nullable: true,
    name: 'duration_ms',
    comment: 'Duration of the export in milliseconds'
  })
  durationMs: number;
}