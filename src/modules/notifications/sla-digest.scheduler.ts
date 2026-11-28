import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { REPORTER_TIME_ZONE } from '../../common/time/reporter-date.js';
import { errorName } from '../../common/events/domain-events.js';
import type { Env } from '../../config/env.schema.js';
import { QUEUES } from '../../infra/queue/queue.module.js';
import { NOTIFICATION_JOBS } from './notification-kind.js';

export const SLA_DIGEST_SCHEDULER_ID = 'notifications-sla-digest';

/**
 * Agenda o resumo diário (D30, D112) com o job scheduler do BullMQ: `upsertJobScheduler` é idempotente e dispara uma vez
 * por horário em qualquer número de instâncias, no fuso de São Paulo. `off` remove o agendamento. Roda em segundo plano
 * no bootstrap: Redis fora do ar não impede a API de subir (fica no log).
 */
@Injectable()
export class SlaDigestScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(SlaDigestScheduler.name);

  constructor(
    @InjectQueue(QUEUES.notifications) private readonly queue: Pick<Queue, 'upsertJobScheduler' | 'removeJobScheduler'>,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    void this.register();
  }

  async register(): Promise<void> {
    const pattern = this.config.get('NOTIFICATIONS_SLA_DIGEST_CRON', { infer: true });
    try {
      if (pattern === 'off') {
        await this.queue.removeJobScheduler(SLA_DIGEST_SCHEDULER_ID);
        return;
      }
      await this.queue.upsertJobScheduler(
        SLA_DIGEST_SCHEDULER_ID,
        { pattern, tz: REPORTER_TIME_ZONE },
        { name: NOTIFICATION_JOBS.slaDigest, data: {} },
      );
    } catch (error) {
      this.logger.error({ error: errorName(error) }, 'Falha ao agendar o resumo diário de prazos');
    }
  }
}
