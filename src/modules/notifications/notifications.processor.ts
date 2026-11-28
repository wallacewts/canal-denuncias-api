import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Job } from 'bullmq';
import type { DataSource } from 'typeorm';
import type { Env } from '../../config/env.schema.js';
import { QUEUES } from '../../infra/queue/queue.module.js';
import { systemJob } from '../../infra/queue/system-job.js';
import { MAIL_TRANSPORT, MailDeliveryError, type MailTransport } from './mail-transport.js';
import { NOTIFICATION_JOBS, sendNotificationPayload, type SendNotificationPayload } from './notification-kind.js';
import { renderNotification } from './notification-templates.js';
import { SlaDigestService } from './sla-digest.service.js';

/** Fora de produção, o link aponta para o backoffice local (o schema exige `BACKOFFICE_URL` em produção). */
export const DEFAULT_BACKOFFICE_URL = 'http://localhost:4300';

/**
 * Consumidor da fila `notifications` (D108, D111, D112), no próprio processo da API em toda instância (padrão da
 * feature 013). `send`: lê endereço e situação da pessoa na hora (só `ACTIVE` recebe), renderiza o modelo e envia;
 * falha de entrega volta como erro genérico com o código (tentativas da fila). `sla-digest`: o resumo diário.
 */
@Processor(QUEUES.notifications)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);
  private readonly backofficeUrl: string;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    private readonly digest: SlaDigestService,
    config: ConfigService<Env, true>,
  ) {
    super();
    this.backofficeUrl = config.get('BACKOFFICE_URL', { infer: true }) ?? DEFAULT_BACKOFFICE_URL;
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === NOTIFICATION_JOBS.send) return this.deliver(sendNotificationPayload.parse(job.data));
    if (job.name === NOTIFICATION_JOBS.slaDigest) return systemJob(() => this.digest.run())(undefined);
    throw new Error('Job desconhecido na fila de notificações');
  }

  /** Separado do `process` para os testes chamarem sem passar pela fila. */
  deliver(payload: SendNotificationPayload): Promise<{ sent: boolean }> {
    return systemJob(async (p: SendNotificationPayload) => {
      const [person] = (await this.ds.query(`SELECT email, status FROM users WHERE id = $1`, [p.userId])) as Array<{
        email: string;
        status: string;
      }>;
      if (person?.status !== 'ACTIVE') return { sent: false };
      const counts = p.overdue !== undefined ? { overdue: p.overdue, dueSoon: p.dueSoon ?? 0 } : undefined;
      const mail = renderNotification(p.kind, { backofficeUrl: this.backofficeUrl, counts });
      try {
        await this.transport.send({ to: person.email, ...mail });
      } catch (error) {
        const failure = error instanceof MailDeliveryError ? error : new MailDeliveryError('UNKNOWN');
        this.logger.warn({ kind: p.kind, code: failure.code }, 'Falha na entrega de aviso por e-mail');
        throw failure;
      }
      return { sent: true };
    })(payload);
  }
}
