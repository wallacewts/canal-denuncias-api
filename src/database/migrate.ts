import dataSource from './data-source.js';
import { runMigrationsWithLock } from './migration-runner.js';

/**
 * Aplica as migrations pendentes com o perfil app_migrator (`npm run migration:run` e o modo `migrate` dos entrypoints
 * de dev e de produção). Só nomes de migration vão para o log.
 */
try {
  const applied = await runMigrationsWithLock(dataSource);
  console.log(
    applied.length === 0
      ? 'Nenhuma migration pendente.'
      : `Migrations aplicadas (${applied.length}): ${applied.join(', ')}`,
  );
} catch (error) {
  console.error('Falha ao aplicar as migrations:', error instanceof Error ? error.message : 'erro desconhecido');
  process.exitCode = 1;
}
