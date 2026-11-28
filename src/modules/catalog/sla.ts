import { ReportStatus } from '../../common/enums/report-status.enum.js';
import type { SlaSettings } from './settings-catalog.js';

/**
 * Prazos de uma denúncia (CAT-04, research R8, D23). Função pura, usada por reports e case-management: sem banco e
 * sem relógio próprio. `since` é o início do status atual — ou o momento da retomada, ao sair de `AWAITING_REPORTER`
 * (a função não guarda estado). Tempo corrido: horas e dias somados como intervalos fixos em UTC. Um prazo calculado
 * e gravado não é recalculado quando o parâmetro muda (FR-015).
 */
export interface DeadlineInput {
  status: ReportStatus;
  since: Date;
  settings: SlaSettings;
}

export interface Deadlines {
  /** Prazo da equipe (`reports.due_at`); nulo quando suspenso ou encerrado. */
  dueAt: Date | null;
  /** Prazo de resposta do denunciante; só em `AWAITING_REPORTER`. */
  reporterReplyDueAt: Date | null;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const plus = (since: Date, ms: number) => new Date(since.getTime() + ms);

export function computeDeadlines({ status, since, settings }: DeadlineInput): Deadlines {
  switch (status) {
    case ReportStatus.RECEIVED:
    case ReportStatus.IN_TRIAGE:
      return { dueAt: plus(since, settings.triageHours * HOUR_MS), reporterReplyDueAt: null };
    case ReportStatus.UNDER_INVESTIGATION:
      return { dueAt: plus(since, settings.investigationDays * DAY_MS), reporterReplyDueAt: null };
    case ReportStatus.AWAITING_REPORTER:
      // O prazo da equipe fica suspenso enquanto se espera o denunciante (D23).
      return { dueAt: null, reporterReplyDueAt: plus(since, settings.replyDeadlineDays * DAY_MS) };
    case ReportStatus.CONCLUDED:
    case ReportStatus.INVALID:
    case ReportStatus.ARCHIVED:
      return { dueAt: null, reporterReplyDueAt: null };
    default: {
      const unknown: never = status;
      throw new Error(`Status sem regra de prazo: ${String(unknown)}`);
    }
  }
}
