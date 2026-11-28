import type { VaultAuth } from '../infra/vault/vault-auth.js';
import { KeyServiceRequestError } from '../infra/vault/key-service.errors.js';
import { vaultRequest, type VaultHttpOptions } from '../infra/vault/vault-http.js';

/** Única chave que o identity-worker usa (D24). A API nunca tem este cliente nem credencial para ela. */
export const IDENTITY_KEK = 'identity-kek';

export interface IdentityDataKey {
  /** 32 bytes, só em memória; quem usa zera. */
  plaintext: Buffer;
  /** `vault:vN:...`, para gravar em `reporter_identities.wrapped_dek`. */
  wrapped: string;
}

/** O que o lacre precisa do cofre: gerar e abrir a DEK da identificação. */
export interface IdentityKeys {
  generateDataKey(): Promise<IdentityDataKey>;
  decryptDataKey(wrapped: string): Promise<Buffer>;
}

export const IDENTITY_KEYS = Symbol('IDENTITY_KEYS');

/**
 * Cliente do Vault do identity-worker (D105), só com `datakey` e `decrypt` na `identity-kek` (a política do AppRole
 * `identity-worker` concede exatamente isso). Mesmo transporte do cliente da API (`vault-http`, D28): timeout em toda
 * chamada e erros sem corpo de requisição ou resposta.
 */
export class IdentityKeyClient implements IdentityKeys {
  constructor(private readonly options: VaultHttpOptions & { auth: VaultAuth }) {}

  async generateDataKey(): Promise<IdentityDataKey> {
    const res = await this.call<{ plaintext: string; ciphertext: string }>(
      `transit/datakey/plaintext/${IDENTITY_KEK}`,
      {},
    );
    return { plaintext: Buffer.from(res.plaintext, 'base64'), wrapped: res.ciphertext };
  }

  async decryptDataKey(wrapped: string): Promise<Buffer> {
    const res = await this.call<{ plaintext: string }>(`transit/decrypt/${IDENTITY_KEK}`, { ciphertext: wrapped });
    return Buffer.from(res.plaintext, 'base64');
  }

  private async call<T>(path: string, body: Record<string, unknown>): Promise<T> {
    try {
      return await this.send<T>(path, body);
    } catch (error) {
      // 403 com token de AppRole: token revogado ou expirado. Tenta uma vez com um token novo.
      if (error instanceof KeyServiceRequestError && error.vaultStatus === 403) {
        this.options.auth.invalidate();
        return this.send<T>(path, body);
      }
      throw error;
    }
  }

  private async send<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const token = await this.options.auth.getToken();
    return (await vaultRequest<{ data: T }>(this.options, path, body, token)).data;
  }
}
