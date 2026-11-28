import { Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { IdentityRevealPolicy } from '../access-control/policies/identity-reveal.policy.js';
import { SESSION, SHREDDED } from '../case-management/case-admin.controller.js';
import { decisionQueueQuerySchema, type DecisionQueueQuery } from './identity-vault.schemas.js';
import {
  decisionQueuePageSchema,
  revealedIdentitySchema,
  revealRequestSummarySchema,
  type DecisionQueuePage,
  type RevealedIdentity,
  type RevealRequestSummary,
} from './identity-vault.responses.js';
import { IdentityRevealService } from './identity-reveal.service.js';
import { RevealDecisionsService } from './reveal-decisions.service.js';
import { RevealRequestsService } from './reveal-requests.service.js';

const DECIDE_FORBIDDEN =
  'sem identity.approve (só o DPO), troca de senha pendente ou pedido feito pela própria pessoa (quatro olhos)';
const REQUEST_NOT_FOUND =
  'pedido inexistente, ou denúncia fora do escopo de quem decide (bloqueio por conflito); registrado como ACCESS_DENIED';

/**
 * Fila do DPO (IDV-03), decisão (IDV-04) e abertura da identidade (IDV-05), por id do pedido (D103). A decisão é só do
 * DPO e nunca do próprio pedido; a abertura é só de quem pediu, dentro da janela, decifrada pelo identity-worker.
 */
@AdminApi('identity-reveal-requests')
export class RevealDecisionsController {
  constructor(
    private readonly requests: RevealRequestsService,
    private readonly decisions: RevealDecisionsService,
    private readonly reveals: IdentityRevealService,
  ) {}

  @Can(IdentityRevealPolicy, 'decideAny')
  @Get()
  @ApiOkResponse({
    description:
      'Pedidos em ordem de criação (cursor opaco), com filtro opcional pelo status efetivo: protocolo e categoria da ' +
      'denúncia, quem pediu, quando, a justificativa decifrada (null se a denúncia foi expurgada), a decisão e se quem ' +
      'consulta pode decidir. Nunca o relato. Pedidos de denúncias com bloqueio por conflito de quem consulta não ' +
      'aparecem. A leitura grava IDENTITY_REVEAL_REQUESTS_VIEWED antes da resposta.',
    schema: toOpenApiSchema(decisionQueuePageSchema),
  })
  @ApiErrors({ 400: 'status, limite ou cursor inválido', 401: SESSION, 403: 'sem identity.approve (só o DPO)' })
  list(
    @CurrentUser() user: StaffUser,
    @Query({ schema: decisionQueueQuerySchema }) query: DecisionQueueQuery,
  ): Promise<DecisionQueuePage> {
    return this.requests.listForDecision(user, query);
  }

  @Can(IdentityRevealPolicy, 'decideAny')
  @Post(':id/approval')
  @HttpCode(200)
  @ApiOkResponse({
    description:
      'Pedido aprovado: expiresAt = instante da aprovação + identityReveal.windowMinutes, gravado e nunca recalculado. ' +
      'Grava IDENTITY_REVEAL_APPROVED e avisa quem pediu.',
    schema: toOpenApiSchema(revealRequestSummarySchema),
  })
  @ApiErrors({
    400: 'id inválido',
    401: SESSION,
    403: DECIDE_FORBIDDEN,
    404: REQUEST_NOT_FOUND,
    409: ['REVEAL_ALREADY_DECIDED'],
  })
  @ApiResponse(SHREDDED)
  approve(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<RevealRequestSummary> {
    return this.decisions.approve(user, id);
  }

  @Can(IdentityRevealPolicy, 'decideAny')
  @Post(':id/rejection')
  @HttpCode(200)
  @ApiOkResponse({
    description:
      'Pedido rejeitado; um novo pedido pode ser feito depois. Grava IDENTITY_REVEAL_REJECTED e avisa quem pediu.',
    schema: toOpenApiSchema(revealRequestSummarySchema),
  })
  @ApiErrors({
    400: 'id inválido',
    401: SESSION,
    403: DECIDE_FORBIDDEN,
    404: REQUEST_NOT_FOUND,
    409: ['REVEAL_ALREADY_DECIDED'],
  })
  @ApiResponse(SHREDDED)
  reject(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<RevealRequestSummary> {
    return this.decisions.reject(user, id);
  }

  @Can(IdentityRevealPolicy, 'requestAny')
  @Get(':id/identity')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description:
      'Identidade revelada (só os campos informados) e o fim da janela, com Cache-Control: no-store. Só quem pediu, ' +
      'com o pedido aprovado, dentro da janela e com o escopo vigente na denúncia. Cada chamada grava ' +
      'IDENTITY_REVEALED (e o serviço isolado grava IDENTITY_DECRYPTED).',
    schema: toOpenApiSchema(revealedIdentitySchema),
  })
  @ApiErrors({
    400: 'id inválido',
    401: SESSION,
    403: ['REVEAL_NOT_APPROVED', 'REVEAL_EXPIRED'],
    404: 'pedido inexistente ou de outra pessoa (inclusive o DPO que aprovou), ou denúncia fora do escopo vigente; registrado como ACCESS_DENIED',
    503: ['IDENTITY_SERVICE_UNAVAILABLE'],
  })
  @ApiResponse(SHREDDED)
  identity(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<RevealedIdentity> {
    return this.reveals.reveal(user, id);
  }
}
