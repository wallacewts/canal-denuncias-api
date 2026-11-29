import { Body, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors, ApiUnavailable, keysUnavailable } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { NOT_FOUND, SESSION, SHREDDED } from '../case-management/case-admin.controller.js';
import {
  staffMessagePageSchema,
  staffMessageSchema,
  type StaffMessage,
  type StaffMessagePage,
} from './messages.responses.js';
import {
  messageSchema,
  staffMessagesQuerySchema,
  type MessageInput,
  type StaffMessagesQuery,
} from './messages.schemas.js';
import { StaffMessagesService } from './staff-messages.service.js';

/**
 * Conversa com o denunciante pelo detalhe da denúncia (MSG-03, MSG-04). O denunciante vê a equipe só como "Equipe de
 * apuração" (código `TEAM`); aqui aparece quem escreveu, com o instante exato.
 */
@AdminApi('reports')
export class StaffMessagesController {
  constructor(private readonly messages: StaffMessagesService) {}

  @Can(ReportsPolicy, 'treatAny')
  @Post(':id/messages')
  @HttpCode(201)
  @ApiCreatedResponse({
    description:
      'Mensagem ao denunciante (texto cifrado com a chave da denúncia); ele a vê como "Equipe de apuração", só com a ' +
      'data. Grava MESSAGE_SENT. Passa a atender a exigência para aguardar o denunciante (D89).',
    schema: toOpenApiSchema(staffMessageSchema),
  })
  @ApiErrors({
    400: 'corpo inválido (1 a 5.000 caracteres, não só espaços)',
    401: SESSION,
    403: 'sem reports.treat (DPO, Administrador) ou troca de senha pendente',
    404: NOT_FOUND,
    409: ['REPORT_CLOSED'],
  })
  @ApiResponse(SHREDDED)
  @ApiUnavailable(keysUnavailable('a mensagem'))
  send(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: messageSchema }) body: MessageInput,
  ): Promise<StaffMessage> {
    return this.messages.send(user, id, body.body);
  }

  @Can(ReportsPolicy, 'readAny')
  @Get(':id/messages')
  @ApiOkResponse({
    description:
      'Página da conversa em ordem de criação (Page<StaffMessage>, cursor opaco), com quem escreveu na equipe e o ' +
      'instante exato; `read` diz se o outro lado leu (nunca quando). Quem pode tratar a denúncia marca como lidas as ' +
      'mensagens do denunciante da página; o DPO não. Grava MESSAGES_VIEWED antes da resposta.',
    schema: toOpenApiSchema(staffMessagePageSchema),
  })
  @ApiErrors({ 400: 'id, limite ou cursor inválido', 401: SESSION, 403: 'sem reports.read', 404: NOT_FOUND })
  @ApiResponse(SHREDDED)
  list(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Query({ schema: staffMessagesQuerySchema }) query: StaffMessagesQuery,
  ): Promise<StaffMessagePage> {
    return this.messages.list(user, id, query);
  }
}
