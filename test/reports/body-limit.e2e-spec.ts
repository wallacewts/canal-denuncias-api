import request from 'supertest';
import { createTestApp, type TestApp } from '../support/test-app.js';

const URL = '/api/public/v1/reports';
/** Caractere de 3 bytes em UTF-8 (1 unidade de texto para o zod). */
const WIDE = '€';
/** Caractere de controle: o JSON o escreve como `\u0001` (6 bytes por unidade de texto), o pior caso. */
const CONTROL = '\u0001';

/**
 * Limite do corpo JSON (feature 009, research R6, D70): o maior envio válido, com caracteres de controle (escapados
 * como `\u00XX`) e de 3 bytes, passa de 100 kB e cabe;
 * acima de 256 kB, 413 genérico sem eco.
 */
describe('Limite do corpo do envio (e2e)', () => {
  let t: TestApp;
  const send = (body: string) =>
    request(t.app.getHttpServer()).post(URL).set('Content-Type', 'application/json').send(body);

  beforeAll(async () => {
    t = await createTestApp({ vault: 'api' });
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('o maior corpo válido (todos os textos no limite, 20 envolvidos, caracteres escapados e de 3 bytes) é aceito', async () => {
    const body = JSON.stringify({
      reporterType: 'PARTNER',
      categoryCode: 'DATA_LEAK',
      description: `x${CONTROL.repeat(9_999)}`,
      occurredOn: '2026-11-01',
      location: WIDE.repeat(2_000),
      affectedSystems: WIDE.repeat(2_000),
      dataTypes: ['PERSONAL', 'FINANCIAL', 'CREDENTIALS', 'OTHER'],
      involved: Array.from({ length: 20 }, () => ({ name: WIDE.repeat(200), role: WIDE.repeat(200) })),
      howKnown: WIDE.repeat(2_000),
      evidenceNotes: WIDE.repeat(2_000),
    });
    expect(Buffer.byteLength(body)).toBeGreaterThan(100 * 1024);
    await send(body).expect(201);
  });

  it('corpo acima de 256 kB: 413 genérico, sem eco', async () => {
    const body = JSON.stringify({ reporterType: 'EMPLOYEE', description: `XQZ${'x'.repeat(270 * 1024)}` });
    const res = await send(body).expect(413);
    expect(JSON.stringify(res.body)).not.toContain('XQZ');
  });
});
