import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { errorName } from '../../common/events/domain-events.js';
import { REPORTER_TIME_ZONE } from '../../common/time/reporter-date.js';
import type { Env } from '../../config/env.schema.js';
import { QUEUES } from '../../infra/queue/queue.module.js';
import { RETENTION_SCHEDULERS } from './retention-jobs.js';

/**
 * Agenda o expurgo e a limpeza (D30, D114) com job schedulers do BullMQ na fila `maintenance`: `upsertJobScheduler` é
 * idempotente e dispara uma vez por horário em qualquer número de instâncias, no fuso de São Paulo; `off` remove. Roda
 * em segundo plano no bootstrap: Redis fora do ar não impede a API de subir (fica no log).
 */
@Injectable()
export class RetentionScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(RetentionScheduler.name);

  constructor(
    @InjectQueue(QUEUES.maintenance) private readonly queue: Pick<Queue, 'upsertJobScheduler' | 'removeJobScheduler'>,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    void this.register();
  }

  async register(): Promise<void> {
    for (const { id, env, job } of Object.values(RETENTION_SCHEDULERS)) {
      try {
        const pattern = this.config.get(env, { infer: true });
        if (pattern === 'off') {
          await this.queue.removeJobScheduler(id);
          continue;
        }
        await this.queue.upsertJobScheduler(id, { pattern, tz: REPORTER_TIME_ZONE }, { name: job, data: {} });
      } catch (error) {
        this.logger.error({ scheduler: id, error: errorName(error) }, 'Falha ao agendar rotina de retenção');
      }
    }
  }
}
