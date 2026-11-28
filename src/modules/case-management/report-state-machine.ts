import { ReportStatus } from '../../common/enums/report-status.enum.js';

/** O que o pedido de transição precisa trazer. */
export type TransitionRequirement = 'JUSTIFICATION' | 'OUTCOME';
/** O que o estado da denúncia precisa ter (D82, D89: `REPORTER_MESSAGE` desde a MSG-03). */
export type TransitionPrecondition = 'ASSIGNEE' | 'REPORTER_MESSAGE';
export type TransitionAbility = 'reports.triage' | 'reports.treat';

export interface TransitionRule {
  readonly from: ReportStatus;
  readonly to: ReportStatus;
  /** Habilidade que a pessoa da equipe precisa exercer sobre a denúncia (D80). */
  readonly ability: TransitionAbility;
  readonly requires: readonly TransitionRequirement[];
  readonly preconditions: readonly TransitionPrecondition[];
  /** A MSG-01 aplica com ator denunciante, sem habilidade (só a volta de `AWAITING_REPORTER`). */
  readonly reporterAllowed: boolean;
}

const S = ReportStatus;
const rule = (
  from: ReportStatus,
  to: ReportStatus,
  ability: TransitionAbility,
  requires: TransitionRequirement[] = [],
  preconditions: TransitionPrecondition[] = [],
  reporterAllowed = false,
): TransitionRule => Object.freeze({ from, to, ability, requires, preconditions, reporterAllowed });

/**
 * Tabela de transições da denúncia (CASE-01, research R1, D80): única fonte para validar pedidos, montar as transições
 * possíveis do detalhe e a gravação condicionada. Função pura: sem banco, sem relógio. A Gestora também retoma de
 * `AWAITING_REPORTER` (a habilidade `reports.treat` a inclui); `AWAITING_REPORTER` exige mensagem da equipe depois da
 * última entrada em investigação (D82, D89).
 */
const RULES: readonly TransitionRule[] = Object.freeze([
  rule(S.RECEIVED, S.IN_TRIAGE, 'reports.triage'),
  rule(S.IN_TRIAGE, S.UNDER_INVESTIGATION, 'reports.triage', [], ['ASSIGNEE']),
  rule(S.IN_TRIAGE, S.INVALID, 'reports.triage', ['JUSTIFICATION']),
  rule(S.UNDER_INVESTIGATION, S.AWAITING_REPORTER, 'reports.treat', [], ['REPORTER_MESSAGE']),
  rule(S.AWAITING_REPORTER, S.UNDER_INVESTIGATION, 'reports.treat', [], [], true),
  rule(S.UNDER_INVESTIGATION, S.CONCLUDED, 'reports.treat', ['OUTCOME', 'JUSTIFICATION']),
  rule(S.AWAITING_REPORTER, S.CONCLUDED, 'reports.treat', ['OUTCOME', 'JUSTIFICATION']),
  rule(S.CONCLUDED, S.ARCHIVED, 'reports.triage'),
  rule(S.INVALID, S.ARCHIVED, 'reports.triage'),
]);

/** Status em que a denúncia está aberta (atribuição e prioridade permitidas). */
export const OPEN_STATUSES: readonly ReportStatus[] = Object.freeze([
  S.RECEIVED,
  S.IN_TRIAGE,
  S.UNDER_INVESTIGATION,
  S.AWAITING_REPORTER,
]);
/** Status encerrados: `closed_at` e `retention_until` obrigatórios (D83). */
export const CLOSED_STATUSES: readonly ReportStatus[] = Object.freeze([S.CONCLUDED, S.INVALID, S.ARCHIVED]);

export function isOpen(status: ReportStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

export function transitionRule(from: ReportStatus, to: ReportStatus): TransitionRule | null {
  return RULES.find((r) => r.from === from && r.to === to) ?? null;
}

export function transitionsFrom(from: ReportStatus): TransitionRule[] {
  return RULES.filter((r) => r.from === from);
}
