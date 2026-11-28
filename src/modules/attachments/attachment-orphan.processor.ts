import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Job } from 'bullmq';
import type { DataSource } from 'typeorm';
import { QUEUES } from '../../infra/queue/queue.module.js';
import { systemJob } from '../../infra/queue/system-job.js';
import { StorageService } from '../../infra/storage/storage.service.js';
import { orphanCheckPayload } from './attachment-ingest.service.js';

/**
 * Verificação de objeto órfão (D100): agendada antes de cada `put`, com só a chave aleatória do objeto. Ao vencer, se
 * não há linha com essa chave (o envio falhou depois de gravar e a limpeza imediata também falhou, ou o processo caiu),
 * o objeto é apagado. Idempotente. Roda no próprio processo da API, em toda instância.
 */
@Processor(QUEUES.attachments)
export class AttachmentOrphanProcessor extends WorkerHost {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly storage: StorageService,
  ) {
    super();
  }

  async process(job: Job): Promise<{ deleted: boolean }> {
    const { storageKey } = orphanCheckPayload.parse(job.data);
    return this.check(storageKey);
  }

  /** Separado do `process` para os testes chamarem sem esperar o atraso da fila. */
  check(storageKey: string): Promise<{ deleted: boolean }> {
    return systemJob(async (key: string) => {
      const [row] = (await this.ds.query(`SELECT 1 FROM attachments WHERE storage_key = $1`, [key])) as unknown[];
      if (row) return { deleted: false };
      await this.storage.delete(key);
      return { deleted: true };
    })(storageKey);
  }
}
