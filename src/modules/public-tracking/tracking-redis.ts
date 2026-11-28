import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { Env } from '../../config/env.schema.js';

/** Cliente Redis do acompanhamento (credenciais e limite de tentativas), substituível nos testes. */
export const TRACKING_REDIS = Symbol('TRACKING_REDIS');
export type TrackingRedisClient = Pick<Redis, 'set' | 'get' | 'del' | 'eval'>;

/** Tempo máximo de um comando: sem Redis, a rota responde 503 em vez de esperar a reconexão (D79). */
const COMMAND_TIMEOUT_MS = 2_000;

/**
 * Conexão própria, separada da do BullMQ (que espera indefinidamente, `maxRetriesPerRequest: null`): aqui um comando
 * sem resposta falha depressa, e a guarda nunca libera sem conferir a credencial.
 */
@Injectable()
export class TrackingRedisConnection implements OnApplicationShutdown {
  readonly client: Redis;

  constructor(config: ConfigService<Env, true>) {
    this.client = new Redis(config.get('REDIS_URL', { infer: true }), {
      maxRetriesPerRequest: 1,
      commandTimeout: COMMAND_TIMEOUT_MS,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.client.quit().catch(() => this.client.disconnect());
  }
}
