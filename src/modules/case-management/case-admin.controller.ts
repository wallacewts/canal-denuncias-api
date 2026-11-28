import { Body, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { AssignmentService } from './assignment.service.js';
import {
  assignableUsersSchema,
  reportCaseStateSchema,
  type AssignableUsers,
  type ReportCaseState,
} from './case.responses.js';
import { assigneeSchema, transitionSchema, type AssigneeInput, type TransitionInput } from './case.schemas.js';
import { TransitionService } from './transition.service.js';

export const SESSION = 'sessão ausente, expirada ou ainda sem o segundo fator';
export const NOT_FOUND = 'denúncia inexistente ou fora do escopo (mesma resposta; registrado como ACCESS_DENIED)';
export const STATE_DESCRIPTION =
  'Estado do caso (ReportCaseState): status, desfecho, prioridade, responsável, prazos, encerramento, data de expurgo e ' +
  'as transições que quem pede pode fazer agora. Nunca conteúdo do relato.';
export const TRIAGE_ONLY = 'sem reports.triage (só a Gestora) ou troca de senha pendente';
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
  constructor(
    private readonly transitions: TransitionService,
    private readonly assignments: AssignmentService,
  ) {}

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

  @Can(ReportsPolicy, 'triageAny')
  @Put(':id/assignee')
  @ApiOkResponse({ description: STATE_DESCRIPTION, schema: toOpenApiSchema(reportCaseStateSchema) })
  @ApiErrors({
    400: 'corpo inválido',
    401: SESSION,
    403: TRIAGE_ONLY,
    404: NOT_FOUND,
    409: ['REPORT_CLOSED', 'ASSIGNEE_NOT_ELIGIBLE', 'ASSIGNEE_BLOCKED'],
  })
  assign(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: assigneeSchema }) body: AssigneeInput,
  ): Promise<ReportCaseState> {
    return this.assignments.assign(user, id, body.userId);
  }

  @Can(ReportsPolicy, 'triageAny')
  @Delete(':id/assignee')
  @ApiOkResponse({ description: STATE_DESCRIPTION, schema: toOpenApiSchema(reportCaseStateSchema) })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: TRIAGE_ONLY, 404: NOT_FOUND, 409: ['REPORT_CLOSED'] })
  unassign(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<ReportCaseState> {
    return this.assignments.unassign(user, id);
  }

  @Can(ReportsPolicy, 'triageAny')
  @Get(':id/assignable-users')
  @ApiOkResponse({
    description:
      'Analistas que podem ser atribuídas: ativas, com o perfil de Analista e sem bloqueio por conflito nesta ' +
      'denúncia, por nome, até 500 (sem paginação).',
    schema: toOpenApiSchema(assignableUsersSchema),
  })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: TRIAGE_ONLY, 404: NOT_FOUND })
  assignable(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<AssignableUsers> {
    return this.assignments.eligible(user, id);
  }
}
