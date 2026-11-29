import type { DataSource } from 'typeorm';

/** Chave da trava consultiva das migrations ("MIGR"): duas instâncias subindo juntas nunca migram ao mesmo tempo. */
export const MIGRATION_LOCK = 0x4d_49_47_52;

/**
 * Aplica as migrations pendentes com a trava consultiva de sessão numa conexão própria. Quem chega depois espera a
 * trava e, quando entra, não encontra nada pendente. A trava sai no fim, com sucesso ou erro; a conexão fecha junto.
 * Devolve os nomes das migrations aplicadas.
 */
export async function runMigrationsWithLock(ds: DataSource): Promise<string[]> {
  if (!ds.isInitialized) await ds.initialize();
  try {
    const runner = ds.createQueryRunner();
    await runner.connect();
    try {
      await runner.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
      try {
        const applied = await ds.runMigrations({ transaction: 'all' });
        return applied.map((m) => m.name);
      } finally {
        await runner.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]);
      }
    } finally {
      await runner.release();
    }
  } finally {
    await ds.destroy();
  }
}
