/**
 * Ambiente dos testes de integração. Os serviços apontam para o docker compose local (ou para os serviços do CI).
 * Valores já definidos no ambiente ou no `.env` têm precedência, exceto os forçados abaixo.
 */
const DEFAULTS: Record<string, string> = {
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
  SESSION_SECRET: 'test-session-secret-com-pelo-menos-32-bytes',
};

/** Sempre aplicados: só fazem sentido no ambiente de teste. */
const FORCED: Record<string, string> = {
  NODE_ENV: 'test',
  // Custo mínimo do scrypt nos testes (FR-035). Fora de NODE_ENV=test o schema recusa este valor.
  PASSWORD_HASH_LOG_N: '10',
  // As suítes entram muitas vezes do mesmo IP e dividem o Redis: o limite de tentativas real fica no teste dele
  // (test/auth/rate-limit.e2e-spec.ts), com números próprios e prefixo exclusivo.
  AUTH_RATE_LIMIT_IP_LIMIT: '1000000',
  AUTH_RATE_LIMIT_ACCOUNT_LIMIT: '1000000',
  // Idem para o acompanhamento (feature 010): o teste do limite usa números e prefixo próprios.
  TRACKING_RATE_LIMIT_PROTOCOL_LIMIT: '1000000',
  TRACKING_RATE_LIMIT_GLOBAL_LIMIT: '1000000',
  // Filas isoladas por processo de teste (feature 013): um worker de teste nunca consome job do stack de dev, nem o
  // contrário (o processador de órfãos apaga objetos do storage).
  QUEUE_PREFIX: `test-${process.pid}`,
  // E-mails numa caixa em memória (feature 015, D108): nenhuma suíte depende do Mailpit compartilhado. O resumo diário
  // fica sem agendamento (os testes chamam o serviço), para não deixar um agendador no Redis a cada processo de teste.
  MAIL_TRANSPORT: 'memory',
  NOTIFICATIONS_SLA_DIGEST_CRON: 'off',
  // Expurgo e limpeza (feature 016, D114): os testes chamam os serviços ou enfileiram o job avulso.
  RETENTION_PURGE_CRON: 'off',
  RETENTION_CLEANUP_CRON: 'off',
};

export function applyTestEnv(): void {
  for (const [name, value] of Object.entries(DEFAULTS)) {
    process.env[name] ??= value;
  }
  Object.assign(process.env, FORCED);
}
