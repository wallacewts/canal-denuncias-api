import { createHmac } from 'node:crypto';
import type { HmacKeys } from '../../infra/auth/hmac-keys.js';

/**
 * Id público de uma mensagem (D87): HMAC-SHA-256 (finalidade `public-message-id`) do id interno, primeiros 16 bytes em
 * base64url. O UUID v7 embute o instante de criação e não sai na rota pública; este valor é estável entre leituras (o
 * portal compara ids para anunciar as novas) e não revela nada sem a chave.
 */
export function messagePublicId(keys: HmacKeys, messageId: string): string {
  return createHmac('sha256', keys['public-message-id'])
    .update(messageId, 'utf8')
    .digest()
    .subarray(0, 16)
    .toString('base64url');
}
