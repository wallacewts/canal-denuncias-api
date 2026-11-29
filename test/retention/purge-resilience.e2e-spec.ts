import { Logger } from '@nestjs/common';
import { vi } from 'vitest';
import { Role } from '../../src/common/enums/role.enum.js';
import { StorageService } from '../../src/infra/storage/storage.service.js';
import { RetentionPurgeService } from '../../src/modules/retention/retention-purge.service.js';
import { session } from '../case-management/support.js';
import type { StaffSession } from '../users/support.js';
import {
  actions,
  closedReport,
  contentCounts,
  createRetentionApp,
  objectsLeft,
  populate,
  retentionRow,
  runPurge,
  type RetentionApp,
} from './support.js';

/**
 * Expurgo idempotente e seguro sob concorrência (US1, FR-004 a FR-006, SC-003; D113, D114): falha numa denúncia não
 * para as outras e é retomada na próxima execução; expurgo iniciado e não terminado é concluído; duas execuções ao mesmo
 * tempo expurgam cada denúncia uma única vez.
 */
describe('Expurgo: falhas e concorrência (e2e)', () => {
  let t: RetentionApp;
  let staff: StaffSession;

  beforeAll(async () => {
    t = await createRetentionApp();
    staff = await session(t, Role.COMPLIANCE_MANAGER);
  }, 120_000);

  afterAll(async () => {
    await t?.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('storage fora numa denúncia: as outras seguem; a que falhou fica marcada e é expurgada na próxima execução', async () => {
    const failing = await closedReport(t, -3);
    const failingData = await populate(t, failing.id, staff.id);
    const ok = await closedReport(t, -2);
    await populate(t, ok.id, staff.id);
    const storage = t.app.get(StorageService);
    const original = storage.deleteMany.bind(storage);
    vi.spyOn(storage, 'deleteMany').mockImplementation(async (keys) => {
      if (keys.some((k) => failingData.storageKeys.includes(k))) throw new Error('storage fora do ar');
      return original(keys);
    });
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    expect(await runPurge(t)).toEqual({ shredded: 1, failed: 1 });
    const stuck = await retentionRow(t, failing.id);
    expect(stuck.shredding_started_at).not.toBeNull();
    expect(stuck.shredded_at).toBeNull();
    expect(stuck.wrapped_dek).not.toBeNull();
    expect(await objectsLeft(t, failingData.storageKeys)).toBe(2);
    expect((await retentionRow(t, ok.id)).shredded_at).not.toBeNull();
    // Log só com o id e o nome do erro, nunca a mensagem (que poderia trazer dados).
    expect(JSON.stringify(warn.mock.calls)).not.toContain('storage fora do ar');
    expect(JSON.stringify(warn.mock.calls)).toContain(failing.id);
    expect((await actions(t, 'RETENTION_RUN')).at(-1)).toMatchObject({ metadata: { shredded: 1, failed: 1 } });

    vi.restoreAllMocks();
    expect(await runPurge(t)).toEqual({ shredded: 1, failed: 0 });
    expect((await retentionRow(t, failing.id)).shredded_at).not.toBeNull();
    expect(await objectsLeft(t, failingData.storageKeys)).toBe(0);
    expect(await contentCounts(t, failing.id)).toMatchObject({ attachments: 0, messages: 0, reporter_identities: 0 });
  });

  it('expurgo iniciado e não terminado é concluído, mesmo que o prazo pareça não ter vencido', async () => {
    const started = await closedReport(t, 30);
    await populate(t, started.id, staff.id);
    await t.ds.query(`UPDATE reports SET shredding_started_at = $2 WHERE id = $1`, [started.id, t.reportsClock.now()]);
    expect(await runPurge(t)).toEqual({ shredded: 1, failed: 0 });
    expect((await retentionRow(t, started.id)).shredded_at).not.toBeNull();
  });

  it('duas execuções ao mesmo tempo: uma pula (trava) e cada denúncia é expurgada uma vez', async () => {
    const reports = [await closedReport(t, -1), await closedReport(t, -1), await closedReport(t, -1)];
    const before = (await actions(t, 'REPORT_SHREDDED')).length;
    const results = await Promise.all([runPurge(t), runPurge(t)]);
    const shredded = results.reduce((sum, r) => sum + ('shredded' in r ? r.shredded : 0), 0);
    expect(shredded).toBe(3);
    expect((await actions(t, 'REPORT_SHREDDED')).length - before).toBe(3);
    for (const r of reports) expect((await retentionRow(t, r.id)).shredded_at).not.toBeNull();
  });

  it('a mesma denúncia em duas chamadas simultâneas (sem a trava da execução): um único REPORT_SHREDDED', async () => {
    const report = await closedReport(t, -1);
    await populate(t, report.id, staff.id);
    const service = t.app.get(RetentionPurgeService);
    const now = t.reportsClock.now();
    const done = await Promise.all([service.shredReport(report.id, now), service.shredReport(report.id, now)]);
    expect(done.filter(Boolean)).toHaveLength(1);
    const rows = (await actions(t, 'REPORT_SHREDDED')).filter((r) => r.resource_id === report.id);
    expect(rows).toHaveLength(1);
  });
});
