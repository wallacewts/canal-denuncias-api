import { Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { reportListQuerySchema, type ReportListQuery } from './report-list.schema.js';
import { ReportsQueryService } from './reports-query.service.js';
import { reportSummaryPageSchema } from './reports.responses.js';

const SESSION = 'sessão ausente, expirada ou ainda sem o segundo fator';

/**
 * Denúncias para a equipe (REP-03, REP-04, contracts/denuncias-api.md). A rota declara a habilidade (D62); o escopo
 * por registro vem do `scopeReportsFor` na consulta (caixa) e do `ReportAccessService.resolve` (detalhe).
 */
@AdminApi('reports')
export class ReportsAdminController {
  constructor(private readonly reports: ReportsQueryService) {}

  @Can(ReportsPolicy, 'list')
  @ApiOkResponse({
    description:
      'Página da caixa (Page<ReportSummary>), só metadados: vencidas primeiro, depois por prazo, sem prazo no fim ' +
      '(desempate por id). `nextCursor` é opaco. Escopo do perfil aplicado na consulta.',
    schema: toOpenApiSchema(reportSummaryPageSchema),
  })
  @ApiErrors({
    400: 'filtro, limite ou cursor inválido',
    401: SESSION,
    403: 'sem a habilidade reports.list (Administrador e Auditor) ou troca de senha pendente',
  })
  @Get()
  list(@CurrentUser() user: StaffUser, @Query({ schema: reportListQuerySchema }) query: ReportListQuery) {
    return this.reports.list(user, query);
  }
}
