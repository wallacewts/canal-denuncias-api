import { createHmac } from 'node:crypto';
import type { HmacKeys } from '../../infra/auth/hmac-keys.js';

/** Formato do id público (22 caracteres base64url): usado também para validar o `:attachmentId` da rota pública. */
export const PUBLIC_ATTACHMENT_ID = /^[A-Za-z0-9_-]{22}$/;

/**
 * Id público de um anexo (D98): HMAC-SHA-256 (finalidade `public-attachment-id`) do id interno, primeiros 16 bytes em
 * base64url. O UUID v7 embute o instante do envio e não sai na rota pública; este valor é estável e não revela nada sem
 * a chave (mesmo desenho do id público das mensagens, D87).
 */
export function attachmentPublicId(keys: HmacKeys, attachmentId: string): string {
  return createHmac('sha256', keys['public-attachment-id'])
    .update(attachmentId, 'utf8')
    .digest()
    .subarray(0, 16)
    .toString('base64url');
}
