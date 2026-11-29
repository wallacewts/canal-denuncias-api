import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { AuditVerifierService } from '../../src/modules/audit/audit-verifier.service.js';
import { reporterToken } from '../messages/support.js';
import { session } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import {
  actions,
  ADMIN_REPORTS,
  closedReport,
  contentCounts,
  createRetentionApp,
  objectsLeft,
  populate,
  retentionRow,
  runPurge,
  type Populated,
  type RetentionApp,
  type SubmittedReport,
} from './support.js';

/**
 * Expurgo por crypto-shredding (US1, RET-02, FR-001 a FR-004, SC-001, SC-003, SC-004; D113, D118): nada decifrável
 * restou (linhas, chave de dados, objetos), a estatística continua, a trilha registra sem conteúdo e continua íntegra,
 * o detalhe responde 410 e o protocolo antigo recebe 401 no acompanhamento.
 */
describe('Expurgo por retenção (e2e)', () => {
  let t: RetentionApp;
  let manager: StaffSession;
  let due: SubmittedReport;
  let future: SubmittedReport;
  let populated: Populated;
  let token: string;
  let statsBefore: unknown[];

  const stats = () =>
    t.ds.query(
      `SELECT category_id::text, status::text, outcome::text, reporter_type::text, count(*)::int AS n
         FROM reports GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3, 4`,
    );

  beforeAll(async () => {
    t = await createRetentionApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    due = await closedReport(t, -1);
    populated = await populate(t, due.id, manager.id);
    future = await closedReport(t, 10);
    await populate(t, future.id, manager.id);
    token = await reporterToken(t, due.id);
    statsBefore = await stats();
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('antes do expurgo, a denúncia vencida está completa (o teste não passa por acaso)', async () => {
    const counts = await contentCounts(t, due.id);
    expect(counts).toMatchObject({ attachments: 2, messages: 2, internal_notes: 1, reporter_identities: 1 });
    expect(await objectsLeft(t, populated.storageKeys)).toBe(2);
  });

  it('expurga a vencida: só o que é estatístico fica; nada decifrável no banco nem no storage', async () => {
    const before = await retentionRow(t, due.id);
    expect(await runPurge(t)).toEqual({ shredded: 1, failed: 0 });

    const after = await retentionRow(t, due.id);
    expect(after.content_enc).toBeNull();
    expect(after.wrapped_dek).toBeNull();
    expect(after.access_key_hash).toBe('SHREDDED');
    expect(after.shredded_at).toEqual(t.reportsClock.now());
    expect(after.shredding_started_at).toEqual(t.reportsClock.now());
    // Estatística: categoria, tipo, datas, status, desfecho, protocolo e has_identity continuam.
    for (const key of [
      'status',
      'outcome',
      'reporter_type',
      'category_id',
      'protocol',
      'has_identity',
      'received_at',
      'closed_at',
      'retention_until',
    ] as const) {
      expect(after[key], key).toEqual(before[key]);
    }

    expect(await contentCounts(t, due.id)).toEqual({
      attachments: 0,
      messages: 0,
      internal_notes: 0,
      report_access_blocks: 0,
      report_legal_hold_events: 0,
      identity_reveal_requests: 0,
      reporter_identities: 0,
      justifications: 0,
    });
    expect(await objectsLeft(t, populated.storageKeys)).toBe(0);
    // O histórico de status fica (sem justificativa): sustenta a linha do tempo e a estatística.
    const [{ n }] = (await t.ds.query(`SELECT count(*)::int AS n FROM report_status_history WHERE report_id = $1`, [
      due.id,
    ])) as Array<{ n: number }>;
    expect(n).toBeGreaterThan(0);
  });

  it('prazo futuro: nada muda', async () => {
    const row = await retentionRow(t, future.id);
    expect(row.shredded_at).toBeNull();
    expect(row.shredding_started_at).toBeNull();
    expect(row.wrapped_dek).not.toBeNull();
    expect(await contentCounts(t, future.id)).toMatchObject({ attachments: 2, messages: 2, reporter_identities: 1 });
  });

  it('trilha: REPORT_SHREDDED com as contagens e RETENTION_RUN, ator sistema, e a cadeia continua íntegra', async () => {
    const shredded = await actions(t, 'REPORT_SHREDDED');
    expect(shredded).toEqual([
      {
        action: 'REPORT_SHREDDED',
        resource_type: 'report',
        resource_id: due.id,
        actor_type: 'SYSTEM',
        actor_user_id: null,
        metadata: populated.counts,
      },
    ]);
    const runs = await actions(t, 'RETENTION_RUN');
    expect(runs.at(-1)).toMatchObject({ actor_type: 'SYSTEM', metadata: { shredded: 1, failed: 0 } });
    const result = await t.app.get(AuditVerifierService).verify();
    expect(result.ok).toBe(true);
  });

  it('os indicadores continuam contando a denúncia (mesmos totais por categoria, status, desfecho e tipo)', async () => {
    expect(await stats()).toEqual(statsBefore);
  });

  it('detalhe responde 410 para quem está no escopo', async () => {
    const res = await request(t.app.getHttpServer())
      .get(`${ADMIN_REPORTS}/${due.id}`)
      .set('Cookie', manager.cookie)
      .expect(410);
    expect(res.body.code).toBe('REPORT_SHREDDED');
  });

  it('acompanhamento: o protocolo antigo recebe 401 e a credencial já aberta deixa de valer', async () => {
    const res = await request(t.app.getHttpServer())
      .post('/api/public/v1/tracking/sessions')
      .send({ protocol: due.protocol, accessKey: due.accessKey })
      .expect(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
    await request(t.app.getHttpServer())
      .get('/api/public/v1/me/report')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
  });

  it('rodar de novo não expurga nada nem registra outro REPORT_SHREDDED', async () => {
    expect(await runPurge(t)).toEqual({ shredded: 0, failed: 0 });
    expect(await actions(t, 'REPORT_SHREDDED')).toHaveLength(1);
    expect(await actions(t, 'RETENTION_RUN')).toHaveLength(2);
  });
});
