import { randomBytes, randomUUID } from 'node:crypto';
import { encryptionContext } from '../modules/crypto/encryption-context.js';
import { openField } from '../modules/crypto/field-cipher.js';
import { RecordCipher } from '../modules/crypto/record-cipher.service.js';
import type { IdentityKeys } from './identity-key.client.js';
import { IdentitySealer } from './identity-sealer.service.js';

/** Cofre falso: guarda a DEK gerada para conferir a zeragem e a abertura. */
function fakeKeys() {
  const generated: Buffer[] = [];
  const opened: Buffer[] = [];
  const store = new Map<string, Buffer>();
  const keys: IdentityKeys = {
    generateDataKey: () => {
      const plaintext = randomBytes(32);
      const wrapped = `vault:v1:${randomBytes(8).toString('base64')}`;
      store.set(wrapped, Buffer.from(plaintext));
      generated.push(plaintext);
      return Promise.resolve({ plaintext, wrapped });
    },
    decryptDataKey: (wrapped) => {
      const key = Buffer.from(store.get(wrapped) ?? randomBytes(32));
      opened.push(key);
      return Promise.resolve(key);
    },
  };
  return { keys, generated, opened, store };
}

describe('IdentitySealer (IDV-01, IDV-06, D102)', () => {
  const reportId = randomUUID();

  it('lacra com DEK própria e contexto pela denúncia, abre de volta e zera as chaves', async () => {
    const { keys, generated, opened, store } = fakeKeys();
    const sealer = new IdentitySealer(keys, new RecordCipher());
    const sealed = await sealer.seal(reportId, { name: 'Ana XQZ', contact: 'ramal 10' });
    expect(sealed.wrappedDek).toMatch(/^vault:v1:/);
    expect(sealed.payloadEnc.toString('utf8')).not.toContain('XQZ');
    expect(generated[0].every((b) => b === 0)).toBe(true);

    const dek = store.get(sealed.wrappedDek)!;
    const plain = openField(sealed.payloadEnc, dek, encryptionContext('reporter_identities.payload_enc', reportId));
    expect(JSON.parse(plain.toString('utf8'))).toEqual({ v: 1, name: 'Ana XQZ', contact: 'ramal 10' });

    expect(await sealer.open(reportId, sealed.wrappedDek, sealed.payloadEnc)).toEqual({
      name: 'Ana XQZ',
      contact: 'ramal 10',
    });
    expect(opened[0].every((b) => b === 0)).toBe(true);
  });

  it('o lacre de uma denúncia não abre com o id de outra (AAD)', async () => {
    const { keys } = fakeKeys();
    const sealer = new IdentitySealer(keys, new RecordCipher());
    const sealed = await sealer.seal(reportId, { name: 'Ana' });
    await expect(sealer.open(randomUUID(), sealed.wrappedDek, sealed.payloadEnc)).rejects.toThrow(
      'Não foi possível abrir o conteúdo cifrado',
    );
  });

  it('chave de tamanho errado do cofre é recusada e zerada', async () => {
    const short = Buffer.alloc(16, 7);
    const keys: IdentityKeys = {
      generateDataKey: () => Promise.resolve({ plaintext: short, wrapped: 'vault:v1:QQ==' }),
      decryptDataKey: () => Promise.resolve(short),
    };
    await expect(new IdentitySealer(keys, new RecordCipher()).seal(reportId, { name: 'Ana' })).rejects.toThrow();
    expect(short.every((b) => b === 0)).toBe(true);
  });

  it('conteúdo fora do schema não é devolvido, nem em parte', async () => {
    const { keys, store } = fakeKeys();
    const sealer = new IdentitySealer(keys, new RecordCipher());
    const { wrapped } = await keys.generateDataKey();
    const dek = store.get(wrapped)!;
    const bad = new RecordCipher().sealJson(dek, encryptionContext('reporter_identities.payload_enc', reportId), {
      v: 1,
      name: 'Ana',
      cpf: 'XQZ',
    });
    await expect(sealer.open(reportId, wrapped, bad)).rejects.toThrow('Conteúdo cifrado fora do formato esperado');
  });
});
