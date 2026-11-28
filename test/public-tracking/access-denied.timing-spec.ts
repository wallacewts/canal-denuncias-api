import request from 'supertest';
import { DataSource } from 'typeorm';
import type { TestApp } from '../support/test-app.js';
import { createTrackingApp, SESSIONS_URL, submitReport } from './support.js';

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * SC-003 da feature 010 (D75): protocolo inexistente, chave errada e denúncia expurgada levam o mesmo tempo — a mesma
 * consulta, um argon2id (real ou fictício) e a mesma escrita na trilha. Diferença das medianas menor que 10% da menor,
 * com piso de 1 ms, em 40 amostras alternadas. Roda isolado (`npm run test:timing`).
 */
describe('Abertura do acompanhamento: tempo igual para toda recusa (timing)', () => {
  let t: TestApp;
  let report: { protocol: string; accessKey: string };
  let shredded: { protocol: string; accessKey: string };

  beforeAll(async () => {
    t = await createTrackingApp();
    report = await submitReport(t);
    shredded = await submitReport(t);
    await t.app
      .get(DataSource)
      .query(`UPDATE reports SET shredded_at = now(), wrapped_dek = NULL, content_enc = NULL WHERE protocol = $1`, [
        shredded.protocol,
      ]);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('diferença das medianas < 10% da menor (piso de 1 ms)', async () => {
    const SAMPLES = 40;
    const wrongKey = report.accessKey.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
    const bodies = {
      notFound: { protocol: 'DV-00000-00000', accessKey: report.accessKey },
      wrongKey: { protocol: report.protocol, accessKey: wrongKey },
      shredded: { protocol: shredded.protocol, accessKey: shredded.accessKey },
    };
    const time = async (body: object) => {
      const start = performance.now();
      await request(t.app.getHttpServer()).post(SESSIONS_URL).send(body).expect(401);
      return performance.now() - start;
    };
    for (const body of Object.values(bodies)) await time(body);
    const samples: Record<keyof typeof bodies, number[]> = { notFound: [], wrongKey: [], shredded: [] };
    const order = Object.keys(bodies) as Array<keyof typeof bodies>;
    for (let i = 0; i < SAMPLES; i++) {
      // Ordem girando a cada rodada, para nenhum caso pegar sempre a máquina "aquecida".
      for (let j = 0; j < order.length; j++) {
        const name = order[(i + j) % order.length];
        samples[name].push(await time(bodies[name]));
      }
    }
    const [a, b, c] = [median(samples.notFound), median(samples.wrongKey), median(samples.shredded)];
    const limitOf = (x: number, y: number) => Math.max(1, Math.min(x, y) * 0.1);
    process.stderr.write(
      `SC-003 (010): inexistente ${a.toFixed(2)} ms, chave errada ${b.toFixed(2)} ms, expurgada ${c.toFixed(2)} ms\n`,
    );
    expect(Math.abs(a - b)).toBeLessThan(limitOf(a, b));
    expect(Math.abs(a - c)).toBeLessThan(limitOf(a, c));
  }, 180_000);
});
