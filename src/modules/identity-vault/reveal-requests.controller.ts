import { Body, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { IdentityRevealPolicy } from '../access-control/policies/identity-reveal.policy.js';
import { NOT_FOUND, SESSION, SHREDDED } from '../case-management/case-admin.controller.js';
import { revealRequestBodySchema, type RevealRequestBody } from './identity-vault.schemas.js';
import {
  reportRevealRequestsSchema,
  revealRequestSummarySchema,
  type ReportRevealRequests,
  type RevealRequestSummary,
} from './identity-vault.responses.js';
import { RevealRequestsService } from './reveal-requests.service.js';

const REQUEST_FORBIDDEN = 'sem identity.request (DPO, Auditora, Administradora) ou troca de senha pendente';

/**
 * Pedido de revelação (IDV-02) e pedidos da denúncia para quem pede (D103), aninhados na denúncia: o `resolve` da
 * denúncia vem antes de tudo (404 fora do escopo, 410 expurgada).
 */
@AdminApi('reports')
export class RevealRequestsController {
  constructor(private readonly requests: RevealRequestsService) {}

  @Can(IdentityRevealPolicy, 'requestAny')
  @Post(':id/identity-reveal-requests')
  @HttpCode(201)
  @ApiCreatedResponse({
    description:
      'Pedido criado como PENDING. A justificativa é cifrada com a chave da denúncia e nunca volta nesta resposta; grava ' +
      'IDENTITY_REVEAL_REQUESTED e avisa os DPOs por e-mail (sem dados da denúncia).',
    schema: toOpenApiSchema(revealRequestSummarySchema),
  })
  @ApiErrors({
    400: 'id ou corpo inválido (justificativa de 50 a 2.000 caracteres, não só espaços)',
    401: SESSION,
    403: REQUEST_FORBIDDEN,
    404: NOT_FOUND,
    409: ['REPORT_WITHOUT_IDENTITY', 'REVEAL_REQUEST_PENDING'],
  })
  @ApiResponse(SHREDDED)
  create(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: revealRequestBodySchema }) body: RevealRequestBody,
  ): Promise<RevealRequestSummary> {
    return this.requests.create(user, id, body.justification);
  }

  @Can(IdentityRevealPolicy, 'requestAny')
  @Get(':id/identity-reveal-requests')
  @ApiOkResponse({
    description:
      'Pedidos da denúncia, mais recentes primeiro (até 100, sem paginação): status efetivo (aprovado com a janela ' +
      'vencida aparece como EXPIRED), datas, fim da janela e se o pedido é de quem consulta. Sem justificativa nem nomes.',
    schema: toOpenApiSchema(reportRevealRequestsSchema),
  })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: REQUEST_FORBIDDEN, 404: NOT_FOUND })
  @ApiResponse(SHREDDED)
  list(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<ReportRevealRequests> {
    return this.requests.listForReport(user, id);
  }
}
