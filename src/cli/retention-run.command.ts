import { InjectQueue } from '@nestjs/bullmq';
import { type Queue, QueueEvents } from 'bullmq';
import type { Redis } from 'ioredis';
import { Command, CommandRunner, Option } from 'nest-commander';
import { addValidatedJob, jobPayloadSchema } from '../infra/queue/job-payload.schema.js';
import { QUEUES } from '../infra/queue/queue.module.js';
import { RETENTION_JOBS } from '../modules/retention/retention-jobs.js';
import { CliOutput } from './cli-output.js';

export interface RetentionRunOptions {
  cleanup?: boolean;
  /** Segundos de espera pelo resultado (padrão 600). */
  timeout?: number;
}

const DEFAULT_TIMEOUT_SECONDS = 600;
const EMPTY_PAYLOAD = jobPayloadSchema({});
export const RETENTION_RUN_FAILED =
  'A rotina de retenção falhou ou passou do tempo. Confira se a API está no ar e rode de novo.';

/**
 * `retention-run` (contracts/retencao-api.md, D114): dispara fora do horário o expurgo por retenção (ou, com `--cleanup`,
 * a limpeza de dados auxiliares). Enfileira um job avulso na fila `maintenance`, sem novas tentativas, e espera o
 * resultado: quem executa é o processador de uma instância da API, com a mesma trava da execução agendada (a CLI não
 * monta o módulo de anexos). Saída: uma linha JSON com os totais. Código 0 sucesso, 1 falha ou tempo esgotado, sempre
 * com mensagem fixa.
 */
@Command({
  name: 'retention-run',
  description: 'Executa agora o expurgo por retenção (ou a limpeza de dados auxiliares, com --cleanup) pela fila.',
})
export class RetentionRunCommand extends CommandRunner {
  constructor(
    @InjectQueue(QUEUES.maintenance) private readonly queue: Queue,
    private readonly output: CliOutput,
  ) {
    super();
  }

  async run(_params: string[], options: RetentionRunOptions): Promise<void> {
    process.exitCode = await this.execute(options);
  }

  @Option({ flags: '--cleanup', description: 'Executa a limpeza de dados auxiliares em vez do expurgo' })
  parseCleanup(): boolean {
    return true;
  }

  @Option({ flags: '--timeout <segundos>', description: 'Tempo máximo de espera pelo resultado (padrão 600)' })
  parseTimeout(value: string): number {
    const seconds = Number(value);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86_400) {
      throw new Error('--timeout precisa ser um inteiro de 1 a 86400');
    }
    return seconds;
  }

  async execute(options: RetentionRunOptions): Promise<number> {
    const name = options.cleanup ? RETENTION_JOBS.cleanup : RETENTION_JOBS.purge;
    const timeoutMs = (options.timeout ?? DEFAULT_TIMEOUT_SECONDS) * 1000;
    let events: QueueEvents | undefined;
    try {
      // Os eventos ficam prontos antes de enfileirar: o fim do job não pode acontecer antes de alguém ouvir.
      events = new QueueEvents(this.queue.name, {
        // A fila recebeu o cliente ioredis já construído (BullMQ 6 em ESM, D30): os eventos usam uma cópia dedicada.
        connection: (this.queue.opts.connection as Redis).duplicate(),
        prefix: this.queue.opts.prefix,
      });
      await events.waitUntilReady();
      const job = await addValidatedJob(this.queue, name, EMPTY_PAYLOAD, {}, { attempts: 1 });
      const result = (await job.waitUntilFinished(events, timeoutMs)) as unknown;
      this.output.info(JSON.stringify(result));
      return 0;
    } catch {
      this.output.error(RETENTION_RUN_FAILED);
      return 1;
    } finally {
      await events?.close().catch(() => undefined);
    }
  }
}
