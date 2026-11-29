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
import { NOT_FOUND, SESSION, SHREDDED } from './case-admin.controller.js';
import {
  historySchema,
  internalNotePageSchema,
  type CaseHistory,
  internalNoteSchema,
  type InternalNotePage,
  type InternalNoteView,
} from './case.responses.js';
import { noteSchema, notesQuerySchema, type NoteInput, type NotesQuery } from './case.schemas.js';
import { CaseHistoryService } from './case-history.service.js';
import { InternalNotesService } from './internal-notes.service.js';

/**
 * Notas internas (CASE-06) e linha do tempo (CASE-07) do caso: leituras da equipe, nunca vistas pelo denunciante; nenhuma
 * rota pública as lê.
 */
@AdminApi('reports')
export class CaseNotesController {
  constructor(
    private readonly notes: InternalNotesService,
    private readonly histories: CaseHistoryService,
  ) {}

  @Can(ReportsPolicy, 'treatAny')
  @Post(':id/notes')
  @HttpCode(201)
  @ApiCreatedResponse({
    description: 'Nota registrada (texto cifrado com a chave da denúncia); grava INTERNAL_NOTE_CREATED.',
    schema: toOpenApiSchema(internalNoteSchema),
  })
  @ApiErrors({
    400: 'corpo inválido (1 a 5.000 caracteres, não só espaços)',
    401: SESSION,
    403: 'sem reports.treat (DPO, Administrador) ou troca de senha pendente',
    404: NOT_FOUND,
  })
  @ApiResponse(SHREDDED)
  @ApiUnavailable(keysUnavailable('a nota'))
  create(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Body({ schema: noteSchema }) body: NoteInput,
  ): Promise<InternalNoteView> {
    return this.notes.create(user, id, body.body);
  }

  @Can(ReportsPolicy, 'readAny')
  @Get(':id/notes')
  @ApiOkResponse({
    description:
      'Página de notas em ordem de criação (Page<InternalNote>, cursor opaco). A leitura grava INTERNAL_NOTES_VIEWED ' +
      'antes da resposta.',
    schema: toOpenApiSchema(internalNotePageSchema),
  })
  @ApiErrors({ 400: 'id, limite ou cursor inválido', 401: SESSION, 403: 'sem reports.read', 404: NOT_FOUND })
  @ApiResponse(SHREDDED)
  list(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Query({ schema: notesQuerySchema }) query: NotesQuery,
  ): Promise<InternalNotePage> {
    return this.notes.list(user, id, query);
  }

  @Can(ReportsPolicy, 'readAny')
  @Get(':id/history')
  @ApiOkResponse({
    description:
      'Linha do tempo única do caso, em ordem cronológica, sem paginação: mudanças de status (com desfecho e ' +
      'justificativa decifrada), atribuições e retiradas, bloqueios e desbloqueios (sem o motivo). A leitura grava ' +
      'REPORT_VIEWED antes da resposta.',
    schema: toOpenApiSchema(historySchema),
  })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: 'sem reports.read', 404: NOT_FOUND })
  @ApiResponse(SHREDDED)
  history(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<CaseHistory> {
    return this.histories.history(user, id);
  }
}
