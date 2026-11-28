/**
 * Códigos fechados dos anexos (feature 013, D95, D98), sem dependência de outros módulos: a trilha (`audit-metadata`) e o
 * banco (CHECK `attachment_mime_allowed`) usam a mesma lista.
 */
export const ATTACHMENT_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'text/plain'] as const;
export type AttachmentMimeType = (typeof ATTACHMENT_MIME_TYPES)[number];

/** Extensão de cada tipo aceito: decide o nome mostrado (`anexo-N.<ext>`) e corrige a extensão do nome da equipe. */
export const ATTACHMENT_EXTENSIONS: Readonly<Record<AttachmentMimeType, string>> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'text/plain': 'txt',
};

/** Motivos de recusa gravados em `ATTACHMENT_REJECTED` (só código, nunca o valor recebido). */
export const ATTACHMENT_REJECTION_REASONS = [
  'TOO_LARGE',
  'TYPE_NOT_ALLOWED',
  'INFECTED',
  'EMPTY',
  'LIMIT_REACHED',
  'REPORT_CLOSED',
  'INVALID_MESSAGE',
] as const;
export type AttachmentRejectionReason = (typeof ATTACHMENT_REJECTION_REASONS)[number];
