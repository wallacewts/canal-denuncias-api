import request from 'supertest';
import { createTestApp, type TestApp } from '../support/test-app.js';

const RUNS = 50;
const LIMIT_MS = 2_000;

/**
 * Tempo do envio (SC-006, feature 009, G1 do analyze): p95 de 50 envios sempre registrado; o limite de 2 s só vale
 * fora do CI (o Vault em container do CI varia mais), como em `test/crypto/latency.e2e-spec.ts`.
 */
describe('Latência do envio da denúncia (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp({ vault: 'api' });
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it(`p95 de ${RUNS} envios`, async () => {
    const body = { reporterType: 'EMPLOYEE', categoryCode: 'DATA_LEAK', description: 'Relato de teste. '.repeat(10) };
    const times: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const start = performance.now();
      await request(t.app.getHttpServer()).post('/api/public/v1/reports').send(body).expect(201);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(RUNS * 0.95) - 1];
    console.info(`[latência] envio da denúncia: p95 = ${p95.toFixed(1)} ms em ${RUNS} envios`);
    if (!process.env.CI) expect(p95).toBeLessThan(LIMIT_MS);
  }, 120_000);
});
