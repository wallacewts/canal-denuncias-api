import { Body, Get, HttpCode, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors, ApiUnavailable, keysUnavailable } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { PublicApi } from '../../common/http/route-decorators.js';
import { Reporter, ReporterRoute, type ReporterContext } from '../public-tracking/reporter-session.guard.js';
import { ApiTrackingUnavailable } from '../public-tracking/tracking-sessions.controller.js';
import {
  publicMessageListSchema,
  publicMessageSchema,
  type PublicMessage,
  type PublicMessageList,
} from './messages.responses.js';
import { messageSchema, type MessageInput } from './messages.schemas.js';
import { ReporterMessageRoute } from './reporter-message-route.js';
import { ReporterMessagesService } from './reporter-messages.service.js';

/**
 * Conversa do denunciante com a equipe (`/api/public/v1/me/messages`, MSG-01, MSG-02): só com a credencial opaca no
 * `Authorization`, sem parâmetro de caminho; a denúncia vem da credencial. Nada de IP, user-agent ou corpo em log.
 */
@PublicApi('me')
export class ReporterMessagesController {
  constructor(private readonly messages: ReporterMessagesService) {}

  @Get('messages')
  @ReporterRoute()
  @ApiOkResponse({
    description:
      'Conversa inteira em ordem cronológica, sem paginação (teto de 2.000): autor em código (`REPORTER` ou `TEAM`, ' +
      'rótulo "Equipe de apuração" no front), só a data (America/Sao_Paulo) e id opaco. Marca as mensagens da equipe ' +
      'como lidas; grava MESSAGES_VIEWED antes da resposta.',
    schema: toOpenApiSchema(publicMessageListSchema),
  })
  @ApiTrackingUnavailable()
  list(@Reporter() reporter: ReporterContext): Promise<PublicMessageList> {
    return this.messages.list(reporter.reportId);
  }

  @Post('messages')
  @HttpCode(201)
  @ReporterMessageRoute()
  @ApiCreatedResponse({
    description:
      'Mensagem gravada (texto cifrado com a chave da denúncia), no formato da leitura: autor `REPORTER` e só a data. ' +
      'Em `AWAITING_REPORTER`, a denúncia volta para análise na mesma operação.',
    schema: toOpenApiSchema(publicMessageSchema),
  })
  @ApiErrors({
    400: 'corpo inválido (1 a 5.000 caracteres, não só espaços)',
    409: ['REPORT_CLOSED', 'MESSAGE_LIMIT_REACHED'],
  })
  // Uma resposta por status no OpenAPI: o 503 desta rota junta as duas causas.
  @ApiUnavailable(`armazenamento das credenciais indisponível, ou ${keysUnavailable('a mensagem')}`)
  send(
    @Reporter() reporter: ReporterContext,
    @Body({ schema: messageSchema }) body: MessageInput,
  ): Promise<PublicMessage> {
    return this.messages.send(reporter.reportId, body.body);
  }
}
