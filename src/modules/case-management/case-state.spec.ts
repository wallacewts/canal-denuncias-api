import { Role } from '../../common/enums/role.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { allowedTransitions, toCaseState, type CaseRow } from './case-state.js';

const { COMPLIANCE_MANAGER: MANAGER, ANALYST, DPO, ADMIN } = Role;
const S = ReportStatus;
const ME = '01900000-0000-7000-8000-00000000000a';
const OTHER = '01900000-0000-7000-8000-00000000000b';
const NOW = new Date('2026-11-28T12:00:00.000Z');
const user = (...roles: Role[]) => ({ id: ME, roles });
const row = (overrides: Partial<CaseRow> = {}): CaseRow => ({
  id: '01900000-0000-7000-8000-0000000000f1',
  status: S.RECEIVED,
  outcome: null,
  priority: null,
  assigned_to_id: null,
  assignee_name: null,
  due_at: null,
  reply_due_at: null,
  closed_at: null,
  retention_until: null,
  reporter_message: false,
  ...overrides,
});
const targets = (list: ReturnType<typeof allowedTransitions>) => list.map((t) => t.to);

/** Transições possíveis para quem pede (research R7, D86): habilidade e escopo da pessoa sobre a denúncia. */
describe('allowedTransitions', () => {
  it('Gestora: triagem e tratamento em qualquer denúncia', () => {
    expect(targets(allowedTransitions(user(MANAGER), row()))).toEqual([S.IN_TRIAGE]);
    expect(allowedTransitions(user(MANAGER), row({ status: S.IN_TRIAGE }))).toEqual([
      { to: S.UNDER_INVESTIGATION, requires: [], unmet: ['ASSIGNEE'] },
      { to: S.INVALID, requires: ['JUSTIFICATION'], unmet: [] },
    ]);
    expect(allowedTransitions(user(MANAGER), row({ status: S.IN_TRIAGE, assigned_to_id: OTHER }))[0].unmet).toEqual([]);
    expect(allowedTransitions(user(MANAGER), row({ status: S.AWAITING_REPORTER, assigned_to_id: OTHER }))).toEqual([
      { to: S.UNDER_INVESTIGATION, requires: [], unmet: [] },
      { to: S.CONCLUDED, requires: ['OUTCOME', 'JUSTIFICATION'], unmet: [] },
    ]);
    expect(targets(allowedTransitions(user(MANAGER), row({ status: S.INVALID })))).toEqual([S.ARCHIVED]);
    expect(allowedTransitions(user(MANAGER), row({ status: S.ARCHIVED }))).toEqual([]);
  });

  it('Analista atribuída: só as de tratamento; não atribuída ou em triagem: nenhuma', () => {
    const mine = row({ status: S.UNDER_INVESTIGATION, assigned_to_id: ME });
    expect(targets(allowedTransitions(user(ANALYST), mine))).toEqual([S.AWAITING_REPORTER, S.CONCLUDED]);
    expect(allowedTransitions(user(ANALYST), { ...mine, assigned_to_id: OTHER })).toEqual([]);
    expect(allowedTransitions(user(ANALYST), row({ status: S.IN_TRIAGE, assigned_to_id: ME }))).toEqual([]);
    expect(allowedTransitions(user(ANALYST), row({ status: S.CONCLUDED, assigned_to_id: ME }))).toEqual([]);
  });

  it('DPO e Administrador sem perfil de tratamento: lista vazia', () => {
    for (const status of Object.values(S)) {
      expect(allowedTransitions(user(DPO), row({ status, assigned_to_id: ME })), status).toEqual([]);
      expect(allowedTransitions(user(ADMIN), row({ status })), status).toEqual([]);
    }
  });

  it('aguardar o denunciante exige mensagem da equipe (D89): unmet REPORTER_MESSAGE até existir', () => {
    const investigating = row({ status: S.UNDER_INVESTIGATION, assigned_to_id: ME });
    expect(allowedTransitions(user(ANALYST), investigating)[0]).toEqual({
      to: S.AWAITING_REPORTER,
      requires: [],
      unmet: ['REPORTER_MESSAGE'],
    });
    expect(allowedTransitions(user(ANALYST), { ...investigating, reporter_message: true })[0].unmet).toEqual([]);
    // Independentes: a falta de mensagem não afeta a triagem nem a conclusão.
    expect(allowedTransitions(user(MANAGER), row({ status: S.IN_TRIAGE }))[0].unmet).toEqual(['ASSIGNEE']);
    expect(allowedTransitions(user(ANALYST), investigating)[1].unmet).toEqual([]);
  });

  it('bloqueio por conflito: nenhuma, mesmo para a Gestora', () => {
    expect(allowedTransitions(user(MANAGER), row(), true)).toEqual([]);
  });
});

describe('toCaseState', () => {
  it('datas em ISO, vencimento pelo instante informado e transições da pessoa', () => {
    const due = new Date(NOW.getTime() - 1_000);
    const state = toCaseState(
      row({ status: S.IN_TRIAGE, assigned_to_id: OTHER, assignee_name: 'Bia', due_at: due, priority: 'HIGH' as never }),
      user(MANAGER),
      NOW,
    );
    expect(state).toEqual({
      id: '01900000-0000-7000-8000-0000000000f1',
      status: S.IN_TRIAGE,
      outcome: null,
      priority: 'HIGH',
      assignedTo: { id: OTHER, name: 'Bia' },
      dueAt: due.toISOString(),
      replyDueAt: null,
      overdue: true,
      closedAt: null,
      retentionUntil: null,
      allowedTransitions: [
        { to: S.UNDER_INVESTIGATION, requires: [], unmet: [] },
        { to: S.INVALID, requires: ['JUSTIFICATION'], unmet: [] },
      ],
    });
  });
});
