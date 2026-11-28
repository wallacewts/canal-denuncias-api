import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessControlModule } from '../access-control/access-control.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CaseManagementModule } from '../case-management/case-management.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { IdentityRevealRequest } from './entities/identity-reveal-request.entity.js';
import { ReporterIdentity } from './entities/reporter-identity.entity.js';
import { IdentityRevealService } from './identity-reveal.service.js';
import { IdentityVaultService } from './identity-vault.service.js';
import { RevealDecisionsController } from './reveal-decisions.controller.js';
import { RevealDecisionsService } from './reveal-decisions.service.js';
import { RevealRequestLoader } from './reveal-request-loader.js';
import { RevealRequestsController } from './reveal-requests.controller.js';
import { RevealRequestsService } from './reveal-requests.service.js';
import { IdentityWorkerClientModule } from './worker-client/identity-worker-client.module.js';

/**
 * Identidade lacrada do denunciante e fluxo de revelação com aprovação de outra pessoa (feature 014, D101 a D107). A
 * API nunca decifra a identidade: o identity-worker abre, pelo `IdentityWorkerClient`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ReporterIdentity, IdentityRevealRequest]),
    AuditModule,
    AccessControlModule,
    CaseManagementModule,
    CatalogModule,
    ReportsModule,
    IdentityWorkerClientModule,
  ],
  controllers: [RevealRequestsController, RevealDecisionsController],
  providers: [
    RevealRequestLoader,
    RevealRequestsService,
    RevealDecisionsService,
    IdentityRevealService,
    IdentityVaultService,
  ],
  exports: [TypeOrmModule, IdentityVaultService],
})
export class IdentityVaultModule {}
