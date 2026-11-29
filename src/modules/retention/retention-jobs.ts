/** Jobs da retenção na fila `maintenance` (D114): payload vazio, nada da denúncia vai para o Redis. */
export const RETENTION_JOBS = {
  purge: 'retention-purge',
  cleanup: 'retention-cleanup',
} as const;

export type RetentionJob = (typeof RETENTION_JOBS)[keyof typeof RETENTION_JOBS];

/** Ids dos job schedulers (iguais aos nomes dos jobs): `upsertJobScheduler` é idempotente por id. */
export const RETENTION_SCHEDULERS = {
  purge: { id: 'retention-purge', env: 'RETENTION_PURGE_CRON', job: RETENTION_JOBS.purge },
  cleanup: { id: 'retention-cleanup', env: 'RETENTION_CLEANUP_CRON', job: RETENTION_JOBS.cleanup },
} as const;

/** Chaves das travas consultivas do Postgres, uma por rotina ("RETP" e "RETC"). */
export const RETENTION_LOCKS = {
  purge: 0x52_45_54_50,
  cleanup: 0x52_45_54_43,
} as const;

export interface PurgeResult {
  shredded: number;
  failed: number;
}

export interface CleanupResult {
  sessionsDeleted: number;
  revealRequestsExpired: number;
}

/** Outra execução da mesma rotina está em andamento (trava ocupada): nada foi feito, nada vai para a trilha. */
export interface SkippedRun {
  skipped: true;
}
