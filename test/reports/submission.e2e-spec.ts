import request from 'supertest';
import { DataSource } from 'typeorm';
import { vi } from 'vitest';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { AccessKeyHasher } from '../../src/modules/crypto/access-key-hasher.js';
import { DataKeyService } from '../../src/modules/crypto/data-key.service.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { RecordCipher } from '../../src/modules/crypto/record-cipher.service.js';
import { ReportContentV1Schema } from '../../src/modules/reports/report-content.js';
import { canonicalAccessKey, ReportCredentials } from '../../src/modules/reports/protocol.js';
import { REPORTS_CLOCK } from '../../src/modules/reports/reports-clock.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

const URL = '/api/public/v1/reports';
const PROTOCOL = /^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/;
const ACCESS_KEY = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$/;
const DESCRIPTION = 'Planilha com dados de clientes enviada para um endereço externo. '.repeat(3);
const MINIMAL = { reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: DESCRIPTION };
const FULL = {
  reporterType: 'THIRD_PARTY',
  categoryCode: 'BAD_SECURITY_PRACTICE',
  description: DESCRIPTION,
  occurredOn: '2026-11-20',
  location: 'Filial Centro',
  affectedSystems: 'ERP e e-mail',
  dataTypes: ['PERSONAL', 'FINANCIAL'],
  involved: [{ name: 'Fulano' }, { role: 'Gerente regional' }],
  howKnown: 'Recebi a planilha por engano',
  evidenceNotes: 'Guardei o e-mail',
};

/** Relógio controlável (recebimento, prazo e data do denunciante). */
const clock = { current: new Date('2026-11-29T01:30:00Z'), now: () => new Date(clock.current) };

/** Protocolos forçados para provar a nova tentativa em colisão; vazio = sorteio normal. */
const forced: string[] = [];
const real = new ReportCredentials();
const credentials = {
  protocol: () => forced.shift() ?? real.protocol(),
  accessKey: () => real.accessKey(),
};

/**
 * Envio anônimo da denúncia (US1, REP-02, FR-005 a FR-010, SC-001, SC-002, SC-007): resposta única com protocolo,
 * chave e data; relato só cifrado; histórico e trilha sem IP; recusas e falhas sem gravar nada.
 */
describe('POST /api/public/v1/reports (e2e)', () => {
  let t: TestApp;
  let ds: DataSource;
  let keys: KeyService;

  const send = (body: unknown) =>
    request(t.app.getHttpServer())
      .post(URL)
      .send(body as object);
  const counts = async () => {
    const [row] = (await ds.query(
      `SELECT (SELECT count(*)::int FROM reports) AS reports,
              (SELECT count(*)::int FROM report_status_history) AS history,
              (SELECT count(*)::int FROM audit_logs) AS audit`,
    )) as Array<{ reports: number; history: number; audit: number }>;
    return row;
  };
  const byProtocol = async (protocol: string) => {
    const [row] = (await ds.query(
      `SELECT r.id::text AS id, r.status, r.reporter_type, r.has_identity, r.access_key_hash, r.received_at, r.due_at,
              convert_from(r.wrapped_dek, 'UTF8') AS wrapped, r.content_enc, c.code AS category_code
         FROM reports r JOIN categories c ON c.id = r.category_id WHERE protocol = $1`,
      [protocol],
    )) as Array<Record<string, unknown> & { id: string; wrapped: string; content_enc: Buffer }>;
    return row;
  };

  beforeAll(async () => {
    t = await createTestApp({
      vault: 'api',
      overrides: [
        { provide: REPORTS_CLOCK, useValue: clock },
        { provide: ReportCredentials, useValue: credentials },
      ],
    });
    ds = t.app.get(DataSource);
    keys = t.app.get<KeyService>(KEY_SERVICE);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    forced.length = 0;
    vi.restoreAllMocks();
    clock.current = new Date('2026-11-29T01:30:00Z');
  });

  it('201 só com protocol, accessKey e receivedOn, sem cache e sem cookie', async () => {
    const res = await send(MINIMAL).expect(201);
    expect(Object.keys(res.body).sort()).toEqual(['accessKey', 'protocol', 'receivedOn']);
    expect(res.body.protocol).toMatch(PROTOCOL);
    expect(res.body.accessKey).toMatch(ACCESS_KEY);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('receivedOn é a data em America/Sao_Paulo (22h30 do dia 28 = 01h30Z do dia 29)', async () => {
    const res = await send(MINIMAL).expect(201);
    expect(res.body.receivedOn).toBe('2026-11-28');
  });

  it('grava RECEIVED com prazo de triagem, relato só cifrado, hash da chave, histórico e trilha sem IP', async () => {
    const res = await send(FULL)
      .set('X-Forwarded-For', '198.51.100.77')
      .set('User-Agent', 'Agente-XQZ/1.0')
      .set('Cookie', 'sid=XQZ')
      .expect(201);
    const row = await byProtocol(res.body.protocol);
    expect(row).toMatchObject({
      status: 'RECEIVED',
      reporter_type: 'THIRD_PARTY',
      has_identity: false,
      category_code: 'BAD_SECURITY_PRACTICE',
    });
    expect((row.received_at as Date).toISOString()).toBe('2026-11-29T01:30:00.000Z');
    // Prazo de triagem padrão: 72 h (SeedCatalog).
    expect((row.due_at as Date).toISOString()).toBe('2026-12-02T01:30:00.000Z');

    // Só o hash argon2id; confere com a chave entregue na forma canônica.
    const hash = row.access_key_hash as string;
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain(canonicalAccessKey(res.body.accessKey));
    expect(await t.app.get(AccessKeyHasher).verify(canonicalAccessKey(res.body.accessKey), hash)).toBe(true);

    // O relato abre com a DEK da denúncia e o contexto do id, igual ao enviado.
    const content = await t.app.get(DataKeyService).withReportKey(row.wrapped, (dek) =>
      t.app.get(RecordCipher).openJson(dek, encryptionContext('reports.content_enc', row.id), row.content_enc, {
        1: ReportContentV1Schema,
      }),
    );
    const { reporterType: _r, categoryCode: _c, ...relato } = FULL;
    expect(content).toEqual({ v: 1, ...relato });

    const history = (await ds.query(
      `SELECT from_status, to_status, actor_type, actor_user_id, created_at FROM report_status_history
        WHERE report_id = $1`,
      [row.id],
    )) as Array<Record<string, unknown>>;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      from_status: null,
      to_status: 'RECEIVED',
      actor_type: 'REPORTER',
      actor_user_id: null,
    });

    const audit = (await ds.query(
      `SELECT action, resource_type, resource_id, actor_type, actor_user_id, ip, user_agent, metadata, result
         FROM audit_logs WHERE resource_id = $1`,
      [row.id],
    )) as Array<Record<string, unknown>>;
    expect(audit).toEqual([
      {
        action: 'REPORT_CREATED',
        resource_type: 'report',
        resource_id: row.id,
        actor_type: 'REPORTER',
        actor_user_id: null,
        ip: null,
        user_agent: null,
        metadata: null,
        result: 'SUCCESS',
      },
    ]);
    const logs = t.logs.text();
    expect(logs).not.toContain('198.51.100.77');
    expect(logs).not.toContain('Agente-XQZ');
    expect(logs).not.toContain(res.body.accessKey);
  });

  it('dataTypes vazio não entra no relato', async () => {
    const res = await send({ ...MINIMAL, dataTypes: [] }).expect(201);
    const row = await byProtocol(res.body.protocol);
    const content = await t.app.get(DataKeyService).withReportKey(row.wrapped, (dek) =>
      t.app.get(RecordCipher).openJson(dek, encryptionContext('reports.content_enc', row.id), row.content_enc, {
        1: ReportContentV1Schema,
      }),
    );
    expect(content).toEqual({ v: 1, description: DESCRIPTION });
  });

  it.each([
    ['campo extra na identificação', { ...MINIMAL, identity: { name: 'XQZ', cpf: 'XQZ' } }],
    ['descrição curta', { ...MINIMAL, description: 'XQZ' }],
    ['nome de envolvido com 201', { ...MINIMAL, involved: [{ name: 'N'.repeat(201) }] }],
    ['tipo de dado repetido', { ...MINIMAL, dataTypes: ['OTHER', 'OTHER'] }],
    ['data inexistente', { ...MINIMAL, occurredOn: '2026-02-30' }],
  ])('recusa %s com 400, sem eco, sem gravar nada e sem chamar o Vault', async (_label, body) => {
    const generate = vi.spyOn(keys, 'generateDataKey');
    const before = await counts();
    const res = await send(body).expect(400);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(Array.isArray(res.body.message)).toBe(true);
    expect(await counts()).toEqual(before);
    expect(generate).not.toHaveBeenCalled();
  });

  it.each([
    ['inexistente', 'NAO_EXISTE'],
    ['inativa', 'SUSPICIOUS_ACTIVITY'],
  ])('categoria %s: 400 em categoryCode (invalid_value), nada gravado, sem Vault', async (label, code) => {
    if (label === 'inativa') await ds.query(`UPDATE categories SET active = false WHERE code = $1`, [code]);
    try {
      const generate = vi.spyOn(keys, 'generateDataKey');
      const before = await counts();
      const res = await send({ ...MINIMAL, categoryCode: code }).expect(400);
      expect(res.body.message).toEqual([expect.objectContaining({ path: 'categoryCode', code: 'invalid_value' })]);
      expect(JSON.stringify(res.body)).not.toContain(code);
      expect(await counts()).toEqual(before);
      expect(generate).not.toHaveBeenCalled();
    } finally {
      await ds.query(`UPDATE categories SET active = true WHERE code = $1`, [code]);
    }
  });

  it('Vault fora: 503 genérico e nada gravado', async () => {
    vi.spyOn(keys, 'generateDataKey').mockRejectedValueOnce(new KeyServiceUnavailableError('unreachable'));
    const before = await counts();
    const res = await send(MINIMAL).expect(503);
    expect(JSON.stringify(res.body)).not.toContain(DESCRIPTION.slice(0, 20));
    expect(await counts()).toEqual(before);
  });

  it('colisão de protocolo: nova tentativa com outro protocolo', async () => {
    const first = await send(MINIMAL).expect(201);
    forced.push(first.body.protocol);
    const before = await counts();
    const second = await send(MINIMAL).expect(201);
    expect(second.body.protocol).not.toBe(first.body.protocol);
    const after = await counts();
    expect(after.reports).toBe(before.reports + 1);
    expect(after.history).toBe(before.history + 1);
  });

  it('3 colisões seguidas: 409 PROTOCOL_UNAVAILABLE e nada gravado (nem na trilha)', async () => {
    const first = await send(MINIMAL).expect(201);
    forced.push(first.body.protocol, first.body.protocol, first.body.protocol);
    const before = await counts();
    const res = await send(MINIMAL).expect(409);
    expect(res.body.code).toBe('PROTOCOL_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain(first.body.protocol);
    expect(await counts()).toEqual(before);
  });

  it('dois envios iguais: protocolos e chaves diferentes', async () => {
    const a = await send(MINIMAL).expect(201);
    const b = await send(MINIMAL).expect(201);
    expect(a.body.protocol).not.toBe(b.body.protocol);
    expect(a.body.accessKey).not.toBe(b.body.accessKey);
  });
});
