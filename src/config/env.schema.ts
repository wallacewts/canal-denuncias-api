import { z } from 'zod';

/**
 * Credencial opcional em que vazio vale como ausente. Permite sobrescrever o `.env` na linha de comando, por exemplo
 * `VAULT_TOKEN= VAULT_ROLE_ID=... npm run cli -- rewrap-keys` com o perfil de manutenção (feature 002, D43).
 */
function optionalSecret() {
  return z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional());
}

const MIN_SECRET_BYTES = 32;
const PRODUCTION_MIN_HASH_LOG_N = 17;

const secret = z
  .string()
  .refine((v) => Buffer.byteLength(v, 'utf8') >= MIN_SECRET_BYTES, `precisa ter no mínimo ${MIN_SECRET_BYTES} bytes`);

const port = z.coerce.number().int().min(1).max(65_535);

const positiveInt = (defaultValue: number) => z.coerce.number().int().positive().default(defaultValue);

const boolFlag = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((v) => v === 'true');

/**
 * Variáveis de ambiente validadas na inicialização (contracts/environment.md). Uma variável obrigatória ausente
 * ou insegura impede a API de subir, em vez de falhar na primeira requisição que precisar dela.
 */
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: port.default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

    /** Origens permitidas no CORS, separadas por vírgula (portal e backoffice). */
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:4200,http://localhost:4300')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),

    /** A API usa o perfil app_runtime. O job de migrations usa app_migrator. */
    DATABASE_URL: z.url(),
    DATABASE_SSL: boolFlag('false'),

    REDIS_URL: z.url().refine((v) => /^rediss?:\/\//.test(v), 'precisa começar com redis:// ou rediss://'),

    VAULT_ADDR: z.url(),
    /** Só fora de produção. Em produção, a presença dele recusa a inicialização. */
    VAULT_TOKEN: optionalSecret(),
    /** AppRole: obrigatório em produção. */
    VAULT_ROLE_ID: optionalSecret(),
    VAULT_SECRET_ID: optionalSecret(),
    VAULT_TIMEOUT_MS: z.coerce.number().int().min(100).max(5000).default(2000),

    S3_ENDPOINT: z.url(),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: boolFlag('true'),

    SMTP_HOST: z.string().min(1),
    SMTP_PORT: port,
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASSWORD: z.string().min(1).optional(),
    SMTP_FROM: z.string().min(1).optional(),
    /** TLS direto (porta 465) e exigência de STARTTLS no envio de e-mail (feature 015, D108). */
    SMTP_SECURE: boolFlag('false'),
    SMTP_REQUIRE_TLS: boolFlag('false'),
    /** Transporte dos e-mails (D108): `memory` só com NODE_ENV=test, para os testes não dependerem do Mailpit. */
    MAIL_TRANSPORT: z.enum(['smtp', 'memory']).default('smtp'),
    /** URL base do backoffice no link dos e-mails (D111): só a raiz, nunca caminho de denúncia. Obrigatória em produção. */
    BACKOFFICE_URL: z
      .url()
      .refine((v) => /^https?:\/\//.test(v), 'precisa começar com http:// ou https://')
      .optional(),
    /** Horário do resumo diário de prazos (D112): cron de 5 campos no fuso de São Paulo, ou `off` para desligar. */
    NOTIFICATIONS_SLA_DIGEST_CRON: z
      .string()
      .regex(/^(off|[\d*,/-]+( [\d*,/-]+){4})$/, 'use uma expressão cron de 5 campos ou off')
      .default('0 8 * * *'),

    /**
     * Expurgo por retenção e limpeza de dados auxiliares (D114): cron de 5 campos no fuso de São Paulo, ou `off` para
     * desligar o agendamento (o comando `retention-run` continua disponível).
     */
    RETENTION_PURGE_CRON: z
      .string()
      .regex(/^(off|[\d*,/-]+( [\d*,/-]+){4})$/, 'use uma expressão cron de 5 campos ou off')
      .default('0 3 * * *'),
    RETENTION_CLEANUP_CRON: z
      .string()
      .regex(/^(off|[\d*,/-]+( [\d*,/-]+){4})$/, 'use uma expressão cron de 5 campos ou off')
      .default('30 3 * * *'),

    CLAMAV_HOST: z.string().min(1),
    CLAMAV_PORT: port,
    /** Tempo máximo de conexão e resposta do clamd (feature 013, D96). Estourado, o envio é recusado (falha fechada). */
    CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),

    SESSION_SECRET: secret,

    /** logN do scrypt do PasswordHasher (D32). Abaixo de 17 só com NODE_ENV=test. */
    PASSWORD_HASH_LOG_N: z.coerce.number().int().min(10).max(22).default(PRODUCTION_MIN_HASH_LOG_N),
    /**
     * Tamanho máximo de anexo (feature 013, D94): limite da leitura do multipart e referência do `client_max_body_size` do
     * proxy. Teto de 25 MiB, igual ao CHECK do banco.
     */
    MAX_ATTACHMENT_BYTES: z.coerce.number().int().positive().max(26_214_400).default(10_485_760),
    /** Processamentos simultâneos de anexos por instância (D94): cada um ocupa o arquivo inteiro em memória. */
    ATTACHMENT_INGEST_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
    /**
     * Prefixo das chaves das filas no Redis (feature 013): isola ambientes que dividem o Redis (os testes usam um prefixo
     * por processo e não consomem os jobs do stack de dev).
     */
    QUEUE_PREFIX: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .default('bull'),
    /** Atraso da verificação de objeto órfão no storage (D100). */
    ATTACHMENT_ORPHAN_CHECK_DELAY_SECONDS: positiveInt(3600),

    /** Login da equipe (feature 006, D57): bloqueio progressivo depois de N falhas, dobrando até o teto. */
    LOGIN_LOCKOUT_THRESHOLD: positiveInt(5),
    LOGIN_LOCKOUT_BASE_MINUTES: positiveInt(15),
    LOGIN_LOCKOUT_MAX_MINUTES: positiveInt(1440),
    /** Limite de tentativas em `sign-in` e `mfa/challenge`, por IP e por conta. */
    AUTH_RATE_LIMIT_IP_LIMIT: positiveInt(20),
    AUTH_RATE_LIMIT_IP_WINDOW_SECONDS: positiveInt(60),
    AUTH_RATE_LIMIT_ACCOUNT_LIMIT: positiveInt(10),
    AUTH_RATE_LIMIT_ACCOUNT_WINDOW_SECONDS: positiveInt(900),
    /**
     * Limite de tentativas da abertura do acompanhamento (feature 010, D76): por protocolo (HMAC) e global, sem IP nem
     * dado da pessoa, em janela fixa e sem bloqueio progressivo.
     */
    TRACKING_RATE_LIMIT_PROTOCOL_LIMIT: positiveInt(10),
    TRACKING_RATE_LIMIT_PROTOCOL_WINDOW_SECONDS: positiveInt(900),
    TRACKING_RATE_LIMIT_GLOBAL_LIMIT: positiveInt(60),
    TRACKING_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: positiveInt(60),
    /**
     * Limite de envio de mensagens do denunciante (feature 012, D90): por denúncia (HMAC) e global, sem IP nem dado da
     * pessoa, em janela fixa.
     */
    REPORTER_MESSAGE_RATE_LIMIT_REPORT_LIMIT: positiveInt(10),
    REPORTER_MESSAGE_RATE_LIMIT_REPORT_WINDOW_SECONDS: positiveInt(900),
    REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_LIMIT: positiveInt(120),
    REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: positiveInt(60),
    /**
     * Limite de envio de anexos do denunciante (feature 013, D97): por denúncia (HMAC) e global, sem IP nem dado da
     * pessoa, em janela fixa.
     */
    REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_LIMIT: positiveInt(10),
    REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_WINDOW_SECONDS: positiveInt(900),
    REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_LIMIT: positiveInt(30),
    REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: positiveInt(60),
    /**
     * Canal com o identity-worker (feature 014, D101): URL `https` na rede interna e os arquivos da CA do canal, do
     * certificado e da chave do cliente. Os quatro juntos ou nenhum; sem eles, lacre e abertura respondem 503.
     */
    IDENTITY_WORKER_URL: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z
        .url()
        .refine((v) => v.startsWith('https://'), 'precisa começar com https://')
        .optional(),
    ),
    IDENTITY_WORKER_CA_FILE: optionalSecret(),
    IDENTITY_WORKER_CERT_FILE: optionalSecret(),
    IDENTITY_WORKER_KEY_FILE: optionalSecret(),
    IDENTITY_WORKER_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(3000),
    /** Segredo das chaves de HMAC por finalidade (R4a). Obrigatório em produção; fora dela, derivado do SESSION_SECRET. */
    AUTH_HMAC_SECRET: z.preprocess((v) => (v === '' ? undefined : v), secret.optional()),
  })
  .superRefine((env, ctx) => {
    const isProduction = env.NODE_ENV === 'production';

    if (isProduction && env.VAULT_TOKEN) {
      ctx.addIssue({ code: 'custom', path: ['VAULT_TOKEN'], message: 'não é aceito em produção (use AppRole)' });
    }
    if (isProduction) {
      for (const name of ['VAULT_ROLE_ID', 'VAULT_SECRET_ID'] as const) {
        if (!env[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'obrigatório em produção' });
      }
    } else if (!env.VAULT_TOKEN && !(env.VAULT_ROLE_ID && env.VAULT_SECRET_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['VAULT_TOKEN'],
        message: 'defina VAULT_TOKEN ou o par VAULT_ROLE_ID e VAULT_SECRET_ID',
      });
    }

    if (isProduction && !env.AUTH_HMAC_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['AUTH_HMAC_SECRET'], message: 'obrigatório em produção' });
    }
    if (isProduction) {
      for (const name of ['BACKOFFICE_URL', 'SMTP_FROM'] as const) {
        if (!env[name]) ctx.addIssue({ code: 'custom', path: [name], message: 'obrigatório em produção' });
      }
    }
    if (env.MAIL_TRANSPORT === 'memory' && env.NODE_ENV !== 'test') {
      ctx.addIssue({ code: 'custom', path: ['MAIL_TRANSPORT'], message: 'memory só é aceito com NODE_ENV=test' });
    }
    if (env.AUTH_HMAC_SECRET && env.AUTH_HMAC_SECRET === env.SESSION_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_HMAC_SECRET'],
        message: 'precisa ser diferente de SESSION_SECRET',
      });
    }
    const workerVars = [
      'IDENTITY_WORKER_URL',
      'IDENTITY_WORKER_CA_FILE',
      'IDENTITY_WORKER_CERT_FILE',
      'IDENTITY_WORKER_KEY_FILE',
    ] as const;
    const workerSet = workerVars.filter((name) => env[name]);
    if (workerSet.length > 0 && workerSet.length < workerVars.length) {
      for (const name of workerVars.filter((n) => !env[n])) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'defina as quatro variáveis IDENTITY_WORKER_* juntas' });
      }
    }
    if (env.LOGIN_LOCKOUT_MAX_MINUTES < env.LOGIN_LOCKOUT_BASE_MINUTES) {
      ctx.addIssue({
        code: 'custom',
        path: ['LOGIN_LOCKOUT_MAX_MINUTES'],
        message: 'precisa ser maior ou igual a LOGIN_LOCKOUT_BASE_MINUTES',
      });
    }

    if (env.NODE_ENV !== 'test' && env.PASSWORD_HASH_LOG_N < PRODUCTION_MIN_HASH_LOG_N) {
      ctx.addIssue({
        code: 'custom',
        path: ['PASSWORD_HASH_LOG_N'],
        message: `abaixo de ${PRODUCTION_MIN_HASH_LOG_N} só é aceito com NODE_ENV=test`,
      });
    }
  });

export type Env = z.infer<typeof envSchema>;
