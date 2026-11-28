import { deriveHmacKeys } from '../../infra/auth/hmac-keys.js';
import { newRecordId } from '../crypto/record-id.js';
import { messagePublicId } from './message-public-id.js';

const keys = deriveHmacKeys({
  AUTH_HMAC_SECRET: 'segredo-do-hmac-da-autenticacao-32-bytes',
  SESSION_SECRET: 'x'.repeat(40),
});
const other = deriveHmacKeys({
  AUTH_HMAC_SECRET: 'outro-segredo-do-hmac-da-autenticacao-32',
  SESSION_SECRET: 'x'.repeat(40),
});

/** Id público das mensagens (D87): o UUID v7 embute o instante e não sai na rota pública. */
describe('messagePublicId (feature 012, T004)', () => {
  it('é determinístico, opaco e com 22 caracteres base64url', () => {
    const id = newRecordId();
    const a = messagePublicId(keys, id);
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(messagePublicId(keys, id)).toBe(a);
    expect(a).not.toContain(id.slice(0, 8));
  });

  it('dois ids do mesmo milissegundo não têm prefixo comum previsível (sem o instante)', () => {
    const ids = Array.from({ length: 50 }, () => newRecordId());
    const sameMs = ids.filter((id) => id.slice(0, 13) === ids[0].slice(0, 13));
    expect(sameMs.length).toBeGreaterThan(1);
    const prefixes = new Set(sameMs.map((id) => messagePublicId(keys, id).slice(0, 4)));
    expect(prefixes.size).toBe(sameMs.length);
  });

  it('muda com a chave', () => {
    const id = newRecordId();
    expect(messagePublicId(keys, id)).not.toBe(messagePublicId(other, id));
  });
});
