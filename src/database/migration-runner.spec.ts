import { describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { MIGRATION_LOCK, runMigrationsWithLock } from './migration-runner.js';

function fakeDataSource(run: () => Promise<Array<{ name: string }>>) {
  const calls: string[] = [];
  const runner = {
    connect: vi.fn(async () => void calls.push('connect')),
    query: vi.fn(async (sql: string, params: unknown[]) => void calls.push(`${sql} ${String(params[0])}`)),
    release: vi.fn(async () => void calls.push('release')),
  };
  const ds = {
    isInitialized: false,
    initialize: vi.fn(async () => void calls.push('initialize')),
    createQueryRunner: vi.fn(() => runner),
    runMigrations: vi.fn(async (opts: unknown) => {
      calls.push(`run ${JSON.stringify(opts)}`);
      return run();
    }),
    destroy: vi.fn(async () => void calls.push('destroy')),
  };
  return { ds: ds as unknown as DataSource, calls };
}

describe('runMigrationsWithLock', () => {
  it('toma a trava antes de migrar, solta depois e devolve os nomes aplicados', async () => {
    const { ds, calls } = fakeDataSource(async () => [{ name: 'A1' }, { name: 'B2' }]);
    await expect(runMigrationsWithLock(ds)).resolves.toEqual(['A1', 'B2']);
    expect(calls).toEqual([
      'initialize',
      'connect',
      `SELECT pg_advisory_lock($1) ${MIGRATION_LOCK}`,
      'run {"transaction":"all"}',
      `SELECT pg_advisory_unlock($1) ${MIGRATION_LOCK}`,
      'release',
      'destroy',
    ]);
  });

  it('solta a trava e fecha a conexão quando a migration falha', async () => {
    const { ds, calls } = fakeDataSource(async () => {
      throw new Error('falhou');
    });
    await expect(runMigrationsWithLock(ds)).rejects.toThrow('falhou');
    expect(calls.slice(-3)).toEqual([`SELECT pg_advisory_unlock($1) ${MIGRATION_LOCK}`, 'release', 'destroy']);
  });
});
