import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireEnv, withDatabase } from './db-urls.js';
import { vaultAdmin } from './vault-admin.js';

/**
 * Canal API ↔ identity-worker nos testes (D101): certificados emitidos pelo PKI `pki-identity` do Vault de teste
 * (o mesmo que o `init-transit.sh` cria em dev e no CI) e a URL do perfil de banco do worker.
 */
const MOUNT = 'pki-identity';
const ROLE = 'identity-tls';
export const WORKER_DB_ROLE = 'app_identity_worker';
const DEFAULT_WORKER_PASSWORD = 'dev_identity_worker_pw';

/** URL do perfil `app_identity_worker` (do ambiente ou derivada da `DATABASE_URL`, com a senha de dev). */
export function identityWorkerDatabaseUrl(database?: string): string {
  const explicit = process.env.DATABASE_IDENTITY_WORKER_URL;
  let url: string;
  if (explicit) {
    url = explicit;
  } else {
    const parsed = new URL(requireEnv('DATABASE_URL'));
    parsed.username = WORKER_DB_ROLE;
    parsed.password = DEFAULT_WORKER_PASSWORD;
    url = parsed.toString();
  }
  return database ? withDatabase(url, database) : url;
}

function check(status: number, what: string): void {
  if (status >= 300) throw new Error(`Vault de teste: falha em ${what} (${status})`);
}

/** Mount, CA e papel do PKI, idempotentes (chamado uma vez pelo `global-setup`). Nunca recria a CA existente. */
export async function ensureIdentityPki(): Promise<void> {
  const mounts = await vaultAdmin<Record<string, unknown>>('GET', 'sys/mounts');
  check(mounts.status, 'listar mounts');
  if (!Object.hasOwn(mounts.data, `${MOUNT}/`)) {
    check((await vaultAdmin('POST', `sys/mounts/${MOUNT}`, { type: 'pki' })).status, 'montar o PKI');
    check((await vaultAdmin('POST', `sys/mounts/${MOUNT}/tune`, { max_lease_ttl: '87600h' })).status, 'ajustar o PKI');
  }
  const issuers = await vaultAdmin('GET', `${MOUNT}/issuers?list=true`);
  if (issuers.status === 404) {
    check(
      (
        await vaultAdmin('POST', `${MOUNT}/root/generate/internal`, {
          common_name: 'canal-denuncias identity-worker CA (dev)',
          ttl: '87600h',
        })
      ).status,
      'gerar a CA',
    );
  }
  check(
    (
      await vaultAdmin('POST', `${MOUNT}/roles/${ROLE}`, {
        allowed_domains: 'identity-worker,canal-denuncias-api,localhost,outro-cliente',
        allow_bare_domains: true,
        allow_subdomains: false,
        allow_localhost: true,
        allow_ip_sans: true,
        enforce_hostnames: false,
        server_flag: true,
        client_flag: true,
        key_type: 'ec',
        key_bits: 256,
        max_ttl: '8760h',
      })
    ).status,
    'gravar o papel',
  );
}

interface Issued {
  certificate: string;
  private_key: string;
  issuing_ca: string;
}

async function issue(commonName: string, extra: Record<string, string> = {}): Promise<Issued> {
  const res = await vaultAdmin<{ data: Issued }>('POST', `${MOUNT}/issue/${ROLE}`, {
    common_name: commonName,
    ttl: '1h',
    ...extra,
  });
  check(res.status, 'emitir certificado');
  return res.data.data;
}

export interface IdentityTlsFiles {
  dir: string;
  ca: string;
  serverCert: string;
  serverKey: string;
  clientCert: string;
  clientKey: string;
  /** Certificado válido da mesma CA, mas com outro nome: o worker precisa recusar. */
  otherClientCert: string;
  otherClientKey: string;
}

/** Emite os certificados do worker (`localhost`), da API e de um cliente com outro nome, num diretório temporário. */
export async function issueIdentityTls(): Promise<IdentityTlsFiles> {
  const dir = await mkdtemp(join(tmpdir(), 'identity-tls-'));
  const server = await issue('identity-worker', { alt_names: 'identity-worker,localhost', ip_sans: '127.0.0.1' });
  const client = await issue('canal-denuncias-api');
  const other = await issue('outro-cliente');
  const files: IdentityTlsFiles = {
    dir,
    ca: join(dir, 'ca.crt'),
    serverCert: join(dir, 'worker.crt'),
    serverKey: join(dir, 'worker.key'),
    clientCert: join(dir, 'api.crt'),
    clientKey: join(dir, 'api.key'),
    otherClientCert: join(dir, 'other.crt'),
    otherClientKey: join(dir, 'other.key'),
  };
  await Promise.all([
    writeFile(files.ca, server.issuing_ca),
    writeFile(files.serverCert, server.certificate),
    writeFile(files.serverKey, server.private_key, { mode: 0o600 }),
    writeFile(files.clientCert, client.certificate),
    writeFile(files.clientKey, client.private_key, { mode: 0o600 }),
    writeFile(files.otherClientCert, other.certificate),
    writeFile(files.otherClientKey, other.private_key, { mode: 0o600 }),
  ]);
  return files;
}
