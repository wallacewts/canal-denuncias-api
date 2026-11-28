import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CryptoModule } from '../crypto/crypto.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { AccessBlocksService } from './access-blocks.service.js';
import { AssignmentService } from './assignment.service.js';
import { CaseAdminController } from './case-admin.controller.js';
import { CaseHistoryService } from './case-history.service.js';
import { CaseNotesController } from './case-notes.controller.js';
import { CASE_STATE_READER, DbCaseStateReader } from './case-state.reader.js';
import { CaseStateService } from './case-state.service.js';
import { CaseTransitions } from './case-transitions.js';
import { InternalNote } from './entities/internal-note.entity.js';
import { ReportAccessBlock } from './entities/report-access-block.entity.js';
import { ReportAssignment } from './entities/report-assignment.entity.js';
import { ReportStatusHistory } from './entities/report-status-history.entity.js';
import { CaseTextCipher } from './case-text-cipher.js';
import { InternalNotesService } from './internal-notes.service.js';
import { PriorityService } from './priority.service.js';
import { TransitionService } from './transition.service.js';

/**
 * Gestão do caso (feature 011): máquina de estados, atribuição, prioridade, conflito de interesse, notas internas e
 * linha do tempo. Exporta `CaseTransitions` para a MSG-01 (volta de `AWAITING_REPORTER` com ator denunciante) e
 * `CaseTextCipher` para as mensagens (feature 012).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ReportStatusHistory, ReportAssignment, ReportAccessBlock, InternalNote]),
    AccessControlModule,
    AuditModule,
    CatalogModule,
    CryptoModule,
    ReportsModule,
  ],
  controllers: [CaseAdminController, CaseNotesController],
  providers: [
    { provide: CASE_STATE_READER, useClass: DbCaseStateReader },
    CaseStateService,
    CaseTextCipher,
    CaseTransitions,
    TransitionService,
    AssignmentService,
    AccessBlocksService,
    PriorityService,
    InternalNotesService,
    CaseHistoryService,
  ],
  exports: [TypeOrmModule, CaseTransitions, CaseTextCipher],
})
export class CaseManagementModule {}
