import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { encryptionContext } from '../../src/modules/crypto/encryption-context.js';
import { session } from '../case-management/support.js';
import { blockReport, cryptoDeps } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  actions,
  ADMIN_REPORTS,
  closedReport,
  contentCounts,
  createRetentionApp,
  getHold,
  populate,
  putHold,
  retentionRow,
  runPurge,
  type RetentionApp,
} from './support.js';

const JUSTIFICATION = 'Processo judicial em andamento: preservar a denúncia. XQZ';

/**
 * Legal hold (US2, RET-03, FR-008 a FR-010, SC-002; D115): só o DPO liga e desliga, com justificativa cifrada e trilha;
 * o hold impede o expurgo; histórico só para o DPO; selo na caixa e no detalhe.
 */
describe('Legal hold (e2e)', () => {
  let t: RetentionApp;
  let dpo: StaffSession;
  let manager: StaffSession;

  beforeAll(async () => {
    t = await createRetentionApp();
    dpo = await session(t, Role.DPO);
    manager = await session(t, Role.COMPLIANCE_MANAGER);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  const events = (id: string) =>
    t.ds.query(
      `SELECT id::text AS id, legal_hold, actor_user_id::text AS actor, justification_enc, created_at
         FROM report_legal_hold_events WHERE report_id = $1 ORDER BY created_at, id`,
      [id],
    ) as Promise<
      Array<{ id: string; legal_hold: boolean; actor: string; justification_enc: Buffer; created_at: Date }>
    >;

  it('DPO liga com justificativa: estado, evento cifrado com a AAD do evento e LEGAL_HOLD_CHANGED', async () => {
    const report = await closedReport(t, -1);
    const res = await putHold(t, dpo, report.id, { legalHold: true, justification: JUSTIFICATION }).expect(200);
    expect(res.body).toEqual({ legalHold: true });
    expect((await retentionRow(t, report.id)).legal_hold).toBe(true);

    const [event] = await events(report.id);
    expect(event).toMatchObject({ legal_hold: true, actor: dpo.id });
    expect(event.justification_enc.toString('utf8')).not.toContain('XQZ');
    const [{ wrapped }] = (await t.ds.query(`SELECT wrapped_dek AS wrapped FROM reports WHERE id = $1`, [
      report.id,
    ])) as Array<{ wrapped: Buffer }>;
    const deps = cryptoDeps(t.app);
    const opened = await deps.dataKeys.withReportKey(wrapped.toString('utf8'), (dek) =>
      deps.records.openText(
        dek,
        encryptionContext('report_legal_hold_events.justification_enc', event.id),
        event.justification_enc,
      ),
    );
    expect(opened).toBe(JUSTIFICATION);

    const trail = (await actions(t, 'LEGAL_HOLD_CHANGED')).filter((r) => r.resource_id === report.id);
    expect(trail).toEqual([
      {
        action: 'LEGAL_HOLD_CHANGED',
        resource_type: 'report',
        resource_id: report.id,
        actor_type: 'STAFF',
        actor_user_id: dpo.id,
        metadata: { legalHold: true },
      },
    ]);
  });

  it('hold impede o expurgo; retirado, a denúncia volta a ser expurgada', async () => {
    const report = await closedReport(t, -5);
    await populate(t, report.id, manager.id);
    await putHold(t, dpo, report.id, { legalHold: true, justification: JUSTIFICATION }).expect(200);
    await runPurge(t);
    const kept = await retentionRow(t, report.id);
    expect(kept.shredded_at).toBeNull();
    expect(kept.shredding_started_at).toBeNull();
    expect(await contentCounts(t, report.id)).toMatchObject({ attachments: 2, messages: 2, reporter_identities: 1 });

    await putHold(t, dpo, report.id, { legalHold: false, justification: 'Processo encerrado.' }).expect(200);
    await runPurge(t);
    expect((await retentionRow(t, report.id)).shredded_at).not.toBeNull();
  });

  it('mesmo estado: 200 com o estado, sem evento nem trilha', async () => {
    const report = await closedReport(t, 10);
    await putHold(t, dpo, report.id, { legalHold: false, justification: JUSTIFICATION }).expect(200, {
      legalHold: false,
    });
    await putHold(t, dpo, report.id, { legalHold: true, justification: JUSTIFICATION }).expect(200);
    await putHold(t, dpo, report.id, { legalHold: true, justification: JUSTIFICATION }).expect(200, {
      legalHold: true,
    });
    expect(await events(report.id)).toHaveLength(1);
    expect((await actions(t, 'LEGAL_HOLD_CHANGED')).filter((r) => r.resource_id === report.id)).toHaveLength(1);
  });

  it('vale em denúncia ainda aberta', async () => {
    const res = await request(t.app.getHttpServer())
      .post('/api/public/v1/reports')
      .send({ reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: JUSTIFICATION.repeat(3) })
      .expect(201);
    const [{ id }] = (await t.ds.query(`SELECT id::text AS id FROM reports WHERE protocol = $1`, [
      res.body.protocol,
    ])) as Array<{ id: string }>;
    await putHold(t, dpo, id, { legalHold: true, justification: JUSTIFICATION }).expect(200, { legalHold: true });
  });

  it.each([Role.COMPLIANCE_MANAGER, Role.ANALYST, Role.ADMIN, Role.AUDITOR])(
    '%s recebe 403 ao ligar e ao ler o histórico',
    async (role) => {
      const report = await closedReport(t, 10);
      const who = await session(t, role);
      await putHold(t, who, report.id, { legalHold: true, justification: JUSTIFICATION }).expect(403);
      await getHold(t, who, report.id).expect(403);
      expect((await retentionRow(t, report.id)).legal_hold).toBe(false);
    },
  );

  it('DPO bloqueado por conflito: 404 como fora do escopo', async () => {
    const report = await closedReport(t, 10);
    await blockReport(t.ds, report.id, dpo.id);
    await putHold(t, dpo, report.id, { legalHold: true, justification: JUSTIFICATION }).expect(404);
    await getHold(t, dpo, report.id).expect(404);
  });

  it('expurgada: 410; expurgo iniciado: 409 REPORT_SHREDDING; corpo inválido: 400 sem eco', async () => {
    const shredded = await closedReport(t, -1);
    const started = await closedReport(t, 50);
    await runPurge(t);
    const gone = await putHold(t, dpo, shredded.id, { legalHold: true, justification: JUSTIFICATION }).expect(410);
    expect(gone.body.code).toBe('REPORT_SHREDDED');

    await t.ds.query(`UPDATE reports SET shredding_started_at = $2 WHERE id = $1`, [started.id, t.reportsClock.now()]);
    const conflict = await putHold(t, dpo, started.id, { legalHold: true, justification: JUSTIFICATION }).expect(409);
    expect(conflict.body.code).toBe('REPORT_SHREDDING');

    const bad = await putHold(t, dpo, started.id, { legalHold: true, justification: '   ', extra: 'XQZ' }).expect(400);
    expect(JSON.stringify(bad.body)).not.toContain('XQZ');
    await putHold(t, dpo, 'nao-e-uuid', { legalHold: true, justification: JUSTIFICATION }).expect(400);
  });

  it('histórico: só para o DPO, mais recente primeiro, com justificativas e autor; grava LEGAL_HOLD_VIEWED', async () => {
    const report = await closedReport(t, 10);
    await putHold(t, dpo, report.id, { legalHold: true, justification: 'Primeiro motivo.' }).expect(200);
    t.reportsClock.advance(60_000);
    await putHold(t, dpo, report.id, { legalHold: false, justification: 'Segundo motivo.' }).expect(200);
    const res = await getHold(t, dpo, report.id).expect(200);
    expect(res.body).toEqual({
      legalHold: false,
      events: [
        {
          id: expect.any(String),
          legalHold: false,
          createdAt: expect.any(String),
          actor: { id: dpo.id, name: expect.any(String) },
          justification: 'Segundo motivo.',
        },
        expect.objectContaining({ legalHold: true, justification: 'Primeiro motivo.' }),
      ],
    });
    const viewed = (await actions(t, 'LEGAL_HOLD_VIEWED')).filter((r) => r.resource_id === report.id);
    expect(viewed).toEqual([expect.objectContaining({ actor_user_id: dpo.id, metadata: { count: 2 } })]);
  });

  it('caixa e detalhe mostram o selo a quem está no escopo (sem a justificativa)', async () => {
    const report = await closedReport(t, 10);
    await putHold(t, dpo, report.id, { legalHold: true, justification: JUSTIFICATION }).expect(200);
    const detail = await request(t.app.getHttpServer())
      .get(`${ADMIN_REPORTS}/${report.id}`)
      .set('Cookie', manager.cookie)
      .expect(200);
    expect(detail.body.legalHold).toBe(true);
    expect(JSON.stringify(detail.body)).not.toContain('Processo judicial');
    let found: { legalHold: boolean } | undefined;
    let after: string | null | undefined;
    do {
      const page = await request(t.app.getHttpServer())
        .get(`${ADMIN_REPORTS}?limit=100${after ? `&after=${after}` : ''}`)
        .set('Cookie', manager.cookie)
        .expect(200);
      found ??= (page.body.items as Array<{ id: string; legalHold: boolean }>).find((i) => i.id === report.id);
      after = page.body.nextCursor as string | null;
    } while (!found && after);
    expect(found?.legalHold).toBe(true);
  });
});
