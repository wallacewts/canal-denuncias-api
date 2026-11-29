import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import { caseReport } from '../case-management/support.js';
import { IngestSlots } from '../../src/modules/attachments/attachment-upload.interceptor.js';
import { hugeDimensionsJpeg } from './samples.js';
import { createAttachmentsApp, reporterToken, uploadAsReporter, type AttachmentsApp } from './support.js';

const MB = 1024 * 1024;

/**
 * Coleta de lixo de verdade antes da base (feature 017, R6): o e2e roda sem `--expose-gc`, e o `global.gc?.()` de antes
 * não fazia nada, deixando na base o lixo de antes da medição. A flag vale só a partir daqui, neste processo de teste.
 */
setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

/** JPEG de 24 MP com ruído, perto de 10 MB (o pior caso de memória: decodificação inteira para aplicar a orientação). */
async function heavyJpeg(): Promise<Buffer> {
  return sharp({
    create: {
      width: 4890,
      height: 4890,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 25 },
    },
  })
    .jpeg({ quality: 85 })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

/**
 * SC-006 da feature 013: teto de 520 MB, inalterado. Mede o crescimento do RSS do processo na primeira rajada (fria, sem
 * aquecimento), com o antivírus falso sem guardar cópias do arquivo (ele roda dentro do processo do teste; em produção o
 * ClamAV é outro container). Investigação e números em specs/017-contract-adjustments/research.md (R6) e D121.
 */
describe('Anexos: memória e teto de simultâneos (feature 013, SC-006, H1, M4)', () => {
  let t: AttachmentsApp;

  beforeAll(async () => {
    t = await createAttachmentsApp({ clamd: { keepPayload: false } });
  });

  afterAll(async () => {
    await t?.close();
  });

  it('4 envios simultâneos de JPEG de 24 MP: crescimento da memória abaixo de 520 MB', async () => {
    const photo = await heavyJpeg();
    expect(photo.length).toBeLessThan(10 * MB);
    const tokens = await Promise.all(Array.from({ length: 4 }, async () => reporterToken(t, await caseReport(t))));
    collectGarbage();
    const base = process.memoryUsage().rss;
    let peak = base;
    const timer = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 20);
    try {
      const results = await Promise.all(
        tokens.map((token) => uploadAsReporter(t, token, photo, { filename: 'f.jpg' })),
      );
      expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    } finally {
      clearInterval(timer);
    }
    expect(peak - base).toBeLessThan(520 * MB);
  }, 120_000);

  it('teto ocupado (antivírus retendo 4 envios) → o quinto recebe 503 ATTACHMENTS_BUSY com Retry-After', async () => {
    expect(t.app.get(IngestSlots).inUse).toBe(0);
    t.clamd.mode = 'hold';
    const scansBefore = t.clamd.scans;
    const tokens = await Promise.all(Array.from({ length: 5 }, async () => reporterToken(t, await caseReport(t))));
    const held = tokens.slice(0, 4).map((token) => uploadAsReporter(t, token, Buffer.from('retido')).then((r) => r));
    while (t.clamd.scans < scansBefore + 4) await new Promise((r) => setTimeout(r, 20));
    const fifth = await uploadAsReporter(t, tokens[4], Buffer.from('quinto'));
    expect(fifth.status).toBe(503);
    expect(fifth.body.code).toBe('ATTACHMENTS_BUSY');
    expect(fifth.headers['retry-after']).toBe('5');
    expect(fifth.headers['cache-control']).toBe('no-store');
    t.clamd.release();
    t.clamd.mode = 'scan';
    expect((await Promise.all(held)).map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect((await uploadAsReporter(t, tokens[4], Buffer.from('agora vai'))).status).toBe(201);
  });

  it('imagem de 25 MP é recusada (415) sem decodificar', async () => {
    const token = await reporterToken(t, await caseReport(t));
    const res = await uploadAsReporter(t, token, await hugeDimensionsJpeg(5000, 5000), { filename: 'g.jpg' });
    expect(res.status).toBe(415);
  });
});
