import { VaultAuth } from '../infra/vault/vault-auth.js';
import { IdentityKeyClient } from './identity-key.client.js';

describe('IdentityKeyClient (D105)', () => {
  it('só fala com a identity-kek: datakey para lacrar e decrypt para abrir', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(init.body as string) });
      const data = url.includes('datakey')
        ? { plaintext: Buffer.alloc(32, 1).toString('base64'), ciphertext: 'vault:v1:QUJD' }
        : { plaintext: Buffer.alloc(32, 2).toString('base64') };
      return Promise.resolve(new Response(JSON.stringify({ data }), { status: 200 }));
    }) as typeof fetch;
    const options = { addr: 'http://vault:8200', timeoutMs: 1000, fetchImpl };
    const client = new IdentityKeyClient({ ...options, auth: new VaultAuth({ ...options, token: 't' }) });

    const key = await client.generateDataKey();
    expect(key.wrapped).toBe('vault:v1:QUJD');
    expect(key.plaintext).toHaveLength(32);
    expect((await client.decryptDataKey('vault:v1:QUJD'))[0]).toBe(2);
    expect(calls.map((c) => c.url)).toEqual([
      'http://vault:8200/v1/transit/datakey/plaintext/identity-kek',
      'http://vault:8200/v1/transit/decrypt/identity-kek',
    ]);
    expect(calls[1].body).toEqual({ ciphertext: 'vault:v1:QUJD' });
  });

  it('erro do Vault não carrega o corpo da requisição', async () => {
    const fetchImpl = (() => Promise.resolve(new Response('{"errors":["XQZ"]}', { status: 400 }))) as typeof fetch;
    const options = { addr: 'http://vault:8200', timeoutMs: 1000, fetchImpl };
    const client = new IdentityKeyClient({ ...options, auth: new VaultAuth({ ...options, token: 't' }) });
    const error = (await client.decryptDataKey('vault:v1:XQZ').catch((e: unknown) => e)) as Error;
    expect(JSON.stringify(error)).not.toContain('XQZ');
    expect(error.message).not.toContain('XQZ');
  });
});
