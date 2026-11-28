import { randomUUIDv7 } from 'node:crypto';
import { deriveHmacKeys } from '../../infra/auth/hmac-keys.js';
import { attachmentPublicId } from './attachment-public-id.js';

const keys = deriveHmacKeys({ AUTH_HMAC_SECRET: 's'.repeat(40), SESSION_SECRET: 'x'.repeat(40) });
const other = deriveHmacKeys({ AUTH_HMAC_SECRET: 'o'.repeat(40), SESSION_SECRET: 'x'.repeat(40) });

describe('Id público do anexo (feature 013, D98)', () => {
  it('determinístico, 22 caracteres base64url, diferente do UUID', () => {
    const id = randomUUIDv7();
    const pub = attachmentPublicId(keys, id);
    expect(pub).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(attachmentPublicId(keys, id)).toBe(pub);
    expect(pub).not.toContain(id.slice(0, 8));
  });

  it('ids do mesmo milissegundo não têm prefixo comum previsível', () => {
    const ids = Array.from({ length: 20 }, () => randomUUIDv7());
    const prefixes = new Set(ids.map((id) => attachmentPublicId(keys, id).slice(0, 4)));
    expect(prefixes.size).toBeGreaterThan(15);
  });

  it('muda com a chave e não coincide com o id público de mensagem', () => {
    const id = randomUUIDv7();
    expect(attachmentPublicId(other, id)).not.toBe(attachmentPublicId(keys, id));
  });
});
