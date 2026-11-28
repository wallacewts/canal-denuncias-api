import { type DynamicModule, Module } from '@nestjs/common';
import { getDataSourceToken, TypeOrmModule } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { SnakeNamingStrategy } from '../database/snake-naming.strategy.js';
import { VaultAuth } from '../infra/vault/vault-auth.js';
import { AuditService } from '../modules/audit/audit.service.js';
import { AuditLog } from '../modules/audit/entities/audit-log.entity.js';
import { RecordCipher } from '../modules/crypto/record-cipher.service.js';
import { IDENTITY_KEYS, IdentityKeyClient, type IdentityKeys } from './identity-key.client.js';
import { IdentitySealer } from './identity-sealer.service.js';
import { IdentityWorkerService } from './identity-worker.service.js';
import type { WorkerEnv } from './worker-env.schema.js';

export const WORKER_ENV = Symbol('WORKER_ENV');

/**
 * Módulo do identity-worker (D105). Nunca carrega o `AppModule`: só a trilha (`AuditService` com a entidade
 * `AuditLog`), o banco pelo perfil `app_identity_worker`, o cliente do Vault da `identity-kek` e o lacre.
 */
@Module({})
export class IdentityWorkerModule {
  static forRoot(env: WorkerEnv, overrides: { keys?: IdentityKeys } = {}): DynamicModule {
    return {
      module: IdentityWorkerModule,
      imports: [
        TypeOrmModule.forRoot({
          type: 'postgres',
          url: env.IDENTITY_WORKER_DATABASE_URL,
          ssl: env.DATABASE_SSL ? { rejectUnauthorized: true } : false,
          entities: [AuditLog],
          namingStrategy: new SnakeNamingStrategy(),
          synchronize: false,
          migrationsRun: false,
          logging: ['error'],
        }),
      ],
      providers: [
        { provide: WORKER_ENV, useValue: env },
        AuditService,
        RecordCipher,
        {
          provide: IDENTITY_KEYS,
          useFactory: () =>
            overrides.keys ??
            new IdentityKeyClient({
              addr: env.VAULT_ADDR,
              timeoutMs: env.VAULT_TIMEOUT_MS,
              auth: new VaultAuth({
                addr: env.VAULT_ADDR,
                timeoutMs: env.VAULT_TIMEOUT_MS,
                token: env.VAULT_TOKEN,
                roleId: env.VAULT_ROLE_ID,
                secretId: env.VAULT_SECRET_ID,
              }),
            }),
        },
        {
          provide: IdentitySealer,
          inject: [IDENTITY_KEYS, RecordCipher],
          useFactory: (keys: IdentityKeys, records: RecordCipher) => new IdentitySealer(keys, records),
        },
        {
          provide: IdentityWorkerService,
          inject: [getDataSourceToken(), IdentitySealer, AuditService],
          useFactory: (ds: DataSource, sealer: IdentitySealer, audit: AuditService) =>
            new IdentityWorkerService(ds, sealer, audit),
        },
      ],
    };
  }
}
