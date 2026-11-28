import { HttpStatus } from '@nestjs/common';
import { DomainError } from '../../common/http/domain-error.js';
import type { AttachmentRejectionReason } from './attachment-codes.js';

/** Anexos da equipe por denúncia (feature 013, D97): fixo. */
export const STAFF_ATTACHMENT_CAP = 50;

/** Teto das listas sem paginação (D98): soma dos tetos (20 do parâmetro + 50 da equipe), com folga. */
export const LIST_CAP = 100;

/** Limite de pixels das imagens (D95, SC-006): bomba de descompressão é recusada antes de decodificar. */
export const MAX_IMAGE_PIXELS = 24_000_000;

/** Decodificações de imagem simultâneas por instância (SC-006): as demais esperam a vez. */
export const MAX_CONCURRENT_IMAGE_DECODES = 1;

/**
 * Recusa de conteúdo dentro do pipeline (tipo, vírus, vazio, quantidade, status, mensagem). Sem mensagem própria: o
 * serviço converte no erro HTTP do contrato e grava `ATTACHMENT_REJECTED` com o motivo.
 */
export class AttachmentRejection extends Error {
  constructor(readonly reason: AttachmentRejectionReason) {
    super('Anexo recusado.');
    this.name = 'AttachmentRejection';
  }
}

/** Erro HTTP de cada motivo de recusa (contracts/anexos-api.md). Mensagens fixas, sem valor recebido. */
export function rejectionError(reason: AttachmentRejectionReason, details?: { max: number }): DomainError {
  switch (reason) {
    case 'TOO_LARGE':
      return new DomainError(
        HttpStatus.PAYLOAD_TOO_LARGE,
        'ATTACHMENT_TOO_LARGE',
        'O arquivo passa do tamanho máximo.',
        details ? { maxBytes: details.max } : undefined,
      );
    case 'TYPE_NOT_ALLOWED':
      return new DomainError(
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
        'ATTACHMENT_TYPE_NOT_ALLOWED',
        'Tipo de arquivo não aceito. Envie PDF, PNG, JPEG ou texto.',
      );
    case 'INFECTED':
      return new DomainError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ATTACHMENT_INFECTED',
        'O arquivo foi recusado pelo antivírus.',
      );
    case 'EMPTY':
      return new DomainError(HttpStatus.BAD_REQUEST, 'ATTACHMENT_EMPTY', 'O arquivo está vazio.');
    case 'LIMIT_REACHED':
      return new DomainError(
        HttpStatus.CONFLICT,
        'ATTACHMENT_LIMIT_REACHED',
        'Esta denúncia atingiu o limite de anexos.',
        details ? { max: details.max } : undefined,
      );
    case 'REPORT_CLOSED':
      return new DomainError(
        HttpStatus.CONFLICT,
        'REPORT_CLOSED',
        'A denúncia está encerrada e não aceita novos anexos.',
      );
    case 'INVALID_MESSAGE':
      return new DomainError(
        HttpStatus.BAD_REQUEST,
        'ATTACHMENT_MESSAGE_INVALID',
        'A mensagem indicada não pode receber este anexo.',
      );
  }
}
