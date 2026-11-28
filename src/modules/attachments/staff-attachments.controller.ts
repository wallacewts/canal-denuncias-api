import { Body, Get, HttpCode, Param, Post, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiOkResponse, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { AdminApi } from '../../common/http/route-decorators.js';
import { uuid } from '../../common/validation/schemas.js';
import type { StaffUser } from '../../infra/auth/staff-user.js';
import { ReportsPolicy } from '../access-control/policies/reports.policy.js';
import { NOT_FOUND, SESSION, SHREDDED } from '../case-management/case-admin.controller.js';
import { ApiAttachmentContent, StaffAttachmentUploadRoute, UPLOAD_ERRORS } from './attachment-routes.js';
import { UploadedAttachment, type AttachmentUpload } from './attachment-upload.interceptor.js';
import {
  staffAttachmentListSchema,
  staffAttachmentSchema,
  type StaffAttachment,
  type StaffAttachmentList,
} from './attachments.responses.js';
import { staffUploadSchema, type StaffUploadInput } from './attachments.schemas.js';
import { StaffAttachmentsService } from './staff-attachments.service.js';

/**
 * Anexos pelo detalhe da denúncia (ATT-03, ATT-04). O download fica aninhado na denúncia (D99): o escopo (`resolve`)
 * vem antes de qualquer consulta ao anexo. Para a equipe aparece quem enviou e o instante exato.
 */
@AdminApi('reports')
export class StaffAttachmentsController {
  constructor(private readonly attachments: StaffAttachmentsService) {}

  @Can(ReportsPolicy, 'readAny')
  @Get(':id/attachments')
  @ApiOkResponse({
    description:
      'Todos os anexos da denúncia em ordem de envio, sem paginação (teto 100): nome (`anexo-N.ext` dos do denunciante, ' +
      'nome original dos da equipe), tipo, tamanho, quem enviou, mensagem ligada, varredura e instante exato. Grava ' +
      'ATTACHMENTS_VIEWED antes da resposta.',
    schema: toOpenApiSchema(staffAttachmentListSchema),
  })
  @ApiErrors({ 400: 'id inválido', 401: SESSION, 403: 'sem reports.read', 404: NOT_FOUND })
  @ApiResponse(SHREDDED)
  list(@CurrentUser() user: StaffUser, @Param('id', { schema: uuid() }) id: string): Promise<StaffAttachmentList> {
    return this.attachments.list(user, id);
  }

  @Can(ReportsPolicy, 'readAny')
  @Get(':id/attachments/:attachmentId/content')
  @ApiAttachmentContent()
  @ApiErrors({
    400: 'id da denúncia ou do anexo inválido',
    401: SESSION,
    403: 'sem reports.read',
    404:
      'denúncia inexistente ou fora do escopo (registrado como ACCESS_DENIED); anexo inexistente ou de outra denúncia ' +
      '(sem ACCESS_DENIED)',
  })
  @ApiResponse(SHREDDED)
  content(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @Param('attachmentId', { schema: uuid() }) attachmentId: string,
  ): Promise<StreamableFile> {
    return this.attachments.content(user, id, attachmentId);
  }

  @Can(ReportsPolicy, 'treatAny')
  @Post(':id/attachments')
  @HttpCode(201)
  @StaffAttachmentUploadRoute()
  @ApiCreatedResponse({
    description:
      'Anexo da equipe (mesmo pipeline do denunciante): nome higienizado e cifrado. Sem `messageId`, é interno; com o id ' +
      'de uma mensagem da equipe, o denunciante passa a vê-lo. Grava ATTACHMENT_UPLOADED.',
    schema: toOpenApiSchema(staffAttachmentSchema),
  })
  @ApiErrors({
    ...UPLOAD_ERRORS,
    401: SESSION,
    403: 'sem reports.treat (DPO, Administrador) ou troca de senha pendente',
    404: NOT_FOUND,
  })
  @ApiResponse(SHREDDED)
  upload(
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid() }) id: string,
    @UploadedAttachment() upload: AttachmentUpload,
    @Body({ schema: staffUploadSchema }) body: StaffUploadInput,
  ): Promise<StaffAttachment> {
    return this.attachments.upload(user, id, upload, body.messageId);
  }
}
