import { Role } from '../../src/common/enums/role.enum.js';
import { CASE_STATE_SQL, type CaseRow } from '../../src/modules/case-management/case-state.js';
import { CASE_STATE_READER, type CaseStateReader } from '../../src/modules/case-management/case-state.reader.js';
import { blockReport } from '../support/factories.js';
import type { StaffSession } from '../users/support.js';
import {
  auditFor,
  caseReport,
  createCaseApp,
  historyRows,
  reportRow,
  session,
  teamMessage,
  transition,
  type CaseApp,
} from './support.js';

/**
 * Concorrência da transição (US1, CASE-01, research R2 e R11, D81): duas transições ao mesmo tempo, uma vence e a outra
 * recebe 409; perda de atribuição, bloqueio ou responsável entre a leitura e a gravação também dá 409, sem gravar nada.
 */
describe('Transição concorrente (e2e)', () => {
  let t: CaseApp;
  let manager: StaffSession;
  let analyst: StaffSession;
  /** SQL do teste rodado depois da leitura real do estado e antes da gravação condicionada (uma vez). */
  let afterRead: (() => Promise<void>) | null = null;
  /** Troca o que a leitura devolve (uma vez): simula um estado lido que já não vale na gravação. */
  let patchRow: ((row: CaseRow) => CaseRow) | null = null;

  const reader: CaseStateReader = {
    async read(id: string): Promise<CaseRow | null> {
      const [row] = (await t.ds.query(CASE_STATE_SQL, [id])) as CaseRow[];
      const hook = afterRead;
      afterRead = null;
      if (hook) await hook();
      const patch = patchRow;
      patchRow = null;
      return row && patch ? patch(row) : (row ?? null);
    },
  };

  beforeAll(async () => {
    t = await createCaseApp({ overrides: [{ provide: CASE_STATE_READER, useValue: reader }] });
    manager = await session(t, Role.COMPLIANCE_MANAGER);
    analyst = await session(t, Role.ANALYST);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('duas transições simultâneas a partir do mesmo status: uma 200, outra 409 REPORT_CHANGED (20 vezes)', async () => {
    for (let i = 0; i < 20; i++) {
      const id = await caseReport(t, { status: 'IN_TRIAGE', assignedToId: analyst.id });
      const responses = await Promise.all([
        transition(t, manager, id, { to: 'UNDER_INVESTIGATION', from: 'IN_TRIAGE' }),
        transition(t, manager, id, { to: 'INVALID', from: 'IN_TRIAGE', justification: 'Corrida' }),
      ]);
      const statuses = responses.map((r) => r.status).sort((a, b) => a - b);
      expect(statuses, `rodada ${i}`).toEqual([200, 409]);
      expect(responses.find((r) => r.status === 409)!.body.code).toBe('REPORT_CHANGED');
      expect(await historyRows(t, id)).toHaveLength(1);
      expect(await auditFor(t, id, ['REPORT_STATUS_CHANGED'])).toHaveLength(1);
    }
  });

  it('sem from: a perdedora recebe 409 (REPORT_CHANGED ou INVALID_TRANSITION), nunca duas aplicadas', async () => {
    for (let i = 0; i < 10; i++) {
      const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
      await teamMessage(t, id, analyst.id);
      const responses = await Promise.all([
        transition(t, analyst, id, { to: 'AWAITING_REPORTER' }),
        transition(t, manager, id, { to: 'AWAITING_REPORTER' }),
      ]);
      expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
      expect(['REPORT_CHANGED', 'INVALID_TRANSITION']).toContain(responses.find((r) => r.status === 409)!.body.code);
      expect(await historyRows(t, id)).toHaveLength(1);
    }
  });

  it('Analista desatribuída entre a leitura e a gravação: 409, nada gravado', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await teamMessage(t, id, analyst.id);
    afterRead = async () => {
      await t.ds.query(`UPDATE report_assignments SET released_at = now(), released_by_id = $2 WHERE report_id = $1`, [
        id,
        manager.id,
      ]);
      await t.ds.query(`UPDATE reports SET assigned_to_id = NULL WHERE id = $1`, [id]);
    };
    expect((await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(409)).body.code).toBe(
      'REPORT_CHANGED',
    );
    expect((await reportRow(t, id)).status).toBe('UNDER_INVESTIGATION');
    expect(await historyRows(t, id)).toEqual([]);
    expect(await auditFor(t, id, ['REPORT_STATUS_CHANGED'])).toEqual([]);
  });

  it('bloqueada entre a leitura e a gravação: 409', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    await teamMessage(t, id, analyst.id);
    afterRead = async () => {
      await blockReport(t.ds, id, analyst.id, manager.id);
    };
    expect((await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(409)).body.code).toBe(
      'REPORT_CHANGED',
    );
    expect(await historyRows(t, id)).toEqual([]);
  });

  it('responsável retirada entre a leitura e o encaminhamento para investigação: 409', async () => {
    const id = await caseReport(t, { status: 'IN_TRIAGE', assignedToId: analyst.id });
    afterRead = async () => {
      await t.ds.query(`UPDATE report_assignments SET released_at = now(), released_by_id = $2 WHERE report_id = $1`, [
        id,
        manager.id,
      ]);
      await t.ds.query(`UPDATE reports SET assigned_to_id = NULL WHERE id = $1`, [id]);
    };
    expect((await transition(t, manager, id, { to: 'UNDER_INVESTIGATION' }).expect(409)).body.code).toBe(
      'REPORT_CHANGED',
    );
    expect((await reportRow(t, id)).status).toBe('IN_TRIAGE');
  });

  it('status mudado por outra pessoa entre a leitura e a gravação: 409', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    afterRead = async () => {
      await t.ds.query(
        `UPDATE reports SET status = 'AWAITING_REPORTER', due_at = NULL, reply_due_at = now() + interval '1 day'
          WHERE id = $1`,
        [id],
      );
    };
    expect(
      (
        await transition(t, analyst, id, {
          to: 'CONCLUDED',
          outcome: 'SUBSTANTIATED',
          justification: 'Concluída a partir da investigação',
        }).expect(409)
      ).body.code,
    ).toBe('REPORT_CHANGED');
    expect((await reportRow(t, id)).status).toBe('AWAITING_REPORTER');
  });

  it('exigência da mensagem também na gravação (D89): lida como atendida, sem mensagem no banco → 409', async () => {
    const id = await caseReport(t, { status: 'UNDER_INVESTIGATION', assignedToId: analyst.id });
    patchRow = (row) => ({ ...row, reporter_message: true });
    expect((await transition(t, analyst, id, { to: 'AWAITING_REPORTER' }).expect(409)).body.code).toBe(
      'REPORT_CHANGED',
    );
    expect((await reportRow(t, id)).status).toBe('UNDER_INVESTIGATION');
    expect(await historyRows(t, id)).toEqual([]);
  });
});
