import { Body, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { NOT_FOUND, SESSION, SHREDDED } from '../case-management/case-admin.controller.js';
import { staffMessageSchema, type StaffMessage } from './messages.responses.js';
import { messageSchema, type MessageInput } from './messages.schemas.js';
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
  send(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: messageSchema }) body: MessageInput,
  ): Promise<StaffMessage> {
    return this.messages.send(user, id, body.body);
  }
}
