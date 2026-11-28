import type { RevealStatus } from '../../common/enums/reveal-status.enum.js';
import type { RevealRequestSummary } from './identity-vault.responses.js';
import { effectiveStatus } from './reveal-status.js';

export interface SummarySource {
  id: string;
  requestedById: string;
  status: RevealStatus;
  createdAt: Date;
  decidedAt: Date | null;
  expiresAt: Date | null;
}

/** Pedido como quem pede ou decide vê (sem justificativa nem nomes), com o status efetivo. */
export function toSummary(source: SummarySource, userId: string, now: Date): RevealRequestSummary {
  return {
    id: source.id,
    status: effectiveStatus(source.status, source.expiresAt, now),
    requestedByMe: source.requestedById.toLowerCase() === userId.toLowerCase(),
    createdAt: source.createdAt.toISOString(),
    decidedAt: source.decidedAt?.toISOString() ?? null,
    expiresAt: source.expiresAt?.toISOString() ?? null,
  };
}
