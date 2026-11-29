import { Logger } from '@nestjs/common';
import { RetentionPurgeService } from './retention-purge.service.js';

const NOW = new Date('2026-11-28T06:00:00.000Z');
const A = '0190a6e2-7c1b-7d3e-9f00-000000000001';
const B = '0190a6e2-7c1b-7d3e-9f00-000000000002';

/** Dublês do banco, do storage, da identificação e da trilha que registram a ordem das chamadas. */
function setup(options: { locked?: boolean; failStorageFor?: string; startAffects?: number } = {}) {
  const order: string[] = [];
  const manager = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) {
        order.push('lock');
        return [{ shredded_at: null, shredding_started_at: NOW }];
      }
      if (sql.startsWith('UPDATE reports SET content_enc')) {
        order.push('shred');
        return [[], 1];
      }
      return [[], 0];
    }),
  };
  const runner = {
    connect: vi.fn(),
    release: vi.fn(),
    query: vi.fn(async (sql: string) => (sql.includes('pg_try') ? [{ locked: options.locked ?? true }] : [])),
  };
  const ds = {
    createQueryRunner: () => runner,
    query: vi.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes('SELECT id::text AS id'))
        return [
          { id: A, micros: '1' },
          { id: B, micros: '2' },
        ];
      if (sql.includes('shredding_started_at = COALESCE')) {
        order.push(`start:${String(params[1])}`);
        return [[], options.startAffects ?? 1];
      }
      return [];
    }),
    transaction: vi.fn(async (fn: (m: typeof manager) => Promise<unknown>) => fn(manager)),
  };
  const attachments = {
    deleteAllForReport: vi.fn(async (id: string) => {
      order.push(`storage:${id}`);
      if (id === options.failStorageFor) throw new Error('XQZ storage');
    }),
  };
  const identity = { deleteAllForReport: vi.fn(async () => ({ requests: 0, identity: 0 })) };
  const audit = { record: vi.fn(async (entry: { action: string }) => order.push(`audit:${entry.action}`)) };
  const service = new RetentionPurgeService(
    ds as never,
    audit as never,
    attachments as never,
    identity as never,
    { now: () => NOW } as never,
  );
  return { service, order, audit, attachments };
}

describe('RetentionPurgeService (D113, D114)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('cada denúncia: início → storage → transação (trava, apaga, REPORT_SHREDDED); no fim, RETENTION_RUN', async () => {
    const { service, order } = setup();
    expect(await service.run()).toEqual({ shredded: 2, failed: 0 });
    expect(order).toEqual([
      `start:${A}`,
      `storage:${A}`,
      'lock',
      'shred',
      'audit:REPORT_SHREDDED',
      `start:${B}`,
      `storage:${B}`,
      'lock',
      'shred',
      'audit:REPORT_SHREDDED',
      'audit:RETENTION_RUN',
    ]);
  });

  it('falha no storage: conta, loga só id e nome do erro e segue para a próxima', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, order } = setup({ failStorageFor: A });
    expect(await service.run()).toEqual({ shredded: 1, failed: 1 });
    expect(order).not.toContain('audit:REPORT_SHREDDED:' + A);
    expect(order.filter((o) => o === 'shred')).toHaveLength(1);
    expect(JSON.stringify(warn.mock.calls)).toContain(A);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('XQZ');
  });

  it('início sem linha (hold ligado no meio, já expurgada): pula sem tocar no storage', async () => {
    const { service, attachments } = setup({ startAffects: 0 });
    expect(await service.run()).toEqual({ shredded: 0, failed: 0 });
    expect(attachments.deleteAllForReport).not.toHaveBeenCalled();
  });

  it('trava ocupada: skipped, sem tocar em nada e sem trilha', async () => {
    const { service, audit, attachments } = setup({ locked: false });
    expect(await service.run()).toEqual({ skipped: true });
    expect(audit.record).not.toHaveBeenCalled();
    expect(attachments.deleteAllForReport).not.toHaveBeenCalled();
  });
});
