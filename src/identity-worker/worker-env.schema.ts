import { z } from 'zod';

const optional = () => z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional());
const file = () => z.string().min(1);

/**
 * Ambiente do identity-worker (D105), separado do da API: só o que o processo isolado usa. Inválido ou inseguro, o
 * processo não sobe; a mensagem cita só o nome da variável, nunca o valor.
 */
export const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    IDENTITY_WORKER_HOST: z.string().min(1).default('0.0.0.0'),
    IDENTITY_WORKER_PORT: z.coerce.number().int().min(0).max(65_535).default(8443),
    /** Perfil `app_identity_worker` (D102): só lê identificações e pedidos e insere na trilha. */
    IDENTITY_WORKER_DATABASE_URL: z.url(),
    DATABASE_SSL: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    VAULT_ADDR: z.url(),
    VAULT_TOKEN: optional(),
    VAULT_ROLE_ID: optional(),
    VAULT_SECRET_ID: optional(),
    VAULT_TIMEOUT_MS: z.coerce.number().int().min(100).max(5000).default(2000),
    IDENTITY_WORKER_TLS_CA_FILE: file(),
    IDENTITY_WORKER_TLS_CERT_FILE: file(),
    IDENTITY_WORKER_TLS_KEY_FILE: file(),
    /** Nome (CN ou SAN DNS) que o certificado do cliente precisa ter. */
    IDENTITY_WORKER_CLIENT_NAME: z
      .string()
      .regex(/^[a-z0-9.-]{1,253}$/)
      .default('canal-denuncias-api'),
  })
  .superRefine((env, ctx) => {
    const production = env.NODE_ENV === 'production';
    if (production && env.VAULT_TOKEN) {
      ctx.addIssue({ code: 'custom', path: ['VAULT_TOKEN'], message: 'não é aceito em produção (use AppRole)' });
    }
    if (production || !env.VAULT_TOKEN) {
      for (const name of ['VAULT_ROLE_ID', 'VAULT_SECRET_ID'] as const) {
        if (!env[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'obrigatório sem VAULT_TOKEN' });
      }
    }
  });

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/** Valida o ambiente; o erro lista só os nomes das variáveis e o motivo. */
export function parseWorkerEnv(source: Record<string, string | undefined>): WorkerEnv {
  const result = workerEnvSchema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  throw new Error(`Ambiente inválido do identity-worker: ${problems.join('; ')}`);
}
