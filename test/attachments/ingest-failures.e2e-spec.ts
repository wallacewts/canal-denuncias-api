import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { QUEUES } from '../../src/infra/queue/queue.module.js';
import { AuditAction } from '../../src/modules/audit/audit-action.enum.js';
import { AuditService } from '../../src/modules/audit/audit.service.js';
import { caseReport } from '../case-management/support.js';
import {
  attachmentRows,
  createAttachment,
  createAttachmentsApp,
  objectExists,
  reporterToken,
  uploadAsReporter,
  type AttachmentsApp,
} from './support.js';

describe('Anexos: falhas no meio do caminho (feature 013, US1, FR-008, FR-021)', () => {
  let t: AttachmentsApp;
  let queue: Queue;
  const putKeys: string[] = [];

  beforeAll(async () => {
    t = await createAttachmentsApp();
    queue = t.app.get<Queue>(getQueueToken(QUEUES.attachments));
    const original = t.storage.put.bind(t.storage);
    vi.spyOn(t.storage, 'put').mockImplementation((key, body, length) => {
      putKeys.push(key);
      return original(key, body, length);
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await t?.close();
  });

  beforeEach(() => {
    putKeys.length = 0;
  });

  async function openReport(status = 'RECEIVED') {
    const reportId = await caseReport(t, { status });
    return { reportId, token: await reporterToken(t, reportId) };
  }

  it('falha na trilha depois do put → objeto apagado, nenhuma linha', async () => {
    const { reportId, token } = await openReport();
    const audit = t.app.get(AuditService);
    const original = audit.record.bind(audit);
    const spy = vi.spyOn(audit, 'record').mockImplementation((entry, manager) => {
      if (entry.action === AuditAction.ATTACHMENT_UPLOADED) return Promise.reject(new Error('falha simulada'));
      return original(entry, manager);
    });
    try {
      const res = await uploadAsReporter(t, token, Buffer.from('conteúdo'));
      expect(res.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(putKeys).toHaveLength(1);
    expect(await objectExists(t, putKeys[0])).toBe(false);
    expect(await attachmentRows(t, reportId)).toHaveLength(0);
  });

  it('falha também no delete → a verificação de órfão fica agendada só com a chave do objeto', async () => {
    const { token } = await openReport();
    const audit = t.app.get(AuditService);
    const original = audit.record.bind(audit);
    const recordSpy = vi.spyOn(audit, 'record').mockImplementation((entry, manager) => {
      if (entry.action === AuditAction.ATTACHMENT_UPLOADED) return Promise.reject(new Error('falha simulada'));
      return original(entry, manager);
    });
    const deleteSpy = vi.spyOn(t.storage, 'delete').mockRejectedValue(new Error('storage fora'));
    try {
      expect((await uploadAsReporter(t, token, Buffer.from('conteúdo'))).status).toBe(500);
    } finally {
      recordSpy.mockRestore();
      deleteSpy.mockRestore();
    }
    const [key] = putKeys;
    expect(await objectExists(t, key)).toBe(true);
    const job = await queue.getJob(`attachment-orphan-check.${key}`);
    expect(job?.data).toEqual({ storageKey: key });
    expect(job?.opts.delay).toBe(3_600_000);
    await job?.remove();
    await t.storage.delete(key);
  });

  it('sucesso → a verificação agendada é retirada', async () => {
    const { token } = await openReport();
    expect((await uploadAsReporter(t, token, Buffer.from('ok'))).status).toBe(201);
    expect(await queue.getJob(`attachment-orphan-check.${putKeys[0]}`)).toBeUndefined();
  });

  it('fila indisponível → 503 antes do put', async () => {
    const { reportId, token } = await openReport();
    const spy = vi.spyOn(queue, 'add').mockRejectedValue(new Error('redis fora'));
    try {
      expect((await uploadAsReporter(t, token, Buffer.from('x'))).status).toBe(503);
    } finally {
      spy.mockRestore();
    }
    expect(putKeys).toHaveLength(0);
    expect(await attachmentRows(t, reportId)).toHaveLength(0);
  });

  it('dois envios simultâneos com uma vaga → um 201 e um 409; só um objeto fica', async () => {
    const { reportId, token } = await openReport();
    for (let i = 0; i < 4; i++) await createAttachment(t, { reportId });
    putKeys.length = 0;
    const results = await Promise.all([
      uploadAsReporter(t, token, Buffer.from('primeiro')),
      uploadAsReporter(t, token, Buffer.from('segundo')),
    ]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
    expect(await attachmentRows(t, reportId)).toHaveLength(5);
    const alive = await Promise.all(putKeys.map((k) => objectExists(t, k)));
    expect(alive.filter(Boolean)).toHaveLength(putKeys.length === 2 ? 1 : putKeys.length);
  });

  it('envio simultâneo ao encerramento → coerente (10 repetições)', async () => {
    for (let i = 0; i < 10; i++) {
      const { reportId, token } = await openReport('UNDER_INVESTIGATION');
      const close = t.ds.transaction(async (m) => {
        await m.query(`SELECT 1 FROM reports WHERE id = $1 FOR UPDATE`, [reportId]);
        await m.query(
          `UPDATE reports SET status = 'CONCLUDED', outcome = 'SUBSTANTIATED', due_at = NULL, closed_at = now(),
                  retention_until = now() + interval '365 days' WHERE id = $1`,
          [reportId],
        );
      });
      const [res] = await Promise.all([uploadAsReporter(t, token, Buffer.from(`corrida ${i}`)), close]);
      const rows = await attachmentRows(t, reportId);
      if (res.status === 201) expect(rows).toHaveLength(1);
      else {
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('REPORT_CLOSED');
        expect(rows).toHaveLength(0);
      }
    }
  });

  it('nenhum arquivo novo no diretório temporário durante os envios', async () => {
    const before = new Set(readdirSync(tmpdir()));
    const { token } = await openReport();
    for (let i = 0; i < 3; i++) await uploadAsReporter(t, token, Buffer.from(`sem disco ${i}`), { filename: 'x.txt' });
    const created = readdirSync(tmpdir()).filter((f) => !before.has(f));
    expect(created).toEqual([]);
  });
});
