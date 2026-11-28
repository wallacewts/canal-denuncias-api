import request from 'supertest';
import { CaseTransitionFixtureModule } from '../support/fixtures/case-transition-fixture.module.js';
import {
  auditFor,
  caseReport,
  createCaseApp,
  DAY,
  historyRows,
  reportRow,
  settingsSnapshot,
  type CaseApp,
} from './support.js';

const URL = '/api/public/v1/case-fixture/reporter-transition';

/**
 * Transição interna com ator denunciante (FR-006, research R10, T015b): a MSG-01 aplicará a volta de
 * `AWAITING_REPORTER` quando o denunciante responder. Histórico `REPORTER` sem usuário, prazo da equipe pela retomada
 * (D23) e trilha com ator denunciante, sem IP nem user-agent; qualquer outra transição com esse ator é recusada.
 */
describe('CaseTransitions.apply com ator denunciante (e2e)', () => {
  let t: CaseApp;

  beforeAll(async () => {
    t = await createCaseApp({ imports: [CaseTransitionFixtureModule] });
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('AWAITING_REPORTER → UNDER_INVESTIGATION: histórico REPORTER, prazo da retomada, trilha sem IP', async () => {
    const id = await caseReport(t, { status: 'AWAITING_REPORTER' });
    const snap = await settingsSnapshot(t);
    await request(t.app.getHttpServer())
      .post(URL)
      .set('X-Forwarded-For', '203.0.113.9')
      .set('User-Agent', 'Navegador-XQZ')
      .send({ reportId: id, from: 'AWAITING_REPORTER', to: 'UNDER_INVESTIGATION' })
      .expect(204);

    const row = await reportRow(t, id);
    expect(row.status).toBe('UNDER_INVESTIGATION');
    expect(row.reply_due_at).toBeNull();
    expect(row.due_at!.toISOString()).toBe(
      new Date(t.reportsClock.now().getTime() + snap['sla.investigationDays'] * DAY).toISOString(),
    );
    const [history] = await historyRows(t, id);
    expect(history).toMatchObject({
      from_status: 'AWAITING_REPORTER',
      to_status: 'UNDER_INVESTIGATION',
      actor_type: 'REPORTER',
      actor_user_id: null,
      justification_enc: null,
    });
    const [audit] = await auditFor(t, id, ['REPORT_STATUS_CHANGED']);
    expect(audit).toMatchObject({
      actor_type: 'REPORTER',
      actor_user_id: null,
      ip: null,
      user_agent: null,
      metadata: { from: 'AWAITING_REPORTER', to: 'UNDER_INVESTIGATION' },
    });
  });

  it('outra transição com ator denunciante: erro interno, nada gravado', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    await request(t.app.getHttpServer())
      .post(URL)
      .send({ reportId: id, from: 'UNDER_INVESTIGATION', to: 'AWAITING_REPORTER' })
      .expect(500);
    expect((await reportRow(t, id)).status).toBe('UNDER_INVESTIGATION');
    expect(await historyRows(t, id)).toEqual([]);
  });

  it('status já mudado: 409 REPORT_CHANGED (a MSG-01 trata a corrida)', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    const res = await request(t.app.getHttpServer())
      .post(URL)
      .send({ reportId: id, from: 'AWAITING_REPORTER', to: 'UNDER_INVESTIGATION' })
      .expect(409);
    expect(res.body.code).toBe('REPORT_CHANGED');
  });
});
