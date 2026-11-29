import type { DataSource } from 'typeorm';

/**
 * Uma execução por vez em todo o sistema (D114): trava consultiva de sessão do Postgres numa conexão própria, tomada sem
 * esperar. Ocupada → `null` (quem chama responde `skipped`). Cobre execução agendada e manual juntas, duas instâncias e
 * job reprocessado depois de travar; as travas de linha do expurgo garantem a correção mesmo sem ela.
 */
export async function withRetentionLock<T>(ds: DataSource, key: number, fn: () => Promise<T>): Promise<T | null> {
  const runner = ds.createQueryRunner();
  await runner.connect();
  try {
    const [{ locked }] = (await runner.query('SELECT pg_try_advisory_lock($1) AS locked', [key])) as Array<{
      locked: boolean;
    }>;
    if (!locked) return null;
    try {
      return await fn();
    } finally {
      await runner.query('SELECT pg_advisory_unlock($1)', [key]);
    }
  } finally {
    await runner.release();
  }
}
