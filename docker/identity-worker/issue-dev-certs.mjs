// SOMENTE DESENVOLVIMENTO (D101): emite pelo PKI `pki-identity` do Vault de dev os certificados do canal
// API <-> identity-worker e grava no diretório do volume (padrão /identity-tls):
//   ca.crt, worker.crt/worker.key (identity-worker, localhost) e api.crt/api.key (canal-denuncias-api).
// Roda a cada subida (certificados de 30 dias); o PKI e o papel são criados pelo docker/vault/init-transit.sh.
// Produção: certificados da CA interna entregues por segredo (docs/deploy/identity-worker.md).
import { chmod, chown, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const addr = (process.env.VAULT_ADDR ?? 'http://vault:8200').replace(/\/$/, '');
const token = process.env.VAULT_TOKEN ?? 'dev-root-token';
const dir = process.env.IDENTITY_TLS_DIR ?? '/identity-tls';

async function issue(body) {
  const res = await fetch(`${addr}/v1/pki-identity/issue/identity-tls`, {
    method: 'POST',
    headers: { 'X-Vault-Token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ ttl: '720h', ...body }),
  });
  if (!res.ok) throw new Error(`Vault recusou a emissão (${res.status})`);
  return (await res.json()).data;
}

await mkdir(dir, { recursive: true });
const worker = await issue({
  common_name: 'identity-worker',
  alt_names: 'identity-worker,localhost',
  ip_sans: '127.0.0.1',
});
const api = await issue({ common_name: 'canal-denuncias-api' });
await writeFile(join(dir, 'ca.crt'), worker.issuing_ca);
await writeFile(join(dir, 'worker.crt'), worker.certificate);
await writeFile(join(dir, 'worker.key'), worker.private_key, { mode: 0o600 });
await writeFile(join(dir, 'api.crt'), api.certificate);
await writeFile(join(dir, 'api.key'), api.private_key, { mode: 0o600 });
const files = ['ca.crt', 'worker.crt', 'worker.key', 'api.crt', 'api.key'];
await Promise.all(['worker.key', 'api.key'].map((f) => chmod(join(dir, f), 0o600)));
// Roda como root só para gravar no volume; os arquivos ficam com o usuário `node` (uid 1000) da API e do worker.
if (process.getuid?.() === 0)
  await Promise.all([dir, ...files.map((f) => join(dir, f))].map((f) => chown(f, 1000, 1000)));
console.log('[identity-tls-init] certificados do canal identity-worker emitidos');
