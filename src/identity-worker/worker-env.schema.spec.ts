import { parseWorkerEnv } from './worker-env.schema.js';

const base = {
  IDENTITY_WORKER_DATABASE_URL: 'postgres://app_identity_worker:pw@localhost:5432/canal_denuncias',
  VAULT_ADDR: 'http://localhost:8200',
  VAULT_TOKEN: 'token-de-dev',
  IDENTITY_WORKER_TLS_CA_FILE: '/tls/ca.crt',
  IDENTITY_WORKER_TLS_CERT_FILE: '/tls/worker.crt',
  IDENTITY_WORKER_TLS_KEY_FILE: '/tls/worker.key',
};

describe('Ambiente do identity-worker (D105)', () => {
  it('usa os padrões: porta 8443, cliente canal-denuncias-api', () => {
    const env = parseWorkerEnv(base);
    expect(env.IDENTITY_WORKER_PORT).toBe(8443);
    expect(env.IDENTITY_WORKER_CLIENT_NAME).toBe('canal-denuncias-api');
  });

  it('produção exige AppRole e recusa token, sem eco do valor', () => {
    expect(() => parseWorkerEnv({ ...base, NODE_ENV: 'production' })).toThrow(/VAULT_TOKEN/);
    const env = parseWorkerEnv({
      ...base,
      NODE_ENV: 'production',
      VAULT_TOKEN: '',
      VAULT_ROLE_ID: 'role',
      VAULT_SECRET_ID: 'secret',
    });
    expect(env.VAULT_ROLE_ID).toBe('role');
    try {
      parseWorkerEnv({ ...base, NODE_ENV: 'production', VAULT_TOKEN: 'XQZ-segredo' });
    } catch (error) {
      expect((error as Error).message).not.toContain('XQZ');
    }
  });

  it.each(['IDENTITY_WORKER_DATABASE_URL', 'IDENTITY_WORKER_TLS_CERT_FILE', 'IDENTITY_WORKER_TLS_KEY_FILE'])(
    'recusa sem %s',
    (name) => {
      expect(() => parseWorkerEnv({ ...base, [name]: undefined })).toThrow(name);
    },
  );
});
