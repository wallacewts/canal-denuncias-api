import request from 'supertest';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { KEY_SERVICE, type KeyService } from '../../src/infra/vault/key-service.js';
import { KeyServiceUnavailableError } from '../../src/infra/vault/key-service.errors.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { SettingsService } from '../../src/modules/catalog/settings.service.js';
import { withoutRequestId } from '../auth/support.js';
import { addStatusHistory, blockReport, createMessage } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  ADMIN_REPORTS,
  auditFor,
  caseReport,
  createCaseApp,
  DAY,
  historyRows,
  HOUR,
  openJustification,
  reportRow,
  session,
  settingsSnapshot,
  teamMessage,
  transition,
  type CaseApp,
} from './support.js';

const STATE_KEYS = [
  'allowedTransitions',
  'assignedTo',
  'closedAt',
  'dueAt',
  'id',
  'outcome',
  'overdue',
  'priority',
  'replyDueAt',
  'retentionUntil',
  'status',
].sort();

/**
 * Transições de status (US1, CASE-01, CASE-02, RET-01, research R1–R4, D80 a D83): tabela, habilidade e escopo por
 * transição, requisitos, prazos e expurgo gravados e não recalculados, histórico com justificativa cifrada e trilha.
 */
describe('POST /api/admin/v1/reports/:id/transitions (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  let otherAnalyst: StaffSession;
  let dpo: StaffSession;
  let admin: StaffSession;

  beforeAll(async () => {
    t = await createCaseApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
    otherAnalyst = await session(t, Role.ANALYST);
    dpo = await session(t, Role.DPO);
    admin = await session(t, Role.ADMIN);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('caminho completo com prazos, encerramento, expurgo, histórico e trilha', async () => {
    const id = await caseReport(t);
    const snap = await settingsSnapshot(t);
    const at = () => t.reportsClock.now().getTime();

    const triage = await transition(t, manager, id, { to: 'IN_TRIAGE', from: 'RECEIVED' }).expect(200);
    expect(Object.keys(triage.body).sort()).toEqual(STATE_KEYS);
    expect(triage.body).toMatchObject({ status: 'IN_TRIAGE', assignedTo: null, replyDueAt: null, closedAt: null });
    expect(triage.body.dueAt).toBe(new Date(at() + snap['sla.triageHours'] * HOUR).toISOString());
    expect(triage.body.allowedTransitions).toEqual([
      { to: 'UNDER_INVESTIGATION', requires: [], unmet: ['ASSIGNEE'] },
      { to: 'INVALID', requires: ['JUSTIFICATION'], unmet: [] },
    ]);
    expect(JSON.stringify(triage.body)).not.toContain('XQZ');

    await t.ds.query(`INSERT INTO report_assignments (report_id, user_id, assigned_by_id) VALUES ($1, $2, $3)`, [
      id,
      analyst.id,
      manager.id,
    ]);
    await t.ds.query(`UPDATE reports SET assigned_to_id = $2 WHERE id = $1`, [id, analyst.id]);

    t.reportsClock.advance(HOUR);
    const investigate = await transition(t, manager, id, { to: 'UNDER_INVESTIGATION' }).expect(200);
    expect(investigate.body.dueAt).toBe(new Date(at() + snap['sla.investigationDays'] * DAY).toISOString());

    t.reportsClock.advance(HOUR);
    await teamMessage(t, id, analyst.id);
    const awaiting = await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(200);
    expect(awaiting.body).toMatchObject({ status: 'AWAITING_REPORTER', dueAt: null, overdue: false });
    expect(awaiting.body.replyDueAt).toBe(new Date(at() + snap['reporter.replyDeadlineDays'] * DAY).toISOString());

    t.reportsClock.advance(DAY);
    const resumed = await transition(t, manager, id, { to: 'UNDER_INVESTIGATION' }).expect(200);
    expect(resumed.body.replyDueAt).toBeNull();
    expect(resumed.body.dueAt).toBe(new Date(at() + snap['sla.investigationDays'] * DAY).toISOString());

    t.reportsClock.advance(HOUR);
    const concluded = await transition(t, analyst, id, {
      to: 'CONCLUDED',
      outcome: 'PARTIALLY_SUBSTANTIATED',
      justification: 'Vazamento confirmado em parte XQZ',
    }).expect(200);
    const closedAt = at();
    expect(concluded.body).toMatchObject({
      status: 'CONCLUDED',
      outcome: 'PARTIALLY_SUBSTANTIATED',
      dueAt: null,
      replyDueAt: null,
      closedAt: new Date(closedAt).toISOString(),
      retentionUntil: new Date(closedAt + snap['retention.substantiatedDays'] * DAY).toISOString(),
    });
    expect(JSON.stringify(concluded.body)).not.toContain('XQZ');

    // D65: mudar os parâmetros não mexe no que foi gravado; arquivar mantém desfecho, encerramento e expurgo.
    await t.ds.query(`UPDATE settings SET value = '3650'::jsonb WHERE key = 'retention.substantiatedDays'`);
    t.app.get(SettingsService).invalidate();
    t.reportsClock.advance(DAY);
    const archived = await transition(t, manager, id, { to: 'ARCHIVED' }).expect(200);
    expect(archived.body).toMatchObject({
      status: 'ARCHIVED',
      outcome: 'PARTIALLY_SUBSTANTIATED',
      closedAt: concluded.body.closedAt,
      retentionUntil: concluded.body.retentionUntil,
      allowedTransitions: [],
    });
    await t.ds.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'retention.substantiatedDays'`, [
      JSON.stringify(snap['retention.substantiatedDays']),
    ]);
    t.app.get(SettingsService).invalidate();

    const history = await historyRows(t, id);
    expect(history.map((h) => [h.from_status, h.to_status, h.actor_type])).toEqual([
      ['RECEIVED', 'IN_TRIAGE', 'STAFF'],
      ['IN_TRIAGE', 'UNDER_INVESTIGATION', 'STAFF'],
      ['UNDER_INVESTIGATION', 'AWAITING_REPORTER', 'STAFF'],
      ['AWAITING_REPORTER', 'UNDER_INVESTIGATION', 'STAFF'],
      ['UNDER_INVESTIGATION', 'CONCLUDED', 'STAFF'],
      ['CONCLUDED', 'ARCHIVED', 'STAFF'],
    ]);
    expect(history.map((h) => h.actor_user_id)).toEqual([
      manager.id,
      manager.id,
      analyst.id,
      manager.id,
      analyst.id,
      manager.id,
    ]);
    const conclusion = history[4];
    expect(conclusion.outcome).toBe('PARTIALLY_SUBSTANTIATED');
    expect(conclusion.justification_enc!.includes(Buffer.from('XQZ'))).toBe(false);
    expect(await openJustification(t, id, conclusion.id, conclusion.justification_enc!)).toBe(
      'Vazamento confirmado em parte XQZ',
    );
    expect(history[0].justification_enc).toBeNull();

    const audits = await auditFor(t, id, ['REPORT_STATUS_CHANGED']);
    expect(audits.map((a) => a.metadata)).toEqual([
      { from: 'RECEIVED', to: 'IN_TRIAGE' },
      { from: 'IN_TRIAGE', to: 'UNDER_INVESTIGATION' },
      { from: 'UNDER_INVESTIGATION', to: 'AWAITING_REPORTER' },
      { from: 'AWAITING_REPORTER', to: 'UNDER_INVESTIGATION' },
      { from: 'UNDER_INVESTIGATION', to: 'CONCLUDED', outcome: 'PARTIALLY_SUBSTANTIATED' },
      { from: 'CONCLUDED', to: 'ARCHIVED' },
    ]);
    expect(audits.every((a) => a.actor_type === 'STAFF' && a.resource_type === 'report')).toBe(true);
  });

  it('invalidação: justificativa obrigatória, expurgo pela invalidação, sem desfecho', async () => {
    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    const snap = await settingsSnapshot(t);
    const res = await transition(t, manager, id, { to: 'INVALID', justification: 'Fora do escopo do canal' }).expect(
      200,
    );
    const closedAt = t.reportsClock.now().getTime();
    expect(res.body).toMatchObject({
      status: 'INVALID',
      outcome: null,
      retentionUntil: new Date(closedAt + snap['retention.invalidDays'] * DAY).toISOString(),
    });
    expect(res.body.allowedTransitions).toEqual([{ to: 'ARCHIVED', requires: [], unmet: [] }]);
  });

  it('transição fora da tabela: 409 INVALID_TRANSITION sem gravar nada', async () => {
    const cases: Array<[string, string]> = [
      ['RECEIVED', 'UNDER_INVESTIGATION'],
      ['RECEIVED', 'RECEIVED'],
      ['IN_TRIAGE', 'RECEIVED'],
      ['UNDER_INVESTIGATION', 'INVALID'],
      ['ARCHIVED', 'CONCLUDED'],
      ['CONCLUDED', 'UNDER_INVESTIGATION'],
    ];
    for (const [from, to] of cases) {
      const id = await caseReport(t, { status: from, assignedToId: analyst.id });
      const res = await transition(t, manager, id, { to, outcome: 'SUBSTANTIATED', justification: 'x' }).expect(409);
      expect(res.body).toMatchObject({ code: 'INVALID_TRANSITION', details: { from, to } });
      expect((await reportRow(t, id)).status).toBe(from);
      expect(await historyRows(t, id)).toEqual([]);
    }
  });

  it('requisitos do pedido e do estado: 400 com o código do motivo', async () => {
    const triage = await caseReport(t, { status: 'IN_TRIAGE' });
    const working = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const expectCode = async (who: StaffSession, id: string, body: object, code: string) =>
      expect((await transition(t, who, id, body).expect(400)).body.code).toBe(code);

    await expectCode(manager, triage, { to: 'UNDER_INVESTIGATION' }, 'ASSIGNEE_REQUIRED');
    await expectCode(manager, triage, { to: 'INVALID' }, 'JUSTIFICATION_REQUIRED');
    await expectCode(
      manager,
      triage,
      { to: 'INVALID', outcome: 'SUBSTANTIATED', justification: 'x' },
      'OUTCOME_NOT_ALLOWED',
    );
    await expectCode(analyst, working, { to: 'CONCLUDED', justification: 'Sem desfecho' }, 'OUTCOME_REQUIRED');
    await expectCode(analyst, working, { to: 'CONCLUDED', outcome: 'SUBSTANTIATED' }, 'JUSTIFICATION_REQUIRED');
    await expectCode(analyst, working, { to: 'AWAITING_REPORTER', outcome: 'SUBSTANTIATED' }, 'OUTCOME_NOT_ALLOWED');
    expect((await reportRow(t, triage)).status).toBe('IN_TRIAGE');
    expect((await reportRow(t, working)).status).toBe('UNDER_INVESTIGATION');
  });

  it('aguardar o denunciante exige mensagem da equipe depois da última entrada em investigação (D82, D89)', async () => {
    const awaitingOf = (body: { allowedTransitions: Array<{ to: string; unmet: string[] }> }) =>
      body.allowedTransitions.find((tr) => tr.to === 'AWAITING_REPORTER')!;
    const detail = async (who: StaffSession, id: string) =>
      (await request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${id}`).set('Cookie', who.cookie).expect(200)).body;

    // Sem mensagem: 400, nada gravado; detalhe e estado do caso mostram a falta.
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const refused = await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(400);
    expect(refused.body.code).toBe('REPORTER_MESSAGE_REQUIRED');
    expect((await reportRow(t, id)).status).toBe('UNDER_INVESTIGATION');
    expect(await historyRows(t, id)).toEqual([]);
    expect(awaitingOf(await detail(analyst, id)).unmet).toEqual(['REPORTER_MESSAGE']);
    const priority = await request(t.app.getHttpServer())
      .put(`${ADMIN_REPORTS}/${id}/priority`)
      .set('Cookie', manager.cookie)
      .send({ priority: 'HIGH' })
      .expect(200);
    expect(awaitingOf(priority.body).unmet).toEqual(['REPORTER_MESSAGE']);

    // Mensagem do denunciante não conta.
    await createMessage(t.ds, { reportId: id, authorType: 'REPORTER', createdAt: t.reportsClock.now() });
    await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(400);

    // Sem histórico de investigação: qualquer mensagem da equipe vale.
    await createMessage(t.ds, {
      reportId: id,
      authorType: 'STAFF',
      authorUserId: manager.id,
      createdAt: new Date('2020-01-01T00:00:00.000Z'),
    });
    expect(awaitingOf(await detail(analyst, id)).unmet).toEqual([]);
    const accepted = await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(200);
    expect(accepted.body.status).toBe('AWAITING_REPORTER');

    // Com entrada em investigação: só a mensagem posterior conta (a anterior à volta não vale de novo).
    const again = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const entry = t.reportsClock.now();
    await addStatusHistory(t.ds, again, [{ from: 'AWAITING_REPORTER', to: 'UNDER_INVESTIGATION', at: entry }]);
    await createMessage(t.ds, {
      reportId: again,
      authorType: 'STAFF',
      authorUserId: analyst.id,
      createdAt: new Date(entry.getTime() - HOUR),
    });
    await createMessage(t.ds, { reportId: again, authorType: 'STAFF', authorUserId: analyst.id, createdAt: entry });
    expect((await transition(t, analyst, again, { to: 'AWAITING_REPORTER' }).expect(400)).body.code).toBe(
      'REPORTER_MESSAGE_REQUIRED',
    );
    await createMessage(t.ds, {
      reportId: again,
      authorType: 'STAFF',
      authorUserId: analyst.id,
      createdAt: new Date(entry.getTime() + 1),
    });
    expect(awaitingOf(await detail(analyst, again)).unmet).toEqual([]);
    await transition(t, analyst, again, { to: 'AWAITING_REPORTER' }).expect(200);
  });

  it('validação do corpo: 400 sem eco (campo a mais, enum, texto vazio, só espaços ou longo)', async () => {
    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    for (const body of [
      { to: 'INVALID', justification: 'ok', extra: 'XQZ' },
      { to: 'XQZ' },
      { to: 'INVALID', justification: '' },
      { to: 'INVALID', justification: '   ' },
      { to: 'INVALID', justification: 'x'.repeat(2001) },
      { to: 'INVALID', justification: 'ok', from: 'XQZ' },
      {},
    ]) {
      const res = await transition(t, manager, id, body).expect(400);
      expect(JSON.stringify(res.body)).not.toContain('XQZ');
    }
  });

  it('habilidade e escopo: 403 sem a habilidade da transição; 404 fora do escopo ou bloqueado', async () => {
    const received = await caseReport(t, { assignedToId: analyst.id });
    await transition(t, analyst, received, { to: 'IN_TRIAGE' }).expect(403);
    await transition(t, dpo, received, { to: 'IN_TRIAGE' }).expect(403);
    await transition(t, admin, received, { to: 'IN_TRIAGE' }).expect(403);
    const concluded = await caseReport(t, { status: 'CONCLUDED', assignedToId: analyst.id });
    await transition(t, analyst, concluded, { to: 'ARCHIVED' }).expect(403);

    const working = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    const notFound = await transition(t, otherAnalyst, working, { to: 'AWAITING_REPORTER' }).expect(404);
    await blockReport(t.ds, working, manager.id);
    const blocked = await transition(t, manager, working, { to: 'AWAITING_REPORTER' }).expect(404);
    expect(withoutRequestId(blocked.body)).toEqual(withoutRequestId(notFound.body));
    expect((await reportRow(t, working)).status).toBe('UNDER_INVESTIGATION');
  });

  it('from diferente do atual: 409 REPORT_CHANGED, mesmo que a transição fosse válida', async () => {
    const id = await caseReport(t, { status: 'AWAITING_REPORTER', assignedToId: analyst.id });
    const res = await transition(t, analyst, id, {
      to: 'CONCLUDED',
      outcome: 'UNSUBSTANTIATED',
      justification: 'Pensada a partir da investigação',
      from: 'UNDER_INVESTIGATION',
    }).expect(409);
    expect(res.body.code).toBe('REPORT_CHANGED');
    expect((await reportRow(t, id)).status).toBe('AWAITING_REPORTER');
  });

  it('expurgada com justificativa: 410; cofre indisponível: 503 sem gravar; trilha falhando desfaz tudo', async () => {
    const shredded = await caseReport(t, { status: 'IN_TRIAGE' });
    await t.ds.query(`UPDATE reports SET shredded_at = now() WHERE id = $1`, [shredded]);
    expect((await transition(t, manager, shredded, { to: 'INVALID', justification: 'x' }).expect(410)).body.code).toBe(
      'REPORT_SHREDDED',
    );

    const id = await caseReport(t, { status: 'IN_TRIAGE' });
    const keys = t.app.get<KeyService>(KEY_SERVICE);
    vi.spyOn(keys, 'decryptDataKey').mockRejectedValueOnce(new KeyServiceUnavailableError('unreachable'));
    await transition(t, manager, id, { to: 'INVALID', justification: 'Cofre fora XQZ' }).expect(503);
    expect((await reportRow(t, id)).status).toBe('IN_TRIAGE');

    vi.spyOn(t.app.get(AuditService), 'record').mockRejectedValueOnce(new Error('falha forçada da trilha'));
    await transition(t, manager, id, { to: 'INVALID', justification: 'Trilha fora XQZ' }).expect(500);
    expect((await reportRow(t, id)).status).toBe('IN_TRIAGE');
    expect(await historyRows(t, id)).toEqual([]);
  });

  it('o detalhe traz replyDueAt, retentionUntil e as transições da pessoa; o DPO recebe lista vazia', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await teamMessage(t, id, analyst.id);
    const get = (who: StaffSession) =>
      request(t.app.getHttpServer()).get(`${ADMIN_REPORTS}/${id}`).set('Cookie', who.cookie).expect(200);
    expect((await get(analyst)).body).toMatchObject({
      replyDueAt: null,
      retentionUntil: null,
      allowedTransitions: [
        { to: 'AWAITING_REPORTER', requires: [], unmet: [] },
        { to: 'CONCLUDED', requires: ['OUTCOME', 'JUSTIFICATION'], unmet: [] },
      ],
    });
    expect((await get(dpo)).body.allowedTransitions).toEqual([]);
    await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(200);
    const awaiting = (await get(manager)).body;
    expect(awaiting.replyDueAt).toEqual(expect.any(String));
    expect(awaiting.allowedTransitions.map((x: { to: string }) => x.to)).toEqual(['UNDER_INVESTIGATION', 'CONCLUDED']);
  });

  it('o andamento público (feature 010) reflete a transição', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await teamMessage(t, id, analyst.id);
    await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(200);
    const row = await reportRow(t, id);
    expect(row.reply_due_at).not.toBeNull();
    const [{ to_status }] = (await t.ds.query(
      `SELECT to_status::text FROM report_status_history WHERE report_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [id],
    )) as Array<{ to_status: string }>;
    expect(to_status).toBe('AWAITING_REPORTER');
  });
});
