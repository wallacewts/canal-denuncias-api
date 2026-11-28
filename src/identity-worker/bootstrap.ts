import { readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import type { LoggerService } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { IdentityKeys } from './identity-key.client.js';
import { IdentityWorkerModule } from './identity-worker.module.js';
import { IdentityWorkerService } from './identity-worker.service.js';
import { createWorkerServer } from './worker-server.js';
import type { WorkerEnv } from './worker-env.schema.js';

export interface RunningWorker {
  port: number;
  close(): Promise<void>;
}

/** Sobe o identity-worker: contexto do Nest (sem HTTP do Nest) e o servidor HTTPS com mTLS (D101, D105). */
export async function startIdentityWorker(
  env: WorkerEnv,
  logger: LoggerService,
  overrides: { keys?: IdentityKeys } = {},
): Promise<RunningWorker> {
  const [ca, cert, key] = await Promise.all([
    readFile(env.IDENTITY_WORKER_TLS_CA_FILE),
    readFile(env.IDENTITY_WORKER_TLS_CERT_FILE),
    readFile(env.IDENTITY_WORKER_TLS_KEY_FILE),
  ]);
  const ctx = await NestFactory.createApplicationContext(IdentityWorkerModule.forRoot(env, overrides), {
    logger,
    abortOnError: false,
  });
  const server = createWorkerServer({
    tls: { ca, cert, key },
    clientName: env.IDENTITY_WORKER_CLIENT_NAME,
    service: ctx.get(IdentityWorkerService),
    logger,
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(env.IDENTITY_WORKER_PORT, env.IDENTITY_WORKER_HOST, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  logger.log({ msg: 'identity-worker no ar', port });
  return {
    port,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      await ctx.close();
    },
  };
}
