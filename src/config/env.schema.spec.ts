import { validateEnv } from './env.validate.js';

const SEGREDO = 'valor-secreto-que-nao-pode-aparecer';

/** Ambiente de desenvolvimento válido, com todos os serviços externos. */
function baseEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgres://app_runtime:pw@localhost:5432/canal_denuncias',
    REDIS_URL: 'redis://localhost:6379',
    VAULT_ADDR: 'http://localhost:8200',
    VAULT_TOKEN: 'dev-root-token',
    S3_ENDPOINT: 'http://localhost:8333',
    S3_REGION: 'us-east-1',
    S3_BUCKET: 'attachments',
    S3_ACCESS_KEY: 'dev-access-key',
    S3_SECRET_KEY: 'dev-secret-key',
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1025',
    CLAMAV_HOST: 'localhost',
    CLAMAV_PORT: '3310',
    SESSION_SECRET: 'segredo-de-sessao-com-mais-de-32-bytes',
    ...overrides,
  };
}

/** Ambiente de produção válido: AppRole em vez de token. */
function prodEnv(overrides: Record<string, string | undefined> = {}) {
  return baseEnv({
    NODE_ENV: 'production',
    VAULT_TOKEN: undefined,
    VAULT_ROLE_ID: 'role-id',
    VAULT_SECRET_ID: 'secret-id',
    AUTH_HMAC_SECRET: 'segredo-do-hmac-da-autenticacao-32-bytes',
    BACKOFFICE_URL: 'https://backoffice.exemplo.com.br',
    SMTP_FROM: 'canal-denuncias@exemplo.com.br',
    ...overrides,
  });
}

function errorOf(env: Record<string, string | undefined>): string {
  try {
    validateEnv(env);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('a validação deveria ter falhado');
}

describe('validateEnv', () => {
  it('aceita um ambiente de desenvolvimento completo, com padrões', () => {
    const env = validateEnv(baseEnv());
    expect(env.VAULT_TIMEOUT_MS).toBe(2000);
    expect(env.PASSWORD_HASH_LOG_N).toBe(17);
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.MAX_ATTACHMENT_BYTES).toBe(10_485_760);
  });

  it('aceita produção com AppRole', () => {
    expect(validateEnv(prodEnv()).NODE_ENV).toBe('production');
  });

  it('recusa VAULT_TOKEN em produção', () => {
    const message = errorOf(prodEnv({ VAULT_TOKEN: SEGREDO }));
    expect(message).toContain('VAULT_TOKEN');
    expect(message).not.toContain(SEGREDO);
  });

  it('recusa produção sem VAULT_ROLE_ID e VAULT_SECRET_ID', () => {
    const message = errorOf(prodEnv({ VAULT_ROLE_ID: undefined, VAULT_SECRET_ID: undefined }));
    expect(message).toContain('VAULT_ROLE_ID');
    expect(message).toContain('VAULT_SECRET_ID');
  });

  it('recusa desenvolvimento sem nenhuma credencial do Vault', () => {
    expect(errorOf(baseEnv({ VAULT_TOKEN: undefined }))).toContain('VAULT_TOKEN');
  });

  it('recusa SESSION_SECRET com menos de 32 bytes, sem mostrar o valor', () => {
    const message = errorOf(baseEnv({ SESSION_SECRET: 'curto-demais' }));
    expect(message).toContain('SESSION_SECRET');
    expect(message).not.toContain('curto-demais');
  });

  it('trata VAULT_TOKEN vazio como ausente (comando rewrap-keys com o perfil de manutenção)', () => {
    const env = validateEnv(baseEnv({ VAULT_TOKEN: '', VAULT_ROLE_ID: 'maint-role', VAULT_SECRET_ID: 'maint-secret' }));
    expect(env.VAULT_TOKEN).toBeUndefined();
    expect(env.VAULT_ROLE_ID).toBe('maint-role');
    expect(() => validateEnv(prodEnv({ VAULT_TOKEN: '' }))).not.toThrow();
  });

  it('VAULT_TOKEN vazio sem AppRole continua recusado', () => {
    expect(errorOf(baseEnv({ VAULT_TOKEN: '' }))).toContain('VAULT_TOKEN');
  });

  it('REPORTER_TOKEN_SECRET não é mais exigida e, se vier, é ignorada (credencial opaca, D74)', () => {
    const env = validateEnv(baseEnv({ REPORTER_TOKEN_SECRET: `${SEGREDO}-com-32-bytes-ou-mais` }));
    expect(env).not.toHaveProperty('REPORTER_TOKEN_SECRET');
    expect(JSON.stringify(env)).not.toContain(SEGREDO);
  });

  it('recusa PASSWORD_HASH_LOG_N abaixo de 17 fora do ambiente de teste', () => {
    expect(errorOf(baseEnv({ PASSWORD_HASH_LOG_N: '10' }))).toContain('PASSWORD_HASH_LOG_N');
    expect(errorOf(prodEnv({ PASSWORD_HASH_LOG_N: '10' }))).toContain('PASSWORD_HASH_LOG_N');
  });

  it('aceita PASSWORD_HASH_LOG_N baixo com NODE_ENV=test', () => {
    expect(validateEnv(baseEnv({ NODE_ENV: 'test', PASSWORD_HASH_LOG_N: '10' })).PASSWORD_HASH_LOG_N).toBe(10);
  });

  it('recusa REDIS_URL que não seja redis:// ou rediss://', () => {
    expect(errorOf(baseEnv({ REDIS_URL: 'http://localhost:6379' }))).toContain('REDIS_URL');
  });

  it('cita todas as variáveis obrigatórias que faltam, sem valores', () => {
    const message = errorOf(baseEnv({ REDIS_URL: undefined, S3_BUCKET: undefined, SMTP_HOST: undefined }));
    for (const name of ['REDIS_URL', 'S3_BUCKET', 'SMTP_HOST']) expect(message).toContain(name);
    expect(message).not.toContain('dev-secret-key');
    expect(message).not.toContain('postgres://');
  });

  describe('login da equipe (feature 006)', () => {
    it('usa os padrões aprovados para bloqueio e limite', () => {
      const env = validateEnv(baseEnv());
      expect(env).toMatchObject({
        LOGIN_LOCKOUT_THRESHOLD: 5,
        LOGIN_LOCKOUT_BASE_MINUTES: 15,
        LOGIN_LOCKOUT_MAX_MINUTES: 1440,
        AUTH_RATE_LIMIT_IP_LIMIT: 20,
        AUTH_RATE_LIMIT_IP_WINDOW_SECONDS: 60,
        AUTH_RATE_LIMIT_ACCOUNT_LIMIT: 10,
        AUTH_RATE_LIMIT_ACCOUNT_WINDOW_SECONDS: 900,
      });
    });

    it('aceita números trocados por ambiente', () => {
      const env = validateEnv(baseEnv({ LOGIN_LOCKOUT_THRESHOLD: '3', AUTH_RATE_LIMIT_IP_LIMIT: '50' }));
      expect(env.LOGIN_LOCKOUT_THRESHOLD).toBe(3);
      expect(env.AUTH_RATE_LIMIT_IP_LIMIT).toBe(50);
    });

    it.each([
      ['LOGIN_LOCKOUT_THRESHOLD', '0'],
      ['LOGIN_LOCKOUT_BASE_MINUTES', '-1'],
      ['AUTH_RATE_LIMIT_IP_LIMIT', 'XQZ'],
      ['AUTH_RATE_LIMIT_ACCOUNT_WINDOW_SECONDS', '1.5'],
    ])('%s inválido impede a subida', (name, value) => {
      expect(errorOf(baseEnv({ [name]: value }))).toContain(name);
    });

    it('teto do bloqueio menor que a base é recusado', () => {
      expect(errorOf(baseEnv({ LOGIN_LOCKOUT_BASE_MINUTES: '60', LOGIN_LOCKOUT_MAX_MINUTES: '30' }))).toContain(
        'LOGIN_LOCKOUT_MAX_MINUTES',
      );
    });

    it('AUTH_HMAC_SECRET: obrigatório em produção, com 32 bytes, sem eco do valor', () => {
      expect(errorOf(prodEnv({ AUTH_HMAC_SECRET: undefined }))).toContain('AUTH_HMAC_SECRET');
      const message = errorOf(prodEnv({ AUTH_HMAC_SECRET: 'XQZ-curto' }));
      expect(message).toContain('AUTH_HMAC_SECRET');
      expect(message).not.toContain('XQZ');
      expect(errorOf(prodEnv({ AUTH_HMAC_SECRET: 'segredo-de-sessao-com-mais-de-32-bytes' }))).toContain(
        'AUTH_HMAC_SECRET',
      );
    });

    it('AUTH_HMAC_SECRET é opcional em desenvolvimento e teste', () => {
      expect(validateEnv(baseEnv()).AUTH_HMAC_SECRET).toBeUndefined();
    });
  });

  describe('anexos (feature 013, D94, D96, D97, D100)', () => {
    it('usa os padrões aprovados', () => {
      expect(validateEnv(baseEnv())).toMatchObject({
        MAX_ATTACHMENT_BYTES: 10_485_760,
        CLAMAV_TIMEOUT_MS: 30_000,
        ATTACHMENT_INGEST_CONCURRENCY: 4,
        ATTACHMENT_ORPHAN_CHECK_DELAY_SECONDS: 3600,
        REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_LIMIT: 10,
        REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_WINDOW_SECONDS: 900,
        REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_LIMIT: 30,
        REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: 60,
      });
    });

    it('prefixo das filas: padrão bull, formato restrito', () => {
      expect(validateEnv(baseEnv()).QUEUE_PREFIX).toBe('bull');
      expect(validateEnv(baseEnv({ QUEUE_PREFIX: 'test-123' })).QUEUE_PREFIX).toBe('test-123');
      expect(errorOf(baseEnv({ QUEUE_PREFIX: 'XQZ:bad' }))).toContain('QUEUE_PREFIX');
    });

    it('aceita o tamanho máximo até 25 MiB', () => {
      expect(validateEnv(baseEnv({ MAX_ATTACHMENT_BYTES: '26214400' })).MAX_ATTACHMENT_BYTES).toBe(26_214_400);
    });

    it.each([
      ['MAX_ATTACHMENT_BYTES', '26214401'],
      ['MAX_ATTACHMENT_BYTES', '0'],
      ['CLAMAV_TIMEOUT_MS', '999'],
      ['CLAMAV_TIMEOUT_MS', '120001'],
      ['ATTACHMENT_INGEST_CONCURRENCY', '0'],
      ['ATTACHMENT_INGEST_CONCURRENCY', '33'],
      ['ATTACHMENT_ORPHAN_CHECK_DELAY_SECONDS', '-1'],
      ['REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_LIMIT', '0'],
      ['REPORTER_ATTACHMENT_RATE_LIMIT_REPORT_WINDOW_SECONDS', '-5'],
      ['REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_LIMIT', 'XQZ'],
      ['REPORTER_ATTACHMENT_RATE_LIMIT_GLOBAL_WINDOW_SECONDS', '2.5'],
    ])('%s=%s impede a subida, sem eco', (name, value) => {
      const message = errorOf(baseEnv({ [name]: value }));
      expect(message).toContain(name);
      expect(message).not.toContain('XQZ');
    });
  });

  describe('acompanhamento do denunciante (feature 010, D76)', () => {
    it('usa os padrões aprovados do limite de tentativas', () => {
      expect(validateEnv(baseEnv())).toMatchObject({
        TRACKING_RATE_LIMIT_PROTOCOL_LIMIT: 10,
        TRACKING_RATE_LIMIT_PROTOCOL_WINDOW_SECONDS: 900,
        TRACKING_RATE_LIMIT_GLOBAL_LIMIT: 60,
        TRACKING_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: 60,
      });
    });

    it('usa os padrões aprovados do limite de envio de mensagens do denunciante (D90)', () => {
      expect(validateEnv(baseEnv())).toMatchObject({
        REPORTER_MESSAGE_RATE_LIMIT_REPORT_LIMIT: 10,
        REPORTER_MESSAGE_RATE_LIMIT_REPORT_WINDOW_SECONDS: 900,
        REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_LIMIT: 120,
        REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_WINDOW_SECONDS: 60,
      });
    });

    it.each([
      ['REPORTER_MESSAGE_RATE_LIMIT_REPORT_LIMIT', '0'],
      ['REPORTER_MESSAGE_RATE_LIMIT_REPORT_WINDOW_SECONDS', '-5'],
      ['REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_LIMIT', 'XQZ'],
      ['REPORTER_MESSAGE_RATE_LIMIT_GLOBAL_WINDOW_SECONDS', '2.5'],
    ])('%s inválido impede a subida', (name, value) => {
      expect(() => validateEnv(baseEnv({ [name]: value }))).toThrow();
    });

    it('aceita números trocados por ambiente', () => {
      const env = validateEnv(baseEnv({ TRACKING_RATE_LIMIT_GLOBAL_LIMIT: '30' }));
      expect(env.TRACKING_RATE_LIMIT_GLOBAL_LIMIT).toBe(30);
    });

    it.each([
      ['TRACKING_RATE_LIMIT_PROTOCOL_LIMIT', '0'],
      ['TRACKING_RATE_LIMIT_PROTOCOL_WINDOW_SECONDS', '-5'],
      ['TRACKING_RATE_LIMIT_GLOBAL_LIMIT', 'XQZ'],
      ['TRACKING_RATE_LIMIT_GLOBAL_WINDOW_SECONDS', '2.5'],
    ])('%s inválido impede a subida, sem eco', (name, value) => {
      const message = errorOf(baseEnv({ [name]: value }));
      expect(message).toContain(name);
      expect(message).not.toContain('XQZ');
    });
  });

  describe('canal com o identity-worker (feature 014, D101)', () => {
    const worker = {
      IDENTITY_WORKER_URL: 'https://identity-worker:8443',
      IDENTITY_WORKER_CA_FILE: '/run/secrets/identity-ca.crt',
      IDENTITY_WORKER_CERT_FILE: '/run/secrets/api.crt',
      IDENTITY_WORKER_KEY_FILE: '/run/secrets/api.key',
    };

    it('é opcional: sem configuração, a API sobe (o envio identificado responde 503)', () => {
      const env = validateEnv(baseEnv());
      expect(env.IDENTITY_WORKER_URL).toBeUndefined();
      expect(env.IDENTITY_WORKER_TIMEOUT_MS).toBe(3000);
    });

    it('aceita os quatro juntos, também em produção', () => {
      expect(validateEnv(baseEnv(worker)).IDENTITY_WORKER_URL).toBe(worker.IDENTITY_WORKER_URL);
      expect(validateEnv(prodEnv(worker)).IDENTITY_WORKER_KEY_FILE).toBe(worker.IDENTITY_WORKER_KEY_FILE);
    });

    it.each(Object.keys(worker))('recusa configuração parcial (falta %s)', (name) => {
      expect(errorOf(baseEnv({ ...worker, [name]: undefined }))).toContain('IDENTITY_WORKER_');
    });

    it('recusa URL sem https e tempo fora da faixa, sem eco', () => {
      const message = errorOf(baseEnv({ ...worker, IDENTITY_WORKER_URL: 'http://XQZ:8443' }));
      expect(message).toContain('IDENTITY_WORKER_URL');
      expect(message).not.toContain('XQZ');
      expect(() => validateEnv(baseEnv({ IDENTITY_WORKER_TIMEOUT_MS: '50' }))).toThrow();
      expect(() => validateEnv(baseEnv({ IDENTITY_WORKER_TIMEOUT_MS: '60000' }))).toThrow();
    });
  });

  describe('notificações (feature 015, D108, D111, D112)', () => {
    it('usa os padrões aprovados', () => {
      const env = validateEnv(baseEnv());
      expect(env.MAIL_TRANSPORT).toBe('smtp');
      expect(env.SMTP_SECURE).toBe(false);
      expect(env.SMTP_REQUIRE_TLS).toBe(false);
      expect(env.BACKOFFICE_URL).toBeUndefined();
      expect(env.NOTIFICATIONS_SLA_DIGEST_CRON).toBe('0 8 * * *');
    });

    it.each(['BACKOFFICE_URL', 'SMTP_FROM'])('%s é obrigatório em produção', (name) => {
      expect(errorOf(prodEnv({ [name]: undefined }))).toContain(name);
    });

    it('BACKOFFICE_URL só com http ou https, sem eco', () => {
      const message = errorOf(baseEnv({ BACKOFFICE_URL: 'ftp://XQZ.local' }));
      expect(message).toContain('BACKOFFICE_URL');
      expect(message).not.toContain('XQZ');
    });

    it('transporte em memória só com NODE_ENV=test', () => {
      expect(validateEnv(baseEnv({ NODE_ENV: 'test', MAIL_TRANSPORT: 'memory' })).MAIL_TRANSPORT).toBe('memory');
      expect(errorOf(baseEnv({ MAIL_TRANSPORT: 'memory' }))).toContain('MAIL_TRANSPORT');
      expect(errorOf(prodEnv({ MAIL_TRANSPORT: 'memory' }))).toContain('MAIL_TRANSPORT');
    });

    it('resumo diário: cron de 5 campos ou off', () => {
      expect(
        validateEnv(baseEnv({ NOTIFICATIONS_SLA_DIGEST_CRON: '30 7 * * 1-5' })).NOTIFICATIONS_SLA_DIGEST_CRON,
      ).toBe('30 7 * * 1-5');
      expect(validateEnv(baseEnv({ NOTIFICATIONS_SLA_DIGEST_CRON: 'off' })).NOTIFICATIONS_SLA_DIGEST_CRON).toBe('off');
      for (const value of ['0 8 * *', 'todo dia', '0 8 * * * *']) {
        expect(errorOf(baseEnv({ NOTIFICATIONS_SLA_DIGEST_CRON: value }))).toContain('NOTIFICATIONS_SLA_DIGEST_CRON');
      }
    });

    it('retenção (D114): expurgo às 03:00 e limpeza às 03:30 por padrão; cron de 5 campos ou off', () => {
      const env = validateEnv(baseEnv());
      expect([env.RETENTION_PURGE_CRON, env.RETENTION_CLEANUP_CRON]).toEqual(['0 3 * * *', '30 3 * * *']);
      for (const name of ['RETENTION_PURGE_CRON', 'RETENTION_CLEANUP_CRON'] as const) {
        expect(validateEnv(baseEnv({ [name]: 'off' }))[name]).toBe('off');
        expect(validateEnv(baseEnv({ [name]: '15 2 * * 1-5' }))[name]).toBe('15 2 * * 1-5');
        for (const value of ['0 3 * *', 'toda noite', '0 3 * * * *']) {
          expect(errorOf(baseEnv({ [name]: value }))).toContain(name);
        }
      }
    });

    it('TLS do SMTP por ambiente', () => {
      const env = validateEnv(baseEnv({ SMTP_SECURE: 'true', SMTP_REQUIRE_TLS: 'true' }));
      expect([env.SMTP_SECURE, env.SMTP_REQUIRE_TLS]).toEqual([true, true]);
    });
  });
});
