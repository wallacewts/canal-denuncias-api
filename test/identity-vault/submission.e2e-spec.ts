import { vi } from 'vitest';
import { withRole } from '../support/db-roles.js';
import { IdentityWorkerClient } from '../../src/modules/identity-vault/worker-client/identity-worker.client.js';
import { auditRows, createIdentityApp, submission, submit, type IdentityApp } from './support.js';

interface StoredIdentity {
  report_id: string;
  wrapped_dek: Buffer;
  payload_enc: Buffer;
}

/**
 * US1 da feature 014 (IDV-01, IDV-06, D102, D106): identificação opcional lacrada pelo identity-worker e gravada na
 * transação da denúncia; o envio anônimo não muda; sem o worker, 503 e nada gravado.
 */
describe('Envio com identificação opcional (e2e)', () => {
  let t: IdentityApp;

  const reportByProtocol = async (protocol: string) =>
    (
      (await t.ds.query(`SELECT id::text AS id, has_identity FROM reports WHERE protocol = $1`, [protocol])) as Array<{
        id: string;
        has_identity: boolean;
      }>
    )[0];
  // O app_runtime não lê o lacre (D102): a conferência usa o superusuário do banco da suíte.
  const stored = (reportId: string) =>
    withRole(
      t.database,
      'superuser',
      async (c) =>
        (
          await c.query(
            `SELECT report_id::text, wrapped_dek, payload_enc FROM reporter_identities WHERE report_id = $1`,
            [reportId],
          )
        ).rows as StoredIdentity[],
    );
  const counts = async () =>
    (
      (await t.ds.query(
        `SELECT (SELECT count(*)::int FROM reports) AS reports,
                (SELECT count(report_id)::int FROM reporter_identities) AS ids`,
      )) as Array<{ reports: number; ids: number }>
    )[0];

  beforeAll(async () => {
    t = await createIdentityApp();
  }, 180_000);

  afterAll(async () => {
    vi.restoreAllMocks();
    await t?.close();
  });

  it('identificado: mesma resposta do anônimo, has_identity, lacre que só o worker abre e trilha sem dados', async () => {
    const identity = { name: 'Ana Souza XQZ', jobTitle: 'Analista XQZ', contact: 'ramal 4321 XQZ' };
    const res = await submit(t, submission(identity)).expect(201);
    expect(Object.keys(res.body as object).sort()).toEqual(['accessKey', 'protocol', 'receivedOn']);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');

    const report = await reportByProtocol((res.body as { protocol: string }).protocol);
    expect(report.has_identity).toBe(true);
    const [row] = await stored(report.id);
    expect(row.wrapped_dek.toString('utf8')).toMatch(/^vault:v\d+:/);
    expect(row.payload_enc.toString('utf8')).not.toContain('XQZ');
    expect(row.payload_enc.toString('latin1')).not.toContain('Ana');

    const audit = await auditRows(t, ['REPORT_CREATED', 'IDENTITY_SEALED']);
    const mine = audit.filter((a) => a.resource_id === report.id);
    expect(mine.map((a) => [a.action, a.actor_type, a.resource_type, a.metadata])).toEqual([
      ['IDENTITY_SEALED', 'SYSTEM', 'identity', null],
      ['REPORT_CREATED', 'REPORTER', 'report', { hasIdentity: true }],
    ]);
  });

  it('anônimo: exatamente como antes, sem tocar o cliente do worker', async () => {
    const seal = vi.spyOn(t.app.get(IdentityWorkerClient), 'seal');
    const res = await submit(t, submission()).expect(201);
    expect(Object.keys(res.body as object).sort()).toEqual(['accessKey', 'protocol', 'receivedOn']);
    expect(seal).not.toHaveBeenCalled();
    const report = await reportByProtocol((res.body as { protocol: string }).protocol);
    expect(report.has_identity).toBe(false);
    expect(await stored(report.id)).toEqual([]);
    const created = (await auditRows(t, ['REPORT_CREATED'])).find((a) => a.resource_id === report.id);
    expect(created?.metadata).toBeNull();
    seal.mockRestore();
  });

  it.each([
    ['sem nome', { jobTitle: 'XQZ' }],
    ['vazia', {}],
    ['campo a mais', { name: 'XQZ', cpf: 'XQZ' }],
    ['nome longo', { name: 'XQZ'.repeat(70) }],
    ['só espaços', { name: '   ' }],
  ])('identificação %s: 400 sem eco, nada gravado e o worker não é chamado', async (_caso, identity) => {
    const seal = vi.spyOn(t.app.get(IdentityWorkerClient), 'seal');
    const before = await counts();
    const res = await submit(t, submission(identity)).expect(400);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(await counts()).toEqual(before);
    expect(seal).not.toHaveBeenCalled();
    seal.mockRestore();
  });

  it('categoria inválida com identificação: 400 antes do lacre, nada gravado', async () => {
    const before = await counts();
    const res = await submit(t, { ...submission({ name: 'Ana XQZ' }), categoryCode: 'NAO_EXISTE' }).expect(400);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(await counts()).toEqual(before);
  });

  it('worker fora do ar: 503 IDENTITY_SERVICE_UNAVAILABLE, nada gravado; o anônimo continua', async () => {
    await t.stopWorker();
    const before = await counts();
    const res = await submit(t, submission({ name: 'Ana XQZ' })).expect(503);
    expect(res.body).toMatchObject({ code: 'IDENTITY_SERVICE_UNAVAILABLE' });
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(await counts()).toEqual(before);
    await submit(t, submission()).expect(201);
    expect(t.logs.text()).not.toContain('XQZ');
    expect(t.worker.logs.text()).not.toContain('XQZ');
  });
});
