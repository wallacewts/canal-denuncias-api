import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../../infra/queue/queue.module.js';
import { systemJob } from '../../infra/queue/system-job.js';
import { RetentionCleanupService } from './retention-cleanup.service.js';
import { RETENTION_JOBS } from './retention-jobs.js';
import { RetentionPurgeService } from './retention-purge.service.js';

/**
 * Consumidor da fila `maintenance` (D114), no processo da API em toda instância (padrão da feature 013), um job por vez:
 * o expurgo e a limpeza, agendados ou avulsos (comando `retention-run`). A trava de cada rotina garante uma execução por
 * vez em todo o sistema; o resultado volta como retorno do job (só contagens).
 */
@Processor(QUEUES.maintenance, { concurrency: 1 })
export class RetentionProcessor extends WorkerHost {
  constructor(
    private readonly purge: RetentionPurgeService,
    private readonly cleanup: RetentionCleanupService,
  ) {
    super();
  }

  process(job: Job): Promise<unknown> {
    if (job.name === RETENTION_JOBS.purge) return systemJob(() => this.purge.run())(undefined);
    if (job.name === RETENTION_JOBS.cleanup) return systemJob(() => this.cleanup.run())(undefined);
    return Promise.reject(new Error('Job desconhecido na fila de manutenção'));
  }
}
