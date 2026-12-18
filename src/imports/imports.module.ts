import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BullModule } from '@nestjs/bull';
import { HttpModule } from '@nestjs/axios';
import { ImportsService } from './imports.service';
import { ImportsController } from './imports.controller';
import { SetupController } from './setup.controller';
import { ImportProcessor } from './import.processor';
import { ImportsGateway } from './imports.gateway';
import { DreamloveParser } from './parsers/dreamlove.parser';
import { MatterhornParser } from './parsers/matterhorn.parser';
import { PassionParser } from './parsers/passion.parser';
import { AuditService } from './audit.service';
import {
  Product,
  Category,
  Supplier,
  ImportLog,
  ProductAuditLog,
} from '../database/entities';
import { ExportsModule } from '../exports/exports.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    AuthModule,
    TypeOrmModule.forFeature([
      Product,
      Category,
      Supplier,
      ImportLog,
      ProductAuditLog,
    ]),
    BullModule.registerQueue({
      name: 'import',
      defaultJobOptions: {
        timeout: 3600000,
        removeOnComplete: 20,
        removeOnFail: 50,
      },
    }),
    HttpModule,
    forwardRef(() => ExportsModule),
  ],
  controllers: [ImportsController, SetupController],
  providers: [
    ImportsService,
    ImportProcessor,
    ImportsGateway,
    DreamloveParser,
    MatterhornParser,
    PassionParser,
    AuditService,
  ],
  exports: [ImportsService, AuditService, ImportsGateway],
})
export class ImportsModule {}