import { ClamavClient } from '../../src/infra/antivirus/clamav.client.js';
import { caseReport } from '../case-management/support.js';
import { EICAR } from '../support/fake-clamd.js';
import { dirtyPdf, noisyJpeg } from './samples.js';
import { createAttachmentsApp, reporterToken, uploadAsReporter, type AttachmentsApp } from './support.js';

const REAL = process.env.CLAMAV_REAL === '1';

/**
 * Contra o ClamAV real do profile `av` (feature 013, T040, D96): só com `CLAMAV_REAL=1`
 * (`docker compose -f docker-compose.dev.yml --profile av up -d clamav`). Mede também o SC-008 (10 MB em até 10 s).
 */
describe.runIf(REAL)('Anexos com o ClamAV real (opcional)', () => {
  let t: AttachmentsApp;

  beforeAll(async () => {
    const real = new ClamavClient({
      host: process.env.CLAMAV_HOST ?? 'localhost',
      port: Number(process.env.CLAMAV_PORT ?? 3310),
      timeoutMs: 60_000,
    });
    t = await createAttachmentsApp({ overrides: [{ provide: ClamavClient, useValue: real }] });
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  it('EICAR recusado e PDF limpo aceito', async () => {
    const token = await reporterToken(t, await caseReport(t));
    const infected = await uploadAsReporter(t, token, EICAR, { filename: 'eicar.txt' });
    expect(infected.status).toBe(422);
    expect((await uploadAsReporter(t, token, await dirtyPdf(2), { filename: 'ok.pdf' })).status).toBe(201);
  }, 60_000);

  it('SC-008: arquivo perto de 10 MB aceito em até 10 s', async () => {
    const token = await reporterToken(t, await caseReport(t));
    const photo = await noisyJpeg(3000, 3000, 95);
    expect(photo.length).toBeGreaterThan(5 * 1024 * 1024);
    expect(photo.length).toBeLessThan(10 * 1024 * 1024);
    const started = performance.now();
    const res = await uploadAsReporter(t, token, photo, { filename: 'grande.jpg' });
    const elapsed = performance.now() - started;
    expect(res.status).toBe(201);
    console.info(`SC-008: ${(photo.length / 1048576).toFixed(1)} MB em ${Math.round(elapsed)} ms`);
    expect(elapsed).toBeLessThan(10_000);
  }, 60_000);
});
