# Implementation Plan: Cofre de identidade do denunciante

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-28 | **Spec**:
[spec.md](spec.md)

**Input**: Feature specification from `specs/014-identity-vault/spec.md`

## Summary

IDV-01 a IDV-06 sobre as tabelas do esquema inicial, as habilidades e a política da feature 007, o parâmetro
`identityReveal.windowMinutes` (008) e o envio da 009, com uma migration de regras e permissões e **nenhuma dependência
nova**:

- **`identity-worker`** (R1, R8): processo e container próprios, mesma imagem (`dist/identity-worker/main.js`), único
  com credencial na `identity-kek` (AppRole `identity-worker`) e perfil de banco `app_identity_worker` (só lê
  identificações e pedidos, só insere na trilha). Servidor `node:https` com certificado dos dois lados, duas operações
  (`/v1/seal`, `/v1/reveal`); confere no banco, por conta própria, as regras da revelação; grava `IDENTITY_SEALED` e
  `IDENTITY_DECRYPTED`.
- **Envio identificado** (R2, R9): campo opcional `identity` no envio; lacre pelo worker antes da transação e gravação
  da `reporter_identities` na transação da denúncia; o anônimo não muda.
- **Pedido, fila, decisão e abertura** (R5, R7): seis rotas administrativas; status efetivo `EXPIRED` nas leituras;
  gravações condicionadas; janela gravada na aprovação; abertura só por quem pediu, com escopo vigente, pelo worker.
- **Banco** (R6): pendente único por denúncia, consistência da decisão, `app_runtime` sem leitura do lacre, permissões
  do perfil do worker.
- **Operação**: compose de dev (worker e emissão de certificados pelo PKI do Vault de dev) e `docker-compose.yml`
  (perfil `app`), política e AppRole de dev, passo a passo de produção.

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes — TypeORM 1.x, zod 4, `@nestjs/authorization` 0.1.4, `@nestjs/swagger`,
`nestjs-pino` (API), `node:https`/`node:tls`/`node:crypto` (worker e cliente). **Nenhuma dependência nova.**

**Storage**: PostgreSQL 18 — `reporter_identities`, `identity_reveal_requests`, `reports.has_identity` (existentes);
migration `IdentityVault` (índice parcial, CHECK, permissões). Vault Transit (`identity-kek` só no worker; `report-kek`
na API para a justificativa) e Vault PKI (`pki-identity`) para os certificados de dev, CI e testes.

**Testing**: Vitest. Unitários (schemas, contrato do worker, regras de revelação do worker, servidor TLS com
certificados de teste do PKI, cliente com erros, metadata da trilha, env); e2e com Postgres, Vault e Redis reais, worker
real em processo, `createTestApp({ vault: 'api' })` com sessões reais e `REPORTS_CLOCK` controlado.

**Target Platform**: containers Linux (`node:26-alpine`), on-premise; API e worker na mesma rede interna.

**Project Type**: web-service (API NestJS) + serviço interno (worker).

**Performance Goals**: pedido, decisão e abertura em até 1 s; envio identificado até 1 s a mais que o anônimo (SC-006).

**Constraints**:

- A API nunca usa a `identity-kek` (D24, D43); só o worker; cliente do Vault da API continua recusando a chave.
- Identificação nunca em log, trilha, erro, fila, cache ou coluna legível pela API; justificativa só cifrada.
- Rotas administrativas: habilidade declarada; `resolve` da denúncia antes de ler conteúdo; `authorize` depois.
- Vault e worker sempre fora da transação; trilha na mesma transação da escrita; leituras auditadas antes da resposta.
- Coordenação com a feature 013 em andamento: edições pontuais em arquivos compartilhados (catálogo da trilha, env,
  compose, `.env.example`), commits com pathspec e trava; e2e e timing sob a trava.

**Scale/Scope**: 1 campo público, 6 rotas administrativas, 1 processo novo, 1 migration, 3 ações novas na trilha.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Princípio                    | Como o plano cumpre                                                                                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I. Anonimato                 | Rota pública só ganha um campo no corpo; nada de IP/UA/cabeçalho; anônimo inalterado (R9); nada no caminho.                                                           |
| II. Minimização              | Só nome, cargo e contato (200 caracteres); nada da identidade em log, trilha, erro; lista sem relato.                                                                 |
| III. Criptografia            | Identificação com DEK própria na `identity-kek`, só no worker; justificativa com a DEK da denúncia; canal mTLS; sem cifra caseira (formato v1 existente, TLS padrão). |
| IV. Acesso mínimo            | Habilidades e escopo da 007; quatro olhos na política e no CHECK; abertura só por quem pediu; worker confere de novo.                                                 |
| V. Auditoria                 | Toda escrita e leitura sensível na trilha (inclusive a lista do DPO e o worker), metadata só com ids/códigos.                                                         |
| VI. Banco como última defesa | Índice parcial do pendente, CHECK de consistência, CHECK existente de quatro olhos, perfis com acesso mínimo; migration com `down()`.                                 |
| VII. Testes primeiro         | Testes de não vazamento, quatro olhos, janela, isolamento (Vault, banco, TLS) escritos antes e falhando primeiro.                                                     |
| VIII. Qualidade              | Sem dependência nova; mesma imagem; lint/typecheck/testes/build/openapi.                                                                                              |
| IX. Simplicidade             | Só o backlog, mais a rota de leitura de pedidos que o front precisa (R5) e a trilha da lista (princípio V).                                                           |

**Resultado**: aprovado, com as exceções da tabela abaixo.

## Project Structure

### Documentation (this feature)

```text
specs/014-identity-vault/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── identidade-api.md
│   └── identity-worker.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/
├── identity-worker/                    # processo isolado (D105); nunca importado pela API
│   ├── main.ts                         # entrypoint (dist/identity-worker/main.js)
│   ├── identity-worker.module.ts       # Config, TypeORM (AuditLog), AuditService, chave, servidor
│   ├── worker-env.schema.ts            # ambiente próprio
│   ├── identity-key.client.ts          # Vault só na identity-kek (datakey/decrypt)
│   ├── identity-sealer.service.ts      # lacre e abertura (formato v1, DEK zerada)
│   ├── reveal-guard.ts                 # checagem da revelação no banco
│   └── worker-server.ts                # node:https, mTLS, roteamento, limites, erros com código
├── modules/identity-vault/
│   ├── identity-vault.module.ts
│   ├── worker-contract.ts              # schemas compartilhados API ↔ worker
│   ├── identity-payload.ts             # IdentityPayloadV1Schema e limites
│   ├── worker-client/
│   │   ├── identity-worker-client.module.ts
│   │   └── identity-worker.client.ts   # node:https + Agent mTLS, tempo, erros → 503
│   ├── reveal-requests.controller.ts   # rotas /reports/:id/identity-reveal-requests
│   ├── reveal-decisions.controller.ts  # rotas /identity-reveal-requests...
│   ├── reveal-requests.service.ts      # pedir, listar da denúncia, fila do DPO
│   ├── reveal-decisions.service.ts     # aprovar, rejeitar
│   ├── identity-reveal.service.ts      # abrir
│   ├── identity-vault.service.ts       # deleteAllForReport (RET-02)
│   ├── reveal-status.ts                # status efetivo (função pura)
│   ├── identity-vault.schemas.ts / .responses.ts
│   └── entities/ (existentes, com o índice e o CHECK novos)
├── modules/reports/                    # schema e envio com identity
├── modules/audit/                      # ações e metadata novas
├── modules/crypto/encryption-context.ts # + reporter_identities.payload_enc
├── config/env.schema.ts                # IDENTITY_WORKER_*
└── database/migrations/1796600000000-IdentityVault.ts

docker/vault/identity-worker-dev-policy.hcl, init-transit.sh (AppRole e PKI), identity-tls-init.sh
docker/postgres/01-roles.sh (app_identity_worker)
docker-compose.dev.yml, docker-compose.yml, .github/workflows/ci.yml
docs/deploy/identity-worker.md, docs/deploy/vault/README.md
test/identity-vault/*.e2e-spec.ts, test/identity-vault/support.ts, test/support/identity-tls.ts
```

**Structure Decision**: API NestJS única com um segundo entrypoint (`src/identity-worker/`) compilado no mesmo `dist/`,
como o `cli.ts`. O worker reaproveita funções puras e serviços sem estado (formato de campo, contexto de cifragem,
`AuditService`, `VaultAuth`/`vault-http`) e nunca carrega o `AppModule`; a API nunca importa `src/identity-worker/`
(teste de convenção).

## Complexity Tracking

| Exceção                                                                                            | Por quê                                                                                    | Alternativa mais simples descartada                                       |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Processo novo com servidor TLS próprio                                                             | IDV-06/D24: só o worker alcança a `identity-kek`                                           | Decifrar na API (viola D24 e o princípio III)                             |
| PKI do Vault para certificados de dev, CI e testes                                                 | mTLS exige certificados; a imagem não tem `openssl`; chave commitada é vazamento           | Certificados fixos no repositório (gitleaks, chave pública conhecida)     |
| Busca do pedido antes do `resolve` nas rotas por id de pedido                                      | O id da denúncia sai do pedido                                                             | Pôr o id da denúncia no caminho (duas chaves na URL, sem ganho de escopo) |
| `GET /reports/:id/identity-reveal-requests` sem `paginate()` (teto 100)                            | Poucos pedidos por denúncia; o front mostra todos                                          | Cursor numa lista que cabe numa página                                    |
| Lista do DPO com o escopo por `scopePredicateSql` (`identity.approve`) em vez de `scopeReportsFor` | `scopeReportsFor` aplica `reports.list`; a lista é de pedidos, com a habilidade de decidir | Filtrar depois de carregar (proibido)                                     |
| `IDENTITY_SEALED` pode existir sem denúncia (lacre feito, gravação falhou)                         | Atomicidade da denúncia com a identificação (R2)                                           | Worker gravar a identificação (não atômico)                               |
