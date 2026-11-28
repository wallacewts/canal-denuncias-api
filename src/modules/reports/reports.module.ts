import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { IdentityWorkerClientModule } from '../identity-vault/worker-client/identity-worker-client.module.js';
import { Report } from './entities/report.entity.js';
import { ReportCredentials } from './protocol.js';
import { ReportSubmissionService } from './report-submission.service.js';
import { ReportsAdminController } from './reports-admin.controller.js';
import { ReportsPublicController } from './reports-public.controller.js';
import { ReportsQueryService } from './reports-query.service.js';
import { REPORTS_CLOCK, systemReportsClock } from './reports-clock.js';

/** Criação e consulta das denúncias (domínio central, feature 009). */
@Module({
  imports: [
    TypeOrmModule.forFeature([Report]),
    CryptoModule,
    AuditModule,
    AccessControlModule,
    CatalogModule,
    IdentityWorkerClientModule,
  ],
  controllers: [ReportsPublicController, ReportsAdminController],
  providers: [
    ReportSubmissionService,
    ReportsQueryService,
    ReportCredentials,
    { provide: REPORTS_CLOCK, useValue: systemReportsClock },
  ],
  // REPORTS_CLOCK também serve ao acompanhamento (feature 010: validade da credencial).
  exports: [TypeOrmModule, REPORTS_CLOCK],
})
export class ReportsModule {}
