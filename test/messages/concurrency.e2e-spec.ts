import { Role } from '../../src/common/enums/role.enum.js';
import { caseReport, historyRows, reportRow, session, transition, type CaseApp } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import { createMessagesApp, messageRows, reporterToken, sendAsReporter, sendAsStaff } from './support.js';

const RUNS = 20;

/**
 * Concorrência das mensagens com as transições (US1, SC-002, research R1, D88): a denúncia travada serializa o envio do
 * denunciante com a transição da equipe; nunca mensagem do denunciante numa denúncia já encerrada, nunca duas voltas.
 */
describe('Mensagens × transições (e2e)', () => {
  let t: CaseApp;
  let analyst: StaffSession;

  beforeAll(async () => {
    t = await createMessagesApp();
    analyst = await session(t, Role.ANALYST);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it(`resposta do denunciante × conclusão pela equipe (${RUNS}×): sempre um resultado coerente`, async () => {
    const outcomes = { message: 0, concluded: 0 };
    for (let i = 0; i < RUNS; i++) {
      const id = await caseReport(t, { status: 'AWAITING_REPORTER', assignedToId: analyst.id });
      const token = await reporterToken(t, id);
      const [sent, concluded] = await Promise.all([
        sendAsReporter(t, token, { body: `Resposta ${i}` }),
        transition(t, analyst, id, {
          to: 'CONCLUDED',
          outcome: 'SUBSTANTIATED',
          justification: 'Concluída na corrida',
        }),
      ]);
      const row = await reportRow(t, id);
      const messages = await messageRows(t, id);
      const history = await historyRows(t, id);
      if (sent.status === 201) {
        outcomes.message++;
        expect(concluded.status).toBe(409);
        expect(concluded.body.code).toBe('REPORT_CHANGED');
        expect(row.status).toBe('UNDER_INVESTIGATION');
        expect(messages).toHaveLength(1);
        expect(history.map((h) => h.to_status)).toEqual(['UNDER_INVESTIGATION']);
      } else {
        outcomes.concluded++;
        expect(sent.status).toBe(409);
        expect(sent.body.code).toBe('REPORT_CLOSED');
        expect(concluded.status).toBe(200);
        expect(row.status).toBe('CONCLUDED');
        expect(messages).toHaveLength(0);
        expect(history.map((h) => h.to_status)).toEqual(['CONCLUDED']);
      }
    }
    expect(outcomes.message + outcomes.concluded).toBe(RUNS);
  }, 120_000);

  it(`duas respostas simultâneas em AWAITING_REPORTER (${RUNS}×): duas mensagens e uma só volta`, async () => {
    for (let i = 0; i < RUNS; i++) {
      const id = await caseReport(t, { status: 'AWAITING_REPORTER' });
      const token = await reporterToken(t, id);
      const results = await Promise.all([
        sendAsReporter(t, token, { body: `Primeira ${i}` }),
        sendAsReporter(t, token, { body: `Segunda ${i}` }),
      ]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect(await messageRows(t, id)).toHaveLength(2);
      expect((await historyRows(t, id)).map((h) => h.to_status)).toEqual(['UNDER_INVESTIGATION']);
      const [{ count }] = (await t.ds.query(
        `SELECT count(*)::int AS count FROM audit_logs WHERE action = 'REPORT_STATUS_CHANGED' AND resource_id = $1`,
        [id],
      )) as Array<{ count: number }>;
      expect(count).toBe(1);
    }
  }, 120_000);

  it(`mensagem da equipe × pedido de AWAITING_REPORTER (${RUNS}×): nunca aceito sem mensagem`, async () => {
    for (let i = 0; i < RUNS; i++) {
      const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
      t.reportsClock.advance(1000);
      const [sent, awaited] = await Promise.all([
        sendAsStaff(t, analyst, id, { body: `Pergunta ${i}` }),
        transition(t, analyst, id, { to: 'AWAITING_REPORTER' }),
      ]);
      expect(sent.status).toBe(201);
      if (awaited.status === 200) {
        expect((await reportRow(t, id)).status).toBe('AWAITING_REPORTER');
        expect(await messageRows(t, id)).toHaveLength(1);
      } else {
        expect([400, 409]).toContain(awaited.status);
        expect(['REPORTER_MESSAGE_REQUIRED', 'REPORT_CHANGED']).toContain(awaited.body.code);
        expect((await reportRow(t, id)).status).toBe('UNDER_INVESTIGATION');
      }
    }
  }, 120_000);
});
