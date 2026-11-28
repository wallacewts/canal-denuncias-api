import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { ClamavClient } from './clamav.client.js';

/** Antivírus dos anexos (feature 013, D96): `clamd` na rede interna, falha fechada. */
@Module({
  providers: [
    {
      provide: ClamavClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new ClamavClient({
          host: config.get('CLAMAV_HOST', { infer: true }),
          port: config.get('CLAMAV_PORT', { infer: true }),
          timeoutMs: config.get('CLAMAV_TIMEOUT_MS', { infer: true }),
        }),
    },
  ],
  exports: [ClamavClient],
})
export class AntivirusModule {}
