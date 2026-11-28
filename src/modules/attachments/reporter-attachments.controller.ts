import { Body, Get, HttpCode, Inject, Param, Post, StreamableFile } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { toOpenApiSchema } from '../../common/http/openapi-schema.js';
import { PublicApi } from '../../common/http/route-decorators.js';
import { toReporterDate } from '../../common/time/reporter-date.js';
import { HMAC_KEYS, type HmacKeys } from '../../infra/auth/hmac-keys.js';
import { messagePublicId } from '../messages/message-public-id.js';
import { Reporter, ReporterRoute, type ReporterContext } from '../public-tracking/reporter-session.guard.js';
import { ApiTrackingUnavailable } from '../public-tracking/tracking-sessions.controller.js';
import { ATTACHMENT_EXTENSIONS, type AttachmentMimeType } from './attachment-codes.js';
import { AttachmentIngestService } from './attachment-ingest.service.js';
import { attachmentPublicId } from './attachment-public-id.js';
import { ApiAttachmentContent, ReporterAttachmentUploadRoute } from './attachment-routes.js';
import { UploadedAttachment, type AttachmentUpload } from './attachment-upload.interceptor.js';
import {
  publicAttachmentListSchema,
  publicAttachmentSchema,
  type PublicAttachment,
  type PublicAttachmentList,
} from './attachments.responses.js';
import { parseUploadFields, reporterUploadSchema } from './attachments.schemas.js';
import { AttachmentsService } from './attachments.service.js';
import { reporterFileName } from './file-name.js';

/**
 * Anexos do denunciante (`/api/public/v1/me/attachments`, ATT-02, ATT-04; D97, D98): só com a credencial opaca no
 * `Authorization`; o único parâmetro de caminho é o id público do anexo. Nada de IP, user-agent, nome ou conteúdo em log.
 */
@PublicApi('me')
export class ReporterAttachmentsController {
  constructor(
    private readonly ingest: AttachmentIngestService,
    private readonly attachments: AttachmentsService,
    @Inject(HMAC_KEYS) private readonly keys: HmacKeys,
  ) {}

  @Post('attachments')
  @HttpCode(201)
  @ReporterAttachmentUploadRoute()
  @ApiCreatedResponse({
    description:
      'Anexo aceito: tipo pelo conteúdo, sem vírus, sem metadados, cifrado com a chave da denúncia. Aparece como ' +
      '`anexo-N.ext` (o nome enviado não é guardado), com autor `REPORTER` e só a data. Não muda o status da denúncia.',
    schema: toOpenApiSchema(publicAttachmentSchema),
  })
  @ApiTrackingUnavailable()
  async upload(
    @Reporter() reporter: ReporterContext,
    @UploadedAttachment() upload: AttachmentUpload,
    @Body() fields: unknown,
  ): Promise<PublicAttachment> {
    const body = parseUploadFields(reporterUploadSchema, fields);
    const saved = await this.ingest.ingest({
      reportId: reporter.reportId,
      uploader: { type: 'REPORTER' },
      upload,
      messageRef: body.messageId,
    });
    return {
      id: attachmentPublicId(this.keys, saved.id),
      name: reporterFileName(saved.reporterSeq!, ATTACHMENT_EXTENSIONS[saved.mimeType as AttachmentMimeType]),
      mimeType: saved.mimeType as AttachmentMimeType,
      sizeBytes: saved.sizeBytes,
      author: 'REPORTER',
      messageId: saved.messageId ? messagePublicId(this.keys, saved.messageId) : null,
      sentOn: toReporterDate(saved.createdAt),
    };
  }

  @Get('attachments')
  @ReporterRoute()
  @ApiOkResponse({
    description:
      'Anexos do denunciante e os da equipe ligados a uma mensagem da equipe, em ordem de envio, sem paginação (teto ' +
      '100): id opaco, autor em código, só a data. Grava ATTACHMENTS_VIEWED antes da resposta.',
    schema: toOpenApiSchema(publicAttachmentListSchema),
  })
  @ApiTrackingUnavailable()
  list(@Reporter() reporter: ReporterContext): Promise<PublicAttachmentList> {
    return this.attachments.listForReporter(reporter.reportId);
  }

  @Get('attachments/:attachmentId/content')
  @ReporterRoute()
  @ApiAttachmentContent()
  @ApiErrors({ 404: 'anexo inexistente, de outra denúncia, interno da equipe ou id malformado (mesma resposta)' })
  @ApiTrackingUnavailable()
  content(@Reporter() reporter: ReporterContext, @Param('attachmentId') attachmentId: string): Promise<StreamableFile> {
    return this.attachments.downloadForReporter(reporter.reportId, attachmentId);
  }
}
