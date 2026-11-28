import { encryptionContext } from '../modules/crypto/encryption-context.js';
import type { RecordCipher } from '../modules/crypto/record-cipher.service.js';
import {
  fromIdentityPayload,
  IdentityPayloadV1Schema,
  toIdentityPayload,
  type IdentityInput,
} from '../modules/identity-vault/identity-payload.js';
import type { IdentityKeys } from './identity-key.client.js';

const DEK_BYTES = 32;
const FIELD = 'reporter_identities.payload_enc';

export interface SealedIdentity {
  wrappedDek: string;
  payloadEnc: Buffer;
}

/**
 * Lacre e abertura da identificação (IDV-01, IDV-06, D102): DEK própria gerada na `identity-kek`, formato de campo v1
 * com contexto pelo id da denúncia e conteúdo versionado validado na abertura. A DEK só existe dentro de cada
 * operação, numa cópia própria zerada no `finally` (mesma regra do `DataKeyService`).
 */
export class IdentitySealer {
  constructor(
    private readonly keys: IdentityKeys,
    private readonly records: RecordCipher,
  ) {}

  async seal(reportId: string, identity: IdentityInput): Promise<SealedIdentity> {
    const ctx = encryptionContext(FIELD, reportId);
    const { plaintext, wrapped } = await this.keys.generateDataKey();
    const payloadEnc = await withKey(plaintext, (dek) => this.records.sealJson(dek, ctx, toIdentityPayload(identity)));
    return { wrappedDek: wrapped, payloadEnc };
  }

  async open(reportId: string, wrappedDek: string, payloadEnc: Buffer): Promise<IdentityInput> {
    const ctx = encryptionContext(FIELD, reportId);
    const source = await this.keys.decryptDataKey(wrappedDek);
    const payload = await withKey(source, (dek) =>
      this.records.openJson(dek, ctx, payloadEnc, { 1: IdentityPayloadV1Schema }),
    );
    return fromIdentityPayload(payload);
  }
}

async function withKey<T>(source: Buffer, fn: (dek: Buffer) => T): Promise<T> {
  const dek = Buffer.alloc(DEK_BYTES);
  try {
    if (source.length !== DEK_BYTES) throw new Error('Chave de dados com tamanho inválido');
    source.copy(dek);
  } finally {
    source.fill(0);
  }
  try {
    return fn(dek);
  } finally {
    dek.fill(0);
  }
}
