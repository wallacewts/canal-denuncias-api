import { ReportOutcome } from '../../common/enums/report-outcome.enum.js';
import { ReportStatus } from '../../common/enums/report-status.enum.js';
import { toReporterDate } from '../../common/time/reporter-date.js';

/**
 * Status público da denúncia (PUB-03, D77): o denunciante vê só estes códigos; os rótulos em português ficam no front,
 * que não recebe nem copia o status interno.
 */
export const PUBLIC_STATUSES = ['RECEIVED', 'IN_REVIEW', 'AWAITING_REPORTER', 'CLOSED', 'CONCLUDED'] as const;
export type PublicStatus = (typeof PUBLIC_STATUSES)[number];

export interface TimelineEntry {
  /** Só a data (AAAA-MM-DD, America/Sao_Paulo, D69). */
  on: string;
  status: PublicStatus;
}

/**
 * Status interno → público. `ARCHIVED` herda o status de onde veio: com desfecho, foi concluída (`CONCLUDED`); sem
 * desfecho, foi encerrada como inválida (`CLOSED`). O banco garante desfecho em toda `CONCLUDED` (D78).
 */
export function toPublicStatus(status: ReportStatus, outcome: ReportOutcome | null): PublicStatus {
  switch (status) {
    case ReportStatus.RECEIVED:
      return 'RECEIVED';
    case ReportStatus.IN_TRIAGE:
    case ReportStatus.UNDER_INVESTIGATION:
      return 'IN_REVIEW';
    case ReportStatus.AWAITING_REPORTER:
      return 'AWAITING_REPORTER';
    case ReportStatus.INVALID:
      return 'CLOSED';
    case ReportStatus.CONCLUDED:
      return 'CONCLUDED';
    case ReportStatus.ARCHIVED:
      return outcome ? 'CONCLUDED' : 'CLOSED';
    default: {
      const unknown: never = status;
      throw new Error(`Status sem mapeamento público: ${String(unknown)}`);
    }
  }
}

/** Desfecho só quando o status público é `CONCLUDED` (D22). */
export function publicOutcome(status: PublicStatus, outcome: ReportOutcome | null): ReportOutcome | null {
  return status === 'CONCLUDED' ? outcome : null;
}

/**
 * O denunciante ainda pode escrever à equipe? Verdadeiro enquanto a denúncia não está encerrada. É a mesma regra que a
 * MSG-01 usa para recusar mensagem (409): use esta função, não repita a lista.
 */
export function reporterCanReply(status: PublicStatus): boolean {
  return status === 'RECEIVED' || status === 'IN_REVIEW' || status === 'AWAITING_REPORTER';
}

/**
 * Linha do tempo para o denunciante: histórico em ordem (`created_at`, id), cada mudança no status público e só com a
 * data; `ARCHIVED` herda o status anterior e repetições consecutivas somem (triagem → investigação é um só "Em
 * análise"). Nada de justificativa, ator ou horário.
 */
export function buildTimeline(history: ReadonlyArray<{ toStatus: ReportStatus; createdAt: Date }>): TimelineEntry[] {
  const timeline: TimelineEntry[] = [];
  for (const entry of history) {
    const previous = timeline.at(-1);
    if (entry.toStatus === ReportStatus.ARCHIVED && previous) continue;
    const status = toPublicStatus(entry.toStatus, null);
    if (previous?.status === status) continue;
    timeline.push({ on: toReporterDate(entry.createdAt), status });
  }
  return timeline;
}
