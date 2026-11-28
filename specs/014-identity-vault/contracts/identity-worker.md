# Contrato interno: API ↔ `identity-worker`

Canal só na rede interna, HTTPS com TLS 1.3 e certificado dos dois lados (R1). Nenhuma rota pública; nada disso entra
no OpenAPI. Corpo e resposta em JSON, até 16 KiB. Tipos compartilhados em
`src/modules/identity-vault/worker-contract.ts` (schemas zod fechados).

## Transporte

- Servidor: `https://<IDENTITY_WORKER_HOST>:<IDENTITY_WORKER_PORT>` (padrão 8443), `requestCert`, `rejectUnauthorized`,
  CA do canal; recusa cliente cujo certificado não tem o nome `IDENTITY_WORKER_CLIENT_NAME` (CN ou SAN DNS).
- Cliente (API): `IDENTITY_WORKER_URL`, `IDENTITY_WORKER_CA_FILE`, `IDENTITY_WORKER_CERT_FILE`,
  `IDENTITY_WORKER_KEY_FILE` (os quatro juntos ou nenhum), `IDENTITY_WORKER_TIMEOUT_MS` (padrão 3.000). Sem
  configuração, toda operação responde 503 `IDENTITY_SERVICE_UNAVAILABLE` (falha fechada).
- Só `POST`; outro método ou caminho → 404 `{ code: 'NOT_FOUND' }`. Corpo inválido → 400 `{ code: 'INVALID_REQUEST' }`
  (sem detalhes).

## `POST /v1/seal`

```jsonc
// requisição
{ "reportId": "uuid", "identity": { "name": "…", "jobTitle": "…", "contact": "…" } }
// 200
{ "wrappedDek": "vault:v1:…", "payloadEnc": "<base64>" }
```

- Gera a DEK (`transit/datakey/plaintext/identity-kek`), sela `{ v: 1, ... }` com AAD
  `reporter_identities.payload_enc:<reportId>`, zera a DEK e grava `IDENTITY_SEALED` (ator `SYSTEM`, recurso
  `identity`, id da denúncia). Não grava `reporter_identities`.
- 503 `{ code: 'KEY_SERVICE_UNAVAILABLE' }` com o Vault fora do ar.

## `POST /v1/reveal`

```jsonc
// requisição
{ "requestId": "uuid", "requesterId": "uuid" }
// 200
{ "identity": { "name": "…", "jobTitle": "…", "contact": "…" } }
```

- Confere no banco, numa consulta: pedido existe, `status = 'APPROVED'`, `expires_at > now()`, `decided_by_id` não nulo
  e diferente de `requested_by_id`, `requested_by_id = requesterId`; a identificação da denúncia existe.
- Sucesso: abre (`transit/decrypt/identity-kek`), grava `IDENTITY_DECRYPTED` (`SUCCESS`, `{ requestId,
requestedById }`).
- Recusa: grava `IDENTITY_DECRYPTED` (`DENIED`, `{ requestId, reason }`) e responde 403 `{ code: 'REVEAL_NOT_ALLOWED' }`
  (ou 404 `{ code: 'IDENTITY_NOT_FOUND' }` sem identificação), sem decifrar.

## Erros na API

| Resposta do worker                                | API responde                       |
| ------------------------------------------------- | ---------------------------------- |
| conexão recusada, TLS, tempo, 5xx, corpo inválido | 503 `IDENTITY_SERVICE_UNAVAILABLE` |
| 403 `REVEAL_NOT_ALLOWED`                          | 403 `REVEAL_NOT_APPROVED`          |
| 404 `IDENTITY_NOT_FOUND`                          | 404 padrão                         |

Os erros do cliente não carregam corpo de requisição nem de resposta (como o cliente do Vault, D28).
