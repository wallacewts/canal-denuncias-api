import { Body, Delete, Get, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiErrors, ApiUnavailable, keysUnavailable } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { AccessBlocksService } from './access-blocks.service.js';
import { AssignmentService } from './assignment.service.js';
import { PriorityService } from './priority.service.js';
import {
  accessBlockListSchema,
  assignableUsersSchema,
  blockableUsersSchema,
  type AccessBlockList,
  type BlockableUsers,
  reportCaseStateSchema,
  type AssignableUsers,
  type ReportCaseState,
} from './case.responses.js';
import {
  accessBlockSchema,
  assigneeSchema,
  prioritySchema,
  selfBlockSchema,
  transitionSchema,
  type AccessBlockInput,
  type AssigneeInput,
  type PriorityInput,
  type SelfBlockInput,
  type TransitionInput,
} from './case.schemas.js';
import { TransitionService } from './transition.service.js';

export const SESSION = 'sessão ausente, expirada ou ainda sem o segundo fator';
export const NOT_FOUND = 'denúncia inexistente ou fora do escopo (mesma resposta; registrado como ACCESS_DENIED)';
export const STATE_DESCRIPTION =
  'Estado do caso (ReportCaseState): status, desfecho, prioridade, responsável, prazos, encerramento, data de expurgo e ' +
  'as transições que quem pede pode fazer agora. Nunca conteúdo do relato.';
export const TRIAGE_ONLY = 'sem reports.triage (só a Gestora) ou troca de senha pendente';
/** Cofre de chaves fora do ar ao cifrar ou decifrar (genérico, sem código): o mapa de `ApiErrors` não tem 503. */
export const KEYS_UNAVAILABLE = {
  status: 503,
  description: 'cofre de chaves indisponível ao cifrar a justificativa (genérico, sem código); nada é gravado',
  schema: { $ref: '#/components/schemas/ApiError' },
} as const;
export const SHREDDED = {
  status: 410,
  description: 'códigos: REPORT_SHREDDED (conteúdo expurgado; só para quem alcança a denúncia)',
  schema: { $ref: '#/components/schemas/ApiError' },
} as const;

/**
 * Gestão do caso pela equipe (CASE-01 a CASE-05 e CASE-09, contracts/gestao-caso-api.md). A rota declara a habilidade (D62); o
 * escopo e o bloqueio por conflito vêm do `ReportAccessService.resolve` no serviço.
 */
@AdminApi('reports')
export class CaseAdminController {
  constructor(
    private readonly transitions: TransitionService,
    private readonly assignments: AssignmentService,
    private readonly blocks: AccessBlocksService,
    private readonly priorities: PriorityService,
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
  @ApiResponse(KEYS_UNAVAILABLE)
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

  @Can(ReportsPolicy, 'triageAny')
  @Get(':id/blockable-users')
  @ApiOkResponse({
    description:
      'Pessoas que podem ser bloqueadas por conflito nesta denúncia: ativas, com perfil que lê denúncias (Analista, ' +
      'Gestora, DPO) e sem bloqueio ativo, por nome, até 500 (sem paginação). `roles` traz só os perfis que leem ' +
      'denúncias. A leitura grava REPORT_ACCESS_BLOCKS_VIEWED (contagem dos bloqueios ativos) antes da resposta.',
    schema: toOpenApiSchema(blockableUsersSchema),
  })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: TRIAGE_ONLY, 404: NOT_FOUND })
  @ApiResponse(SHREDDED)
  blockable(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<BlockableUsers> {
    return this.blocks.blockable(user, id);
  }

  @Can(ReportsPolicy, 'triageAny')
  @Get(':id/access-blocks')
  @ApiOkResponse({
    description:
      'Bloqueios ativos por conflito de interesse, com o motivo decifrado (nulo na autodeclaração sem motivo). A leitura ' +
      'grava REPORT_ACCESS_BLOCKS_VIEWED antes da resposta.',
    schema: toOpenApiSchema(accessBlockListSchema),
  })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: TRIAGE_ONLY, 404: NOT_FOUND })
  @ApiResponse(SHREDDED)
  listBlocks(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<AccessBlockList> {
    return this.blocks.list(user, id);
  }

  @Can(ReportsPolicy, 'triageAny')
  @Post(':id/access-blocks')
  @ApiCreatedResponse({
    description:
      `${STATE_DESCRIPTION} Se a pessoa bloqueada era a responsável, a atribuição já vem desfeita. Quando a pessoa ` +
      'bloqueia a si mesma, a resposta é 204 sem corpo (ela perde o acesso). Só pessoa ativa com perfil que lê ' +
      'denúncias (Analista, Gestora, DPO), como na lista blockable-users; senão 409 BLOCK_TARGET_INVALID.',
    schema: toOpenApiSchema(reportCaseStateSchema),
  })
  @ApiNoContentResponse({ description: 'a própria Gestora foi bloqueada: perde o acesso na hora' })
  @ApiErrors({
    400: 'corpo inválido',
    401: SESSION,
    403: TRIAGE_ONLY,
    404: NOT_FOUND,
    409: ['BLOCK_TARGET_INVALID', 'ALREADY_BLOCKED'],
  })
  @ApiResponse(SHREDDED)
  @ApiUnavailable(keysUnavailable('o motivo'))
  async block(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: accessBlockSchema }) body: AccessBlockInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReportCaseState | undefined> {
    const state = await this.blocks.block(user, id, body.userId, body.reason);
    if (state) {
      res.status(201);
      return state;
    }
    res.status(204);
    return undefined;
  }

  @Can(ReportsPolicy, 'readAny')
  @Post(':id/access-blocks/me')
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'Conflito declarado pela própria pessoa: a próxima requisição dela à denúncia recebe 404.',
  })
  @ApiErrors({
    400: 'corpo inválido',
    401: SESSION,
    403: 'sem reports.read ou troca de senha pendente',
    404: NOT_FOUND,
  })
  @ApiResponse(SHREDDED)
  @ApiUnavailable(keysUnavailable('o motivo, quando informado'))
  async blockSelf(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: selfBlockSchema }) body: SelfBlockInput,
  ): Promise<void> {
    await this.blocks.blockSelf(user, id, body.reason);
  }

  @Can(ReportsPolicy, 'triageAny')
  @Delete(':id/access-blocks/:userId')
  @ApiOkResponse({ description: STATE_DESCRIPTION, schema: toOpenApiSchema(reportCaseStateSchema) })
  @ApiErrors({
    400: 'id inválido',
    401: SESSION,
    403: TRIAGE_ONLY,
    404: `${NOT_FOUND}; também quando quem pede está bloqueado nesta denúncia`,
    409: ['NOT_BLOCKED'],
  })
  unblock(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Param('userId', { schema: uuid() }) userId: string,
  ): Promise<ReportCaseState> {
    return this.blocks.unblock(user, id, userId);
  }

  @Can(ReportsPolicy, 'triageAny')
  @Put(':id/priority')
  @ApiOkResponse({ description: STATE_DESCRIPTION, schema: toOpenApiSchema(reportCaseStateSchema) })
  @ApiErrors({ 400: 'corpo inválido', 401: SESSION, 403: TRIAGE_ONLY, 404: NOT_FOUND, 409: ['REPORT_CLOSED'] })
  priority(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: prioritySchema }) body: PriorityInput,
  ): Promise<ReportCaseState> {
    return this.priorities.set(user, id, body.priority);
  }
}
