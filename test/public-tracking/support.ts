import { randomBytes } from 'node:crypto';
import request from 'supertest';
import type { DynamicModule, Type } from '@nestjs/common';
import { REPORTS_CLOCK } from '../../src/modules/reports/reports-clock.js';
import { REPORTER_SESSION_TTL } from '../../src/modules/public-tracking/reporter-session-policy.js';
import { TRACKING_RATE_LIMITS } from '../../src/modules/public-tracking/tracking-rate-limits.js';
import { createTestApp, type TestApp } from '../support/test-app.js';

export const SESSIONS_URL = '/api/public/v1/tracking/sessions';
export const REPORT_URL = '/api/public/v1/me/report';
export const DESCRIPTION = 'Planilha com dados de clientes enviada para um endereço externo. '.repeat(3);

/** Relógio controlável das denúncias (recebimento e `expiresAt`). */
export function testClock(start = '2026-11-28T14:00:00.000Z') {
  const clock = { current: new Date(start), now: () => new Date(clock.current) };
  return clock;
}

export interface TrackingAppOptions {
  clock?: { now(): Date };
  /** Validade da credencial em ms (padrão: a real, 15 min). */
  ttlMs?: number;
  overrides?: Array<{ provide: unknown; useValue: unknown }>;
  imports?: Array<Type<unknown> | DynamicModule>;
}

/** App do acompanhamento como em produção (`vault: 'api'`), com relógio e validade substituíveis. */
export function createTrackingApp(options: TrackingAppOptions = {}): Promise<TestApp> {
  return createTestApp({
    vault: 'api',
    imports: options.imports,
    overrides: [
      // Prefixo próprio e números folgados: o Redis é compartilhado com a API de desenvolvimento (e com o front), e o
      // contador global com o prefixo real bloquearia o acompanhamento de quem usa o ambiente. O teste do limite
      // substitui com números próprios.
      {
        provide: TRACKING_RATE_LIMITS,
        useValue: {
          prefix: `tracking-test-${randomBytes(4).toString('hex')}`,
          protocol: { limit: 1_000_000, ttlMs: 60_000 },
          global: { limit: 1_000_000, ttlMs: 60_000 },
        },
      },
      ...(options.clock ? [{ provide: REPORTS_CLOCK, useValue: options.clock }] : []),
      ...(options.ttlMs ? [{ provide: REPORTER_SESSION_TTL, useValue: options.ttlMs }] : []),
      ...(options.overrides ?? []),
    ],
  });
}

/** Envia uma denúncia pela rota real e devolve o protocolo e a chave como o denunciante recebe. */
export async function submitReport(t: TestApp): Promise<{ protocol: string; accessKey: string }> {
  const res = await request(t.app.getHttpServer())
    .post('/api/public/v1/reports')
    .send({ reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: DESCRIPTION })
    .expect(201);
  return { protocol: res.body.protocol as string, accessKey: res.body.accessKey as string };
}

/** Abre o acesso pela rota real (US1). */
export function openAccess(t: TestApp, body: unknown) {
  return request(t.app.getHttpServer())
    .post(SESSIONS_URL)
    .send(body as object);
}

/** Id da denúncia pelo protocolo (só para conferências do teste). */
export async function reportIdOf(t: TestApp, protocol: string): Promise<string> {
  const { DataSource } = await import('typeorm');
  const [row] = (await t.app
    .get(DataSource)
    .query(`SELECT id::text AS id FROM reports WHERE protocol = $1`, [protocol])) as Array<{ id: string }>;
  return row.id;
}
