# Quickstart: Cofre de identidade do denunciante

## Pré-requisitos

- Stack de dev no ar (`npm run dev:up`, D72) e migrations aplicadas (`npm run dev:migrate`).
- Perfil `app_identity_worker` no Postgres de dev (volume novo: criado pelo `01-roles.sh`; volume antigo: comando do
  README, seção Banco de dados).
- Vault de dev com o AppRole `identity-worker` e o PKI `pki-identity` (o `vault-init` cria a cada subida).
- Worker e certificados: `docker compose -f docker-compose.dev.yml up -d identity-tls-init identity-worker`. A API só
  passa a falar com o worker quando o container dela for recriado com as variáveis `IDENTITY_WORKER_*` (próximo
  `npm run dev:up`); antes disso, o envio identificado responde 503 e o anônimo segue normal.

## Validação automática

```bash
npm test -- src/identity-worker src/modules/identity-vault src/modules/reports   # unitários
npx vitest run --config vitest.config.e2e.ts test/identity-vault/                  # e2e (worker real em processo)
npx vitest run --config vitest.config.e2e.ts test/crypto/vault-policies.e2e-spec.ts test/conventions/
```

Cenários cobertos (spec): US1 a US6, SC-001 a SC-005.

## Validação manual (dev)

1. Envie uma denúncia com `identity` pelo portal ou por `curl` em `POST /api/public/v1/reports`: a resposta tem só
   `protocol`, `accessKey` e `receivedOn`.
2. Como Gestora, abra a denúncia (`hasIdentity: true`) e peça a revelação (`POST .../identity-reveal-requests`).
3. Como DPO (outra pessoa), liste (`GET /api/admin/v1/identity-reveal-requests?status=PENDING`) e aprove.
4. Como a Gestora, abra `GET /api/admin/v1/identity-reveal-requests/:id/identity` duas vezes e confira na trilha
   (Auditora) dois `IDENTITY_REVEALED` e dois `IDENTITY_DECRYPTED`.
5. Confira nos logs da API e do worker (`npm run dev:logs -- api identity-worker`) que o nome não aparece.

Contratos: [identidade-api.md](contracts/identidade-api.md), [identity-worker.md](contracts/identity-worker.md).
