import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import type { ReportContentV1 } from '../../src/modules/reports/report-content.js';
import { withoutRequestId } from '../auth/support.js';
import { blockReport, createEncryptedReport, cryptoDeps } from '../support/factories.js';
import type { TestClock } from '../support/auth-clock.js';
import type { TestApp } from '../support/test-app.js';
import { createUsersApp, staffWithSession, type StaffSession } from '../users/support.js';

const URL = '/api/admin/v1/reports';
const DESCRIPTION =
  'Relato completo da denúncia para o teste do detalhe, com mais de cem caracteres exigidos. XQZ '.repeat(2);
const CONTENT: ReportContentV1 = {
  v: 1,
  description: DESCRIPTION,
  occurredOn: '2026-10',
  location: 'Filial Norte',
  affectedSystems: 'ERP',
  dataTypes: ['PERSONAL', 'CREDENTIALS'],
  involved: [{ name: 'Fulano', role: 'Gerente' }, { role: 'Terceirizado' }],
  howKnown: 'Vi a planilha',
  evidenceNotes: 'Print guardado',
};
const { v: _v, ...EXPECTED_CONTENT } = CONTENT;
const DETAIL_KEYS = [
  'allowedTransitions',
  'assignedTo',
  'category',
  'closedAt',
  'content',
  'dueAt',
  'hasIdentity',
  'id',
  'outcome',
  'overdue',
  'legalHold',
  'priority',
  'protocol',
  'receivedAt',
  'replyDueAt',
  'reporterType',
  'retentionUntil',
  'status',
].sort();

/**
 * Detalhe da denúncia com o relato (US4, REP-04, contracts/denuncias-api.md, R9): `resolve` antes de tudo (404
 * igual para fora do escopo e inexistente, 410 só no escopo), relato decifrado igual ao enviado, `REPORT_VIEWED`
 * gravado antes da resposta (sem ele, sem relato) e nenhum detalhe técnico ou conteúdo nos erros.
 */
describe('GET /api/admin/v1/reports/:id (e2e)', () => {
  let t: TestApp & { clock: TestClock };
  let ds: DataSource;
  let manager: StaffSession;
  let dpo: StaffSession;
  let analystA: StaffSession;
  let analystB: StaffSession;
  let admin: StaffSession;
  let auditor: StaffSession;
  let adminDpo: StaffSession;

  const get = (who: StaffSession, id: string) =>
    request(t.app.getHttpServer()).get(`${URL}/${id}`).set('Cookie', who.cookie);

  /** Denúncia cifrada como a API grava, atribuída ao analista A. */
  const report = async (assignedToId: string | null = analystA.id) => {
    const { report: created } = await createEncryptedReport(ds, cryptoDeps(t.app), CONTENT);
    await ds.query(`UPDATE reports SET assigned_to_id = $2 WHERE id = $1`, [created.id, assignedToId]);
    return created.id;
  };

  const audits = async (id: string) =>
    (await ds.query(
      `SELECT action, resource_type::text, resource_id, actor_type::text, actor_user_id::text, result::text, metadata
         FROM audit_logs WHERE resource_id = $1 AND action IN ('REPORT_VIEWED', 'ACCESS_DENIED') ORDER BY id`,
      [id],
    )) as Array<Record<string, unknown>>;
  const viewed = async (id: string) => (await audits(id)).filter((a) => a.action === 'REPORT_VIEWED');

  beforeAll(async () => {
    t = await createUsersApp();
    ds = t.app.get(DataSource);
    manager = await staffWithSession(t, Role.COMPLIANCE_MANAGER);
    dpo = await staffWithSession(t, Role.DPO);
    analystA = await staffWithSession(t, Role.ANALYST);
    analystB = await staffWithSession(t, Role.ANALYST);
    admin = await staffWithSession(t, Role.ADMIN);
    auditor = await staffWithSession(t, Role.AUDITOR);
    adminDpo = await staffWithSession(t, Role.ADMIN, Role.DPO);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Gestora, DPO e o analista atribuído: 200 com metadados e o relato igual ao enviado, sem v, hash ou DEK', async () => {
    const id = await report();
    const [row] = (await ds.query(
      `SELECT r.protocol, r.received_at, c.id AS category_id, c.code, c.name, u.name AS assignee FROM reports r
         JOIN categories c ON c.id = r.category_id JOIN users u ON u.id = r.assigned_to_id WHERE r.id = $1`,
      [id],
    )) as Array<Record<string, string> & { received_at: Date }>;
    for (const who of [manager, dpo, analystA]) {
      const res = await get(who, id).expect(200);
      expect(res.headers['cache-control']).toContain('no-store');
      expect(Object.keys(res.body).sort()).toEqual(DETAIL_KEYS);
      expect(res.body).toEqual({
        id,
        protocol: row.protocol,
        category: { id: row.category_id, code: row.code, name: row.name },
        reporterType: 'EMPLOYEE',
        status: 'RECEIVED',
        priority: null,
        assignedTo: { id: analystA.id, name: row.assignee },
        receivedAt: row.received_at.toISOString(),
        dueAt: null,
        overdue: false,
        hasIdentity: false,
        outcome: null,
        closedAt: null,
        replyDueAt: null,
        retentionUntil: null,
        // Gestão do caso (feature 011): só a Gestora pode colocar em triagem.
        allowedTransitions: who === manager ? [{ to: 'IN_TRIAGE', requires: [], unmet: [] }] : [],
        content: EXPECTED_CONTENT,
      });
      const text = JSON.stringify(res.body);
      for (const forbidden of ['"v"', 'wrappedDek', 'contentEnc', 'accessKeyHash', '$argon2id$', 'identity"']) {
        expect(text).not.toContain(forbidden);
      }
    }
  });

  it('cada abertura grava um REPORT_VIEWED (equipe, sem metadata)', async () => {
    const id = await report();
    await get(manager, id).expect(200);
    await get(manager, id).expect(200);
    expect(await viewed(id)).toEqual(
      Array.from({ length: 2 }, () => ({
        action: 'REPORT_VIEWED',
        resource_type: 'report',
        resource_id: id,
        actor_type: 'STAFF',
        actor_user_id: manager.id,
        result: 'SUCCESS',
        metadata: null,
      })),
    );
  });

  it('encerrada: outcome e closedAt preenchidos', async () => {
    const id = await report();
    await ds.query(
      `UPDATE reports SET status = 'CONCLUDED', outcome = 'SUBSTANTIATED', closed_at = '2026-11-20T10:00:00Z',
                          retention_until = '2031-11-20T10:00:00Z', due_at = NULL
        WHERE id = $1`,
      [id],
    );
    const res = await get(manager, id).expect(200);
    expect(res.body).toMatchObject({
      status: 'CONCLUDED',
      outcome: 'SUBSTANTIATED',
      closedAt: '2026-11-20T10:00:00.000Z',
    });
  });

  it('outro analista, bloqueada e inexistente: o mesmo 404, ACCESS_DENIED com motivo e nenhum REPORT_VIEWED', async () => {
    const id = await report();
    const blocked = await report(null);
    await blockReport(ds, blocked, manager.id);
    const missing = randomUUID();

    const outOfScope = await get(analystB, id).expect(404);
    const blockedRes = await get(manager, blocked).expect(404);
    const notFound = await get(analystB, missing).expect(404);
    expect(withoutRequestId(outOfScope.body)).toEqual(withoutRequestId(notFound.body));
    expect(withoutRequestId(blockedRes.body)).toEqual(withoutRequestId(notFound.body));
    for (const res of [outOfScope, blockedRes, notFound]) expect(JSON.stringify(res.body)).not.toContain('XQZ');

    expect((await audits(id)).map((a) => [a.action, a.metadata])).toEqual([
      ['ACCESS_DENIED', { code: 'reports.read', reason: 'OUT_OF_SCOPE' }],
    ]);
    expect((await audits(blocked)).map((a) => [a.action, a.metadata])).toEqual([
      ['ACCESS_DENIED', { code: 'reports.read', reason: 'OUT_OF_SCOPE' }],
    ]);
    expect((await audits(missing)).map((a) => [a.action, a.metadata])).toEqual([
      ['ACCESS_DENIED', { code: 'reports.read', reason: 'NOT_FOUND' }],
    ]);
  });

  it('expurgada: 410 REPORT_SHREDDED dentro do escopo, 404 fora dele; sem REPORT_VIEWED', async () => {
    const id = await report();
    await ds.query(`UPDATE reports SET wrapped_dek = NULL, shredded_at = now() WHERE id = $1`, [id]);
    const gone = await get(analystA, id).expect(410);
    expect(gone.body.code).toBe('REPORT_SHREDDED');
    await get(analystB, id).expect(404);
    expect(await viewed(id)).toEqual([]);
  });

  it('Administrador e Auditor: 403; Administrador que também é DPO: 200 (D21)', async () => {
    const id = await report();
    await get(admin, id).expect(403);
    await get(auditor, id).expect(403);
    const res = await get(adminDpo, id).expect(200);
    expect(res.body.content).toEqual(EXPECTED_CONTENT);
  });

  it('id malformado: 400 sem auditoria e sem eco', async () => {
    const before = (await ds.query(`SELECT count(*)::int AS n FROM audit_logs`)) as Array<{ n: number }>;
    const res = await get(manager, 'XQZ').expect(400);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    const after = (await ds.query(`SELECT count(*)::int AS n FROM audit_logs`)) as Array<{ n: number }>;
    expect(after[0].n).toBe(before[0].n);
  });

  it('conteúdo adulterado: 500 genérico, sem relato e sem REPORT_VIEWED', async () => {
    const id = await report();
    await ds.query(
      `UPDATE reports SET content_enc = set_byte(content_enc, 40, (get_byte(content_enc, 40) + 1) % 256) WHERE id = $1`,
      [id],
    );
    const res = await get(manager, id).expect(500);
    expect(Object.keys(res.body).sort()).toEqual(['error', 'message', 'requestId', 'statusCode']);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(await viewed(id)).toEqual([]);
  });

  it('sem chave de dados e sem expurgo (estado inconsistente): 500 genérico, motivo só no log, sem REPORT_VIEWED', async () => {
    const id = await report();
    await ds.query(`UPDATE reports SET wrapped_dek = NULL WHERE id = $1`, [id]);
    t.logs.clear();
    const res = await get(manager, id).expect(500);
    expect(Object.keys(res.body).sort()).toEqual(['error', 'message', 'requestId', 'statusCode']);
    expect(await viewed(id)).toEqual([]);
    const lines = t.logs.lines().filter((l) => l.msg === 'Denúncia sem chave de dados e sem expurgo');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ reportId: id });
    expect(t.logs.text()).not.toContain('XQZ');
  });

  it('cofre fora: 503 genérico e sem REPORT_VIEWED', async () => {
    const id = await report();
    const keys = t.app.get<KeyService>(KEY_SERVICE);
    vi.spyOn(keys, 'decryptDataKey').mockRejectedValueOnce(new KeyServiceUnavailableError('unreachable'));
    const res = await get(manager, id).expect(503);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(await viewed(id)).toEqual([]);
  });

  it('falha ao gravar o REPORT_VIEWED: erro e nenhum relato na resposta', async () => {
    const id = await report();
    vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('falha forçada da trilha'));
    const res = await get(manager, id);
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
    expect(res.body.content).toBeUndefined();
    expect(await viewed(id)).toEqual([]);
  });
});
