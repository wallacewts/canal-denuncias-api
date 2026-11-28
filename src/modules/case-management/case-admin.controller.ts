import { Body, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { reportCaseStateSchema, type ReportCaseState } from './case.responses.js';
import { transitionSchema, type TransitionInput } from './case.schemas.js';
import { TransitionService } from './transition.service.js';

export const SESSION = 'sessão ausente, expirada ou ainda sem o segundo fator';
export const NOT_FOUND = 'denúncia inexistente ou fora do escopo (mesma resposta; registrado como ACCESS_DENIED)';
export const STATE_DESCRIPTION =
  'Estado do caso (ReportCaseState): status, desfecho, prioridade, responsável, prazos, encerramento, data de expurgo e ' +
  'as transições que quem pede pode fazer agora. Nunca conteúdo do relato.';
export const SHREDDED = {
  status: 410,
  description: 'códigos: REPORT_SHREDDED (conteúdo expurgado; só para quem alcança a denúncia)',
  schema: { $ref: '#/components/schemas/ApiError' },
} as const;

/**
 * Gestão do caso pela equipe (CASE-01 a CASE-05, contracts/gestao-caso-api.md). A rota declara a habilidade (D62); o
 * escopo e o bloqueio por conflito vêm do `ReportAccessService.resolve` no serviço.
 */
@AdminApi('reports')
export class CaseAdminController {
  constructor(private readonly transitions: TransitionService) {}

  @Can(ReportsPolicy, 'treatAny')
  @Post(':id/transitions')
  @HttpCode(200)
  @ApiOkResponse({ description: STATE_DESCRIPTION, schema: toOpenApiSchema(reportCaseStateSchema) })
  @ApiErrors({
    400: ['JUSTIFICATION_REQUIRED', 'OUTCOME_REQUIRED', 'OUTCOME_NOT_ALLOWED', 'ASSIGNEE_REQUIRED'],
    401: SESSION,
    403: 'sem reports.treat (DPO, Administrador) ou transição de triagem sem reports.triage; troca de senha pendente',
    404: NOT_FOUND,
    409: ['INVALID_TRANSITION', 'REPORT_CHANGED'],
  })
  @ApiResponse(SHREDDED)
  transition(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: transitionSchema }) body: TransitionInput,
  ): Promise<ReportCaseState> {
    return this.transitions.transition(user, id, body);
  }
}
