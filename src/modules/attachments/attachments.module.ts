import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AntivirusModule } from '../../infra/antivirus/antivirus.module.js';
import { QueueModule } from '../../infra/queue/queue.module.js';
import { StorageModule } from '../../infra/storage/storage.module.js';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { PublicTrackingModule } from '../public-tracking/public-tracking.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { AttachmentIngestService } from './attachment-ingest.service.js';
import { AttachmentOrphanProcessor } from './attachment-orphan.processor.js';
import { AttachmentUploadInterceptor, IngestSlots } from './attachment-upload.interceptor.js';
import { AttachmentsService } from './attachments.service.js';
import { Attachment } from './entities/attachment.entity.js';
import {
  REPORTER_ATTACHMENT_RATE_LIMITS,
  reporterAttachmentRateLimitsFromEnv,
} from './reporter-attachment-rate-limits.js';
import { ReporterAttachmentThrottleGuard } from './reporter-attachment-throttle.guard.js';
import { ReporterAttachmentsController } from './reporter-attachments.controller.js';
import { StaffAttachmentsController } from './staff-attachments.controller.js';
import { StaffAttachmentsService } from './staff-attachments.service.js';

/**
 * Anexos de evidência (feature 013, ATT-01 a ATT-05, D94 a D100): recebimento em memória, tipo pelo conteúdo, antivírus,
 * remoção de metadados, cifragem em fluxo com a DEK da denúncia e storage S3 com chave aleatória; listas e download
 * com integridade conferida; remoção para o expurgo (`AttachmentsService.deleteAllForReport`, exportado para o RET-02).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Attachment]),
    AccessControlModule,
    AntivirusModule,
    AuditModule,
    CatalogModule,
    CryptoModule,
    PublicTrackingModule,
    QueueModule,
    ReportsModule,
    StorageModule,
  ],
  controllers: [ReporterAttachmentsController, StaffAttachmentsController],
  providers: [
    AttachmentIngestService,
    AttachmentOrphanProcessor,
    AttachmentUploadInterceptor,
    AttachmentsService,
    IngestSlots,
    ReporterAttachmentThrottleGuard,
    StaffAttachmentsService,
    {
      provide: REPORTER_ATTACHMENT_RATE_LIMITS,
      inject: [ConfigService],
      useFactory: reporterAttachmentRateLimitsFromEnv,
    },
  ],
  exports: [TypeOrmModule, AttachmentsService],
})
export class AttachmentsModule {}
