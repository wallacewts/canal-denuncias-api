import { Get, Param, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { reportListQuerySchema, type ReportListQuery } from './report-list.schema.js';
import { ReportsQueryService } from './reports-query.service.js';
import { reportDetailSchema, reportSummaryPageSchema, type ReportDetail } from './reports.responses.js';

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

  @Can(ReportsPolicy, 'readAny')
  @ApiOkResponse({
    description:
      'Denúncia com o relato decifrado (ReportDetail). Cada abertura bem-sucedida grava REPORT_VIEWED antes da ' +
      'resposta. Nunca a identidade, o hash da chave ou a chave de dados.',
    schema: toOpenApiSchema(reportDetailSchema),
  })
  @ApiErrors({
    400: 'id inválido (sem auditoria)',
    401: SESSION,
    403: 'sem a habilidade reports.read (Administrador e Auditor sem outro perfil) ou troca de senha pendente',
    404: 'denúncia inexistente ou fora do escopo (mesma resposta; registrado como ACCESS_DENIED)',
  })
  @ApiResponse({
    status: 410,
    description: 'códigos: REPORT_SHREDDED (conteúdo expurgado; só para quem alcança a denúncia)',
    schema: { $ref: '#/components/schemas/ApiError' },
  })
  @Get(':id')
  detail(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<ReportDetail> {
    return this.reports.detail(user, id);
  }
}
