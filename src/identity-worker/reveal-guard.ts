/**
 * Checagem própria da revelação pelo identity-worker (IDV-06, D104): não confia na API. Uma consulta só, com a mesma
 * forma exista ou não o pedido, e o relógio do banco.
 */
export const REVEAL_FACTS_SQL = `
  SELECT r.id IS NOT NULL AS exists,
         r.report_id::text AS report_id,
         r.status::text AS status,
         r.requested_by_id::text AS requested_by_id,
         r.decided_by_id::text AS decided_by_id,
         (r.expires_at IS NOT NULL AND r.expires_at <= now()) AS expired,
         i.report_id IS NOT NULL AS has_identity,
         i.wrapped_dek,
         i.payload_enc
    FROM (VALUES ($1::uuid)) AS q(id)
    LEFT JOIN identity_reveal_requests r ON r.id = q.id
    LEFT JOIN reporter_identities i ON i.report_id = r.report_id`;

export interface RevealFactsRow {
  exists: boolean;
  report_id: string | null;
  status: string | null;
  requested_by_id: string | null;
  decided_by_id: string | null;
  expired: boolean;
  has_identity: boolean;
  wrapped_dek: Buffer | null;
  payload_enc: Buffer | null;
}

export type RevealDenialReason = 'NOT_FOUND' | 'NOT_REQUESTER' | 'NOT_APPROVED' | 'EXPIRED' | 'SAME_DECIDER';

/** Motivo da recusa, ou `null` se a abertura é permitida. A ordem não revela nada a quem não pediu. */
export function revealDenial(row: RevealFactsRow | undefined, requesterId: string): RevealDenialReason | null {
  if (!row?.exists) return 'NOT_FOUND';
  if (row.requested_by_id?.toLowerCase() !== requesterId.toLowerCase()) return 'NOT_REQUESTER';
  if (row.status !== 'APPROVED') return row.status === 'EXPIRED' ? 'EXPIRED' : 'NOT_APPROVED';
  if (row.expired) return 'EXPIRED';
  if (!row.decided_by_id || row.decided_by_id.toLowerCase() === row.requested_by_id.toLowerCase()) {
    return 'SAME_DECIDER';
  }
  return null;
}
