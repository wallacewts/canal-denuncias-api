import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { CLOSED_STATUSES, OPEN_STATUSES, transitionRule, transitionsFrom } from './report-state-machine.js';

const S = ReportStatus;
const ALL = Object.values(ReportStatus);

/** Tabela esperada (CASE-01, research R1, D80, D82): de → para → [habilidade, requisitos, pré-condições]. */
const EXPECTED: Record<string, [string, string[], string[]]> = {
  'RECEIVED>IN_TRIAGE': ['reports.triage', [], []],
  'IN_TRIAGE>UNDER_INVESTIGATION': ['reports.triage', [], ['ASSIGNEE']],
  'IN_TRIAGE>INVALID': ['reports.triage', ['JUSTIFICATION'], []],
  // D82: sem exigir mensagem até a MSG-03.
  // D89: a MSG-03 passou a exigir mensagem da equipe depois da última entrada em investigação.
  'UNDER_INVESTIGATION>AWAITING_REPORTER': ['reports.treat', [], ['REPORTER_MESSAGE']],
  'AWAITING_REPORTER>UNDER_INVESTIGATION': ['reports.treat', [], []],
  'UNDER_INVESTIGATION>CONCLUDED': ['reports.treat', ['OUTCOME', 'JUSTIFICATION'], []],
  'AWAITING_REPORTER>CONCLUDED': ['reports.treat', ['OUTCOME', 'JUSTIFICATION'], []],
  'CONCLUDED>ARCHIVED': ['reports.triage', [], []],
  'INVALID>ARCHIVED': ['reports.triage', [], []],
};

describe('máquina de estados (CASE-01)', () => {
  it('os 49 pares: só os da tabela são aceitos, com habilidade, requisitos e pré-condições', () => {
    let accepted = 0;
    for (const from of ALL) {
      for (const to of ALL) {
        const rule = transitionRule(from, to);
        const expected = EXPECTED[`${from}>${to}`];
        if (!expected) {
          expect(rule, `${from} → ${to}`).toBeNull();
          continue;
        }
        accepted++;
        expect(rule, `${from} → ${to}`).not.toBeNull();
        expect(rule!.ability).toBe(expected[0]);
        expect([...rule!.requires].sort()).toEqual([...expected[1]].sort());
        expect([...rule!.preconditions]).toEqual(expected[2]);
      }
    }
    expect(accepted).toBe(9);
  });

  it('só a volta de AWAITING_REPORTER pode ser feita pelo denunciante (MSG-01)', () => {
    for (const from of ALL) {
      for (const to of ALL) {
        const rule = transitionRule(from, to);
        if (rule)
          expect(rule.reporterAllowed, `${from} → ${to}`).toBe(
            from === S.AWAITING_REPORTER && to === S.UNDER_INVESTIGATION,
          );
      }
    }
  });

  it('transitionsFrom devolve as regras do status, na ordem da tabela', () => {
    expect(transitionsFrom(S.IN_TRIAGE).map((r) => r.to)).toEqual([S.UNDER_INVESTIGATION, S.INVALID]);
    expect(transitionsFrom(S.UNDER_INVESTIGATION).map((r) => r.to)).toEqual([S.AWAITING_REPORTER, S.CONCLUDED]);
    expect(transitionsFrom(S.AWAITING_REPORTER).map((r) => r.to)).toEqual([S.UNDER_INVESTIGATION, S.CONCLUDED]);
    expect(transitionsFrom(S.ARCHIVED)).toEqual([]);
  });

  it('status abertos e encerrados formam uma partição dos 7', () => {
    expect([...OPEN_STATUSES, ...CLOSED_STATUSES].sort()).toEqual([...ALL].sort());
    expect(CLOSED_STATUSES).toEqual([S.CONCLUDED, S.INVALID, S.ARCHIVED]);
  });
});
