import { z } from 'zod';
import { jobId } from '../../infra/queue/job-defaults.js';
import { jobPayloadSchema } from '../../infra/queue/job-payload.schema.js';

/** Tipos de aviso por e-mail (feature 015, D111). Cada um tem um modelo fixo em `notification-templates.ts`. */
export enum NotificationKind {
  NEW_REPORT = 'NEW_REPORT',
  REPORT_ASSIGNED = 'REPORT_ASSIGNED',
  REPORTER_MESSAGE = 'REPORTER_MESSAGE',
  IDENTITY_REVEAL_REQUESTED = 'IDENTITY_REVEAL_REQUESTED',
  IDENTITY_REVEAL_DECIDED = 'IDENTITY_REVEAL_DECIDED',
  SLA_DIGEST = 'SLA_DIGEST',
}

/** Jobs da fila `notifications`. */
export const NOTIFICATION_JOBS = { send: 'send', slaDigest: 'sla-digest' } as const;

/**
 * Payload do envio: só o tipo, a pessoa e, no resumo, as duas contagens. Nada de endereço, nome ou id da denúncia: o
 * endereço é lido do banco na hora do envio (FR-002).
 */
export const sendNotificationPayload = jobPayloadSchema({
  kind: z.enum(NotificationKind),
  userId: z.uuid(),
  overdue: z.number().int().min(0).optional(),
  dueSoon: z.number().int().min(0).optional(),
});

export type SendNotificationPayload = z.infer<typeof sendNotificationPayload>;

/** Payload do disparo do resumo diário (vazio). */
export const slaDigestPayload = jobPayloadSchema({});

/** Id do job por tipo, evento de origem (ou dia do resumo) e pessoa: o mesmo aviso repetido roda uma vez. */
export function notificationJobId(kind: NotificationKind, eventId: string, userId: string): string {
  return jobId('notify', kind, eventId, userId);
}
