import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { startIdentityWorker } from './bootstrap.js';
import { parseWorkerEnv, type WorkerEnv } from './worker-env.schema.js';

/**
 * Entrypoint do identity-worker (IDV-06, D105): `node dist/identity-worker/main.js`, na mesma imagem da API, em
 * container próprio e sem porta publicada. Log JSON no stdout, só com códigos e ids.
 */
const LEVELS: Record<WorkerEnv['LOG_LEVEL'], LogLevel[]> = {
  fatal: ['fatal'],
  error: ['fatal', 'error'],
  warn: ['fatal', 'error', 'warn'],
  info: ['fatal', 'error', 'warn', 'log'],
  debug: ['fatal', 'error', 'warn', 'log', 'debug'],
  trace: ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'],
};

const env = parseWorkerEnv(process.env);
const logger = new ConsoleLogger('identity-worker', { json: true, logLevels: LEVELS[env.LOG_LEVEL] });
const worker = await startIdentityWorker(env, logger);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void worker.close().finally(() => process.exit(0));
  });
}
