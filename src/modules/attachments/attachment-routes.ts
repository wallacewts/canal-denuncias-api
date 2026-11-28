import { applyDecorators, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import { ApiErrors } from '../../common/http/api-errors.decorator.js';
import { ReporterSessionGuard } from '../public-tracking/reporter-session.guard.js';
import { AttachmentUploadInterceptor } from './attachment-upload.interceptor.js';
import { ReporterAttachmentThrottleGuard } from './reporter-attachment-throttle.guard.js';

/** Corpo multipart documentado no OpenAPI (contracts/anexos-api.md). */
function multipartBody(messageId: { description: string; format?: string; pattern?: string }) {
  return applyDecorators(
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        additionalProperties: false,
        properties: {
          file: { type: 'string', format: 'binary', description: 'um único arquivo (PDF, PNG, JPEG ou texto)' },
          messageId: { type: 'string', ...messageId },
        },
      },
    }),
  );
}

/** Recusas comuns dos envios (pipeline único, D94 a D96). */
export const UPLOAD_ERRORS = {
  400: 'códigos: ATTACHMENT_UPLOAD_INVALID (multipart, campo extra ou messageId fora do formato), ATTACHMENT_EMPTY, ATTACHMENT_MESSAGE_INVALID',
  409: ['REPORT_CLOSED', 'ATTACHMENT_LIMIT_REACHED'],
  413: ['ATTACHMENT_TOO_LARGE'],
  415: ['ATTACHMENT_TYPE_NOT_ALLOWED'],
  422: ['ATTACHMENT_INFECTED'],
  503: 'códigos: ATTACHMENTS_BUSY (`Retry-After`), ANTIVIRUS_UNAVAILABLE; sem código: cofre, storage ou fila indisponíveis',
} as const;

/**
 * Envio do denunciante (D97): credencial, depois o limite de envio (antes de ler o corpo), depois a vaga e o multer em
 * memória, numa única declaração para a ordem ser fixa.
 */
export function ReporterAttachmentUploadRoute(): MethodDecorator {
  return applyDecorators(
    UseGuards(ReporterSessionGuard, ReporterAttachmentThrottleGuard),
    UseInterceptors(AttachmentUploadInterceptor),
    ApiBearerAuth('reporter'),
    ApiErrors({ 401: ['REPORTER_UNAUTHORIZED'], ...UPLOAD_ERRORS }),
    ApiResponse({
      status: 429,
      description:
        'códigos: TOO_MANY_ATTACHMENTS (limite por denúncia ou global; `Retry-After` em segundos, sem trilha)',
      schema: { $ref: '#/components/schemas/ApiError' },
    }),
    multipartBody({ description: 'id público de uma mensagem do próprio denunciante', pattern: '^[A-Za-z0-9_-]{22}$' }),
  );
}

/** Envio da equipe (ATT-03): a vaga e o multer em memória; o escopo vem no serviço (`resolve`). */
export function StaffAttachmentUploadRoute(): MethodDecorator {
  return applyDecorators(
    UseInterceptors(AttachmentUploadInterceptor),
    multipartBody({ description: 'UUID de uma mensagem da equipe na mesma denúncia', format: 'uuid' }),
  );
}

/** Download (D99): binário com `Content-Disposition: attachment`, `nosniff` e `no-store`. */
export function ApiAttachmentContent(): MethodDecorator {
  return applyDecorators(
    ApiResponse({
      status: 200,
      description:
        'Arquivo guardado (sem metadados), `application/octet-stream`, `Content-Disposition: attachment` com o nome em ' +
        'ASCII e UTF-8, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`. Grava ATTACHMENT_DOWNLOADED antes.',
      content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
    }),
    ApiErrors({ 500: 'integridade do arquivo divergente (ATTACHMENT_INTEGRITY_FAILED na trilha); sem código' }),
  );
}
