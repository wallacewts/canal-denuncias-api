import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { KEY_SERVICE } from '../../src/infra/vault/key-service.js';
import { QUEUES } from '../../src/infra/queue/queue.module.js';
import { AttachmentOrphanProcessor } from '../../src/modules/attachments/attachment-orphan.processor.js';
import { AttachmentsService } from '../../src/modules/attachments/attachments.service.js';
import { caseReport } from '../case-management/support.js';
import {
  attachmentRows,
  createAttachment,
  createAttachmentsApp,
  objectExists,
  type AttachmentsApp,
} from './support.js';

describe('Anexos: expurgo e órfãos (feature 013, US4, ATT-05, D100)', () => {
  let t: AttachmentsApp;

  beforeAll(async () => {
    t = await createAttachmentsApp();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await t?.close();
  });

  it('deleteAllForReport apaga todos os objetos da denúncia e nenhum de outra; é repetível; não usa o cofre', async () => {
    const reportId = await caseReport(t);
    const other = await caseReport(t);
    const mine = [await createAttachment(t, { reportId }), await createAttachment(t, { reportId })];
    const keep = await createAttachment(t, { reportId: other });
    await t.storage.delete(mine[1].storageKey); // um objeto que já não existe
    await t.ds.query(`UPDATE reports SET wrapped_dek = NULL, content_enc = NULL, shredded_at = now() WHERE id = $1`, [
      reportId,
    ]);
    const keys = t.app.get(KEY_SERVICE) as { decryptDataKey: unknown };
    const vault = vi.spyOn(keys as { decryptDataKey: (...a: unknown[]) => unknown }, 'decryptDataKey');
    const service = t.app.get(AttachmentsService);
    await service.deleteAllForReport(reportId);
    await service.deleteAllForReport(reportId);
    expect(vault).not.toHaveBeenCalled();
    for (const a of mine) expect(await objectExists(t, a.storageKey)).toBe(false);
    expect(await objectExists(t, keep.storageKey)).toBe(true);
    expect(await attachmentRows(t, reportId)).toHaveLength(2);
    await service.deleteAllForReport(randomUUID());
  });

  it('verificação de órfão: objeto sem linha é apagado; com linha, fica', async () => {
    const processor = t.app.get(AttachmentOrphanProcessor);
    const orphan = randomUUID();
    await t.storage.put(orphan, Readable.from([Buffer.from('cifrado qualquer')]));
    expect(await processor.check(orphan)).toEqual({ deleted: true });
    expect(await objectExists(t, orphan)).toBe(false);
    expect(await processor.check(orphan)).toEqual({ deleted: true });

    const reportId = await caseReport(t);
    const kept = await createAttachment(t, { reportId });
    expect(await processor.check(kept.storageKey)).toEqual({ deleted: false });
    expect(await objectExists(t, kept.storageKey)).toBe(true);
  });

  it('o processador roda pela fila (atraso zero) e o job só leva a chave', async () => {
    const queue = t.app.get<Queue>(getQueueToken(QUEUES.attachments));
    const orphan = randomUUID();
    await t.storage.put(orphan, Readable.from([Buffer.from('x')]));
    const job = await queue.add('attachment-orphan-check', { storageKey: orphan });
    expect(job.data).toEqual({ storageKey: orphan });
    for (let i = 0; i < 100 && (await objectExists(t, orphan)); i++) await new Promise((r) => setTimeout(r, 50));
    expect(await objectExists(t, orphan)).toBe(false);
  });
});
