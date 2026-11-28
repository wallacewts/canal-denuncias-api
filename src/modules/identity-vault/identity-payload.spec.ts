import {
  fromIdentityPayload,
  IdentityPayloadV1Schema,
  identityInputSchema,
  toIdentityPayload,
} from './identity-payload.js';
import { revealRequestSchema, sealRequestSchema, sealResponseSchema } from './worker-contract.js';

const ID = '01936f3e-7a6b-7c8d-9e0f-123456789abc';

describe('Identificação opcional (IDV-01, D106)', () => {
  it('aceita nome sozinho e nome com cargo e contato, até 200 caracteres', () => {
    expect(identityInputSchema.safeParse({ name: 'Ana' }).success).toBe(true);
    expect(
      identityInputSchema.safeParse({ name: 'A'.repeat(200), jobTitle: 'B'.repeat(200), contact: 'C'.repeat(200) })
        .success,
    ).toBe(true);
  });

  it.each([
    ['sem nome', { jobTitle: 'Analista' }],
    ['objeto vazio', {}],
    ['nome vazio', { name: '' }],
    ['nome só com espaços', { name: '   ' }],
    ['cargo só com espaços', { name: 'Ana', jobTitle: ' ' }],
    ['contato vazio', { name: 'Ana', contact: '' }],
    ['nome longo', { name: 'A'.repeat(201) }],
    ['contato longo', { name: 'Ana', contact: 'C'.repeat(201) }],
    ['campo a mais', { name: 'Ana', cpf: '123' }],
    ['tipo errado', { name: 42 }],
  ])('recusa %s', (_caso, value) => {
    expect(identityInputSchema.safeParse(value).success).toBe(false);
  });

  it('as mensagens de erro nunca repetem o valor recebido', () => {
    for (const value of [{ name: ' '.repeat(3) + 'XQZ'.repeat(100) }, { name: 'XQZ', extra: 'XQZ' }]) {
      const result = identityInputSchema.safeParse(value);
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues.map((i) => i.message))).not.toContain('XQZ');
    }
  });

  it('o conteúdo lacrado leva a versão e só os campos informados, nos dois sentidos', () => {
    const payload = toIdentityPayload({ name: 'Ana', contact: 'ramal 10' });
    expect(payload).toEqual({ v: 1, name: 'Ana', contact: 'ramal 10' });
    expect(IdentityPayloadV1Schema.parse(payload)).toEqual(payload);
    expect(fromIdentityPayload(payload)).toEqual({ name: 'Ana', contact: 'ramal 10' });
    expect(IdentityPayloadV1Schema.safeParse({ v: 2, name: 'Ana' }).success).toBe(false);
  });
});

describe('Contrato API ↔ identity-worker (D101)', () => {
  it('requisições fechadas, com UUID', () => {
    expect(sealRequestSchema.safeParse({ reportId: ID, identity: { name: 'Ana' } }).success).toBe(true);
    expect(sealRequestSchema.safeParse({ reportId: 'x', identity: { name: 'Ana' } }).success).toBe(false);
    expect(sealRequestSchema.safeParse({ reportId: ID, identity: { name: 'Ana' }, extra: 1 }).success).toBe(false);
    expect(revealRequestSchema.safeParse({ requestId: ID, requesterId: ID }).success).toBe(true);
    expect(revealRequestSchema.safeParse({ requestId: ID }).success).toBe(false);
  });

  it('resposta do lacre só com a chave protegida e o conteúdo em base64', () => {
    expect(sealResponseSchema.safeParse({ wrappedDek: 'vault:v1:QUJD', payloadEnc: 'AAEC' }).success).toBe(true);
    expect(sealResponseSchema.safeParse({ wrappedDek: 'plaintext', payloadEnc: 'AAEC' }).success).toBe(false);
    expect(sealResponseSchema.safeParse({ wrappedDek: 'vault:v1:QUJD', payloadEnc: 'AAEC', name: 'Ana' }).success).toBe(
      false,
    );
  });
});
