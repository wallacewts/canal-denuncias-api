import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { QueueModule } from '../../infra/queue/queue.module.js';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CaseManagementModule } from '../case-management/case-management.module.js';
import { IdentityVaultModule } from '../identity-vault/identity-vault.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { ReportLegalHoldEvent } from './entities/report-legal-hold-event.entity.js';
import { LegalHoldController } from './legal-hold.controller.js';
import { LegalHoldService } from './legal-hold.service.js';
import { RetentionCleanupService } from './retention-cleanup.service.js';
import { RetentionPurgeService } from './retention-purge.service.js';
import { RetentionProcessor } from './retention.processor.js';
import { RetentionScheduler } from './retention.scheduler.js';
import { UpcomingPurgesController } from './upcoming-purges.controller.js';
import { UpcomingPurgesService } from './upcoming-purges.service.js';

/**
 * Retenção (feature 016, RET-02 a RET-05, D113 a D118): expurgo por crypto-shredding, legal hold, próximos expurgos e
 * limpeza de dados auxiliares, agendados na fila `maintenance`. A data de expurgo (RET-01) é a função pura
 * `retention-policy.ts`, usada pela transição de status sem importar este módulo. Ninguém importa este módulo.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ReportLegalHoldEvent]),
    AccessControlModule,
    AttachmentsModule,
    AuditModule,
    CaseManagementModule,
    IdentityVaultModule,
    QueueModule,
    ReportsModule,
  ],
  controllers: [LegalHoldController, UpcomingPurgesController],
  providers: [
    LegalHoldService,
    RetentionCleanupService,
    RetentionProcessor,
    RetentionPurgeService,
    RetentionScheduler,
    UpcomingPurgesService,
  ],
  exports: [RetentionPurgeService, RetentionCleanupService],
})
export class RetentionModule {}
