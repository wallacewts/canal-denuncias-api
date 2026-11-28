import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { DEFAULT_JOB_OPTIONS } from './job-defaults.js';
import { RedisConnection } from './redis.connection.js';

export const QUEUES = {
  /** E-mails internos sem conteúdo de denúncia (módulo notifications). */
  notifications: 'notifications',
  /** Expurgo e rewrap de chaves (módulos retention e crypto). Jobs agendados usam `upsertJobScheduler` (D30). */
  maintenance: 'maintenance',
  /** Verificação de objeto órfão no storage depois do envio de anexo (módulo attachments, D100). */
  attachments: 'attachments',
} as const;

@Module({ providers: [RedisConnection], exports: [RedisConnection] })
class RedisConnectionModule {}

/** Conexão Redis compartilhada e filas com padrões seguros (TRV-05). */
@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [RedisConnectionModule],
      inject: [RedisConnection, ConfigService],
      useFactory: (redis: RedisConnection, config: ConfigService<Env, true>) => ({
        connection: redis.client,
        // Isola as filas de cada ambiente no mesmo Redis (feature 013): os testes não consomem jobs do stack de dev.
        prefix: config.get('QUEUE_PREFIX', { infer: true }),
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      }),
    }),
    BullModule.registerQueue(
      { name: QUEUES.notifications },
      { name: QUEUES.maintenance },
      { name: QUEUES.attachments },
    ),
  ],
  exports: [BullModule],
})
export class QueueModule {}
