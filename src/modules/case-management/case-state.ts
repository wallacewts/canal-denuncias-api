import type { Priority } from '../../common/enums/priority.enum.js';
import type { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import type { ReportStatus } from '../../common/enums/report-status.enum.js';
import type { Role } from '../../common/enums/role.enum.js';
import { allowsReport, reportScope, type ReportAccessFacts } from '../access-control/report-scope.js';
import type { CaseTransition, ReportCaseState } from './case.responses.js';
import { transitionsFrom, type TransitionPrecondition } from './report-state-machine.js';

/**
 * Estado do caso (research R7, D86): só funções puras e o SQL das colunas, sem provider nem import de módulo Nest,
 * para o detalhe (`ReportsQueryService`) e os serviços do caso usarem sem ciclo entre módulos (M1 do analyze).
 */

/** Linha do estado do caso, em bruto. Nunca conteúdo nem material de chave. */
export interface CaseRow {
  id: string;
  status: ReportStatus;
  outcome: ReportOutcome | null;
  priority: Priority | null;
  assigned_to_id: string | null;
  assignee_name: string | null;
  due_at: Date | null;
  reply_due_at: Date | null;
  closed_at: Date | null;
  retention_until: Date | null;
  /** Há mensagem da equipe depois da última entrada em `UNDER_INVESTIGATION` (D89). */
  reporter_message: boolean;
}

/**
 * Pré-condição `REPORTER_MESSAGE` (D82, D89) em SQL, sobre a denúncia de alias `alias`: mensagem da equipe com
 * `created_at` posterior à última entrada em `UNDER_INVESTIGATION` (sem entrada no histórico, qualquer uma). Fonte única
 * para o estado do caso, o detalhe e a gravação condicionada, para o que se mostra ser o que se aceita.
 */
export function staffMessageSinceInvestigationSql(alias: string): string {
  return `EXISTS (SELECT 1 FROM messages m
   WHERE m.report_id = ${alias}.id AND m.author_type = 'STAFF'
     AND m.created_at > COALESCE((SELECT max(h.created_at) FROM report_status_history h
                                   WHERE h.report_id = ${alias}.id AND h.to_status = 'UNDER_INVESTIGATION'),
                                 '-infinity'::timestamptz))`;
}

/** Colunas do estado (alias `r` para `reports` e `u` para o responsável em `users`). */
export const CASE_STATE_COLUMNS = `r.id::text AS id, r.status, r.outcome, r.priority,
  r.assigned_to_id::text AS assigned_to_id, u.name AS assignee_name, r.due_at, r.reply_due_at, r.closed_at,
  r.retention_until, ${staffMessageSinceInvestigationSql('r')} AS reporter_message`;

/** Uma denúncia por id, com o nome do responsável. `$1` = id. */
export const CASE_STATE_SQL = `SELECT ${CASE_STATE_COLUMNS}
  FROM reports r LEFT JOIN users u ON u.id = r.assigned_to_id
 WHERE r.id = $1`;

interface CaseUser {
  id: string;
  roles: readonly Role[];
}

/** Pré-condição atendida pelo estado lido (os mesmos predicados da gravação condicionada). */
function unmet(row: CaseRow, preconditions: readonly TransitionPrecondition[]): TransitionPrecondition[] {
  return preconditions.filter(
    (p) => (p === 'ASSIGNEE' && row.assigned_to_id === null) || (p === 'REPORTER_MESSAGE' && !row.reporter_message),
  );
}

/**
 * Transições que a pessoa pode pedir agora: as regras do status atual cuja habilidade ela exerce sobre a denúncia
 * (função de escopo única), com o que o pedido exige e o que falta no estado. Bloqueada por conflito: nenhuma.
 */
export function allowedTransitions(user: CaseUser, row: CaseRow, blockedForUser = false): CaseTransition[] {
  const facts: ReportAccessFacts = {
    reportId: row.id,
    exists: true,
    assignedToId: row.assigned_to_id,
    blockedForUser,
    shreddedAt: null,
  };
  return transitionsFrom(row.status)
    .filter((rule) => allowsReport(reportScope(user, rule.ability), facts))
    .map((rule) => ({ to: rule.to, requires: [...rule.requires], unmet: unmet(row, rule.preconditions) }));
}

const iso = (value: Date | null) => (value ? value.toISOString() : null);

export function toCaseState(row: CaseRow, user: CaseUser, now: Date, blockedForUser = false): ReportCaseState {
  return {
    id: row.id,
    status: row.status,
    outcome: row.outcome,
    priority: row.priority,
    assignedTo: row.assigned_to_id ? { id: row.assigned_to_id, name: row.assignee_name ?? '' } : null,
    dueAt: iso(row.due_at),
    replyDueAt: iso(row.reply_due_at),
    overdue: row.due_at !== null && row.due_at.getTime() < now.getTime(),
    closedAt: iso(row.closed_at),
    retentionUntil: iso(row.retention_until),
    allowedTransitions: allowedTransitions(user, row, blockedForUser),
  };
}
