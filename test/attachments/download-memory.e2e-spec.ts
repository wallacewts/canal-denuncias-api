import { createHash, randomBytes } from 'node:crypto';
import request from 'supertest';
import { Role } from '../../src/common/enums/role.enum.js';
import { ADMIN_REPORTS, caseReport, session } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import { createAttachment, createAttachmentsApp, type AttachmentsApp } from './support.js';

/** Download que só calcula o sha256 do corpo (o cliente de teste não guarda o arquivo). */
function hashedDownload(t: AttachmentsApp, who: StaffSession, reportId: string, id: string) {
  return request(t.app.getHttpServer())
    .get(`${ADMIN_REPORTS}/${reportId}/attachments/${id}/content`)
    .set('Cookie', who.cookie)
    .buffer(true)
    .parse((res, cb) => {
      const hash = createHash('sha256');
      res.on('data', (c: Buffer) => hash.update(c));
      res.on('end', () => cb(null, hash.digest('hex')));
    });
}

const MB = 1024 * 1024;

describe('Anexos: download em fluxo (feature 013, US2, FR-017)', () => {
  let t: AttachmentsApp;
  let manager: StaffSession;

  beforeAll(async () => {
    t = await createAttachmentsApp();
    manager = await session(t, Role.COMPLIANCE_MANAGER);
  });

  afterAll(async () => {
    await t?.close();
  });

  it('8 downloads simultâneos de 20 MiB: a memória não cresce com o tamanho dos arquivos', async () => {
    const reportId = await caseReport(t, { status: 'UNDER_INVESTIGATION' });
    const content = randomBytes(20 * MB);
    const files = [];
    for (let i = 0; i < 8; i++)
      files.push(await createAttachment(t, { reportId, content, mimeType: 'application/pdf' }));
    global.gc?.();
    const base = process.memoryUsage().rss;
    let peak = base;
    const timer = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 20);
    try {
      const expected = createHash('sha256').update(content).digest('hex');
      const results = await Promise.all(files.map((f) => hashedDownload(t, manager, reportId, f.id)));
      for (const res of results) {
        expect(res.status).toBe(200);
        expect(res.body).toBe(expected);
      }
    } finally {
      clearInterval(timer);
    }
    // Os buffers do fluxo (sockets do S3 e da resposta, blocos de 64 KiB) ficam em ~80 MiB para 8 downloads; guardar o
    // arquivo inteiro no servidor somaria 160 a 320 MiB (8 arquivos de 20 MiB, cifrado e decifrado).
    expect(peak - base).toBeLessThan(128 * MB);
  }, 120_000);
});
