import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { QueueModule } from '../../infra/queue/queue.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { InMemoryMailTransport } from './in-memory-mail.transport.js';
import { MAIL_TRANSPORT, type MailTransport } from './mail-transport.js';
import { NotificationRecipients } from './notification-recipients.js';
import { NotificationsListener } from './notifications.listener.js';
import { NotificationsProcessor } from './notifications.processor.js';
import { SlaDigestScheduler } from './sla-digest.scheduler.js';
import { SlaDigestService } from './sla-digest.service.js';
import { SmtpMailTransport } from './smtp-mail.transport.js';

/** Transporte pelo ambiente (D108): `memory` só existe com NODE_ENV=test (o schema recusa fora dos testes). */
export function mailTransportFromEnv(config: ConfigService<Env, true>): MailTransport {
  if (config.get('MAIL_TRANSPORT', { infer: true }) === 'memory') return new InMemoryMailTransport();
  return new SmtpMailTransport({
    host: config.get('SMTP_HOST', { infer: true }),
    port: config.get('SMTP_PORT', { infer: true }),
    secure: config.get('SMTP_SECURE', { infer: true }),
    requireTLS: config.get('SMTP_REQUIRE_TLS', { infer: true }),
    user: config.get('SMTP_USER', { infer: true }),
    password: config.get('SMTP_PASSWORD', { infer: true }),
    from: config.get('SMTP_FROM', { infer: true }) ?? 'canal-denuncias@localhost',
  });
}

/**
 * E-mails internos sem conteúdo da denúncia, pela fila `notifications` (feature 015, NOT-01 a NOT-03, MSG-05, D108 a
 * D112). Ouve os eventos de domínio (`src/common/events/domain-events.ts`); ninguém importa este módulo para avisar.
 */
@Module({
  imports: [QueueModule, ReportsModule],
  providers: [
    { provide: MAIL_TRANSPORT, inject: [ConfigService], useFactory: mailTransportFromEnv },
    NotificationRecipients,
    NotificationsListener,
    NotificationsProcessor,
    SlaDigestService,
    SlaDigestScheduler,
  ],
})
export class NotificationsModule {}
