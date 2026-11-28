# Implementation Plan: Acompanhamento público da denúncia por protocolo e chave

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/010-public-report-tracking/spec.md`

## Summary

PUB-01 a PUB-04 sobre o que a 009 entregou (`AccessKeyHasher`, `canonicalAccessKey`, `toReporterDate`, `REPORTS_CLOCK`,
`reports`, `report_status_history`) e a infraestrutura existente (`AuditService`, `RedisThrottlerStorage`,
`hmac-keys.ts`, `REPORTER_TOKEN_SECRET`):

- **Abrir o acesso** `POST /api/public/v1/tracking/sessions`: normaliza protocolo e chave, faz sempre uma consulta, um
  argon2id (hash fictício quando não há denúncia) e um registro na trilha; 401 único para inexistente, malformado, chave
  errada e expurgada; 200 `{ token, expiresAt }` no sucesso.
- **Credencial**: JWT HS256 pelo `JwtSigner`/`JwtVerifier` do `@nestjs/authentication` 0.1.8 já fixado, sem ligar Bearer
  no guard global; `ReporterTokenGuard` próprio nas rotas do denunciante, que confere denúncia não expurgada e revogação
  a cada requisição.
- **Andamento** `GET /api/public/v1/me/report`: status público em código (com `ARCHIVED` herdando o anterior), desfecho,
  prazo de resposta gravado, categoria, datas e linha do tempo sem repetição, `canReply`; `REPORTER_REPORT_VIEWED` antes
  da resposta. Nada é decifrado.
- **Limite de tentativas** sem IP: por protocolo (HMAC com chave por finalidade) e global, no Redis, 429 com
  `Retry-After`.
- **Encerrar** `DELETE /api/public/v1/tracking/sessions/current`: revogação por `jti` no Redis até expirar.
- **Banco**: `reports.reply_due_at` com CHECK de equivalência com `AWAITING_REPORTER`.

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes — `@nestjs/authentication` 0.1.8 (`JwtSigner`, `JwtVerifier`), `@nestjs/throttler`
6.7.1 (só o tipo do storage), `ioredis` 5, zod 4, TypeORM 1.x, `@nestjs/swagger`, `nestjs-pino`. **Nenhuma dependência
nova.**

**Storage**: PostgreSQL 18 — migration `ReporterTracking` (1 coluna e 1 CHECK em `reports`; nenhuma tabela nova). Redis
(contadores do limite e marcas de revogação, efêmeros).

**Testing**: Vitest.

- Unitários: `canonicalProtocol`, `public-status` (mapeamento, desfecho, `canReply`, linha do tempo), política e
  emissão/verificação da credencial, chaves do limite, `env.schema` e `hmac-keys` com as novas entradas.
- e2e com Postgres e Redis reais e `createTestApp({ vault: 'api' })`: acesso, guarda, andamento, limite, encerramento,
  banco, não vazamento (`LogCapture`, textos curtos) e contrato (OpenAPI e validadores do portal).
- `test:timing`: novo `test/public-tracking/access-denied.timing-spec.ts`.

**Target Platform**: container Linux (`node:26-alpine`), on-premise, atrás do nginx do portal (remove `X-Forwarded-For`,
`X-Real-IP`, `Forwarded` e `Cookie`, D38).

**Project Type**: web-service (API NestJS).

**Performance Goals**: abrir o acesso em até 1 s no p95 (um argon2id de ~100 ms, uma consulta indexada pelo UNIQUE do
protocolo, uma transação com a trilha); andamento em até 1 s (duas consultas indexadas e um registro na trilha).

**Constraints**:

- Rotas públicas sem parâmetro de caminho nem query, sem cookie, sem registro de IP, user-agent, cabeçalho ou corpo.
- Protocolo, chave e credencial nunca em log, trilha, erro ou chave do Redis em claro.
- 401 com corpo, cabeçalhos e trabalho iguais em toda recusa (D75).
- A área administrativa continua só com a sessão por cookie: nada de Bearer no guard global (D53).
- Nenhum Vault nesta feature; nenhum conteúdo decifrado.
- Catálogo de ações da trilha e de habilidades inalterados.

**Scale/Scope**: 3 rotas públicas, 1 guarda, 1 migration pequena, 5 user stories; acessos esporádicos de poucos milhares
de denunciantes por ano.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

**Antes da pesquisa (Phase 0)**:

- [x] **I. Anonimato**
  - Rotas públicas sem parâmetro de caminho nem query; protocolo e chave só no corpo, credencial só no cabeçalho
    `Authorization`. Nenhum cookie lido ou emitido.
  - Nenhum IP, user-agent, cabeçalho ou fingerprint em log, banco, trilha ou contador: o limite conta por protocolo
    derivado com chave secreta e no total, nunca por pessoa (R3). Trilha com ator `REPORTER` e IP/UA nulos (D46).
  - Respostas e trabalho iguais para inexistente, malformado, chave errada e expurgada (R2), com teste de tempo.
  - Sem conta: acesso por protocolo + chave, conferido contra o hash argon2id (D05, D67). Nenhum nome da equipe na
    resposta (só códigos; o rótulo "Equipe de apuração" é do front e das mensagens futuras).
- [x] **II. Minimização**: o andamento não devolve nem decifra o relato; só status em código, desfecho, datas sem hora,
      categoria e `canReply`. Nada do que foi digitado vai para a trilha (`REPORTER_ACCESS_DENIED` sem recurso nem
      metadata). Nenhuma telemetria.
- [x] **III. Criptografia**: nada cifrado ou decifrado; argon2id do `node:crypto` (D67) e assinatura HS256 de pacote
      oficial já fixado, sem código caseiro; segredo próprio do denunciante, distinto do da sessão. A API não usa a
      `identity-kek`.
- [x] **IV. Acesso**: nenhuma rota administrativa nova. A guarda do denunciante restringe tudo à denúncia da credencial
      (id só da credencial). A credencial não abre a área administrativa; a sessão da equipe não abre a do denunciante.
- [x] **V. Auditoria**: `REPORTER_ACCESS_GRANTED`/`DENIED` na mesma transação da decisão; `REPORTER_REPORT_VIEWED` antes
      da resposta (sem registro, sem andamento). Nada altera `audit_logs`. Ações já no catálogo, sem metadata.
- [x] **VI. Banco**: `reply_due_at` com CHECK de equivalência; migration à mão com `down()`; entidade já registrada;
      nenhum ler-e-salvar (só leituras e o `INSERT` da trilha).
- [x] **VII. Testes**: cada regra (normalização, 401 único, tempo, guarda, mapeamento, linha do tempo, limite sem IP,
      revogação, não vazamento com `XQZ`) tem teste escrito antes e falhando primeiro.
- [x] **VIII. Qualidade**: stack fixa, nenhuma dependência nova (pacote oficial avaliado primeiro), lint, tipos, testes,
      `openapi:export`.
- [x] **IX. Simplicidade**: só PUB-01 a PUB-04; mensagens, anexos e transições ficam para as features delas. O limite de
      tentativas é segurança da rota de entrada, não proteção contra spam (D15 continua fora). Decisões D74 a D79
      registradas no ADR na primeira tarefa.

**Re-check após o design (Phase 1)**: todos os portões continuam ✅.

- **I**: o logger já descarta `Authorization` e corpo; o teste de não vazamento cobre protocolo, chave, credencial e IP.
  As chaves do Redis só têm HMAC e `jti` aleatório (data-model). A credencial carrega o id (UUID v7): fica só em memória
  no navegador do próprio denunciante (R1, pergunta ao usuário).
- **IV/D53**: o `JwtBearerProvider` não é registrado; o guard global continua só com a sessão por cookie (R1). Teste de
  credencial do denunciante em rota administrativa.
- **V**: as recusas no limite (429) não chegam a gravar na trilha; isso evita inundação e é documentado (R3).
- **VI**: o preenchimento defensivo da migration deixa o CHECK aplicável mesmo se existir denúncia em
  `AWAITING_REPORTER` (R5); fábricas de teste ajustadas na mesma tarefa.
- **Complexity Tracking**: uma exceção a uma regra do AGENTS.md (não da constituição), justificada abaixo.

## Decisões a confirmar com o usuário (padrões adotados no plano)

- **Q1** — `ARCHIVED` sem desfecho → `CLOSED` (D77), em vez do literal do backlog (`CONCLUDED`).
- **Q2** — prazo de resposta gravado em `reports.reply_due_at` agora (D78), com a CASE-01 passando a preenchê-lo.
- **Q3** — limites padrão: 10 por protocolo a cada 15 min e 300 no total por minuto, sem progressão (D76).
- **Q4** — PUB-04 (marco Produção) incluída nesta feature (D79).
- **Q5** — `sub` = id da denúncia (UUID v7) na credencial, como o backlog pede; alternativa: token opaco no Redis (R1).

## Decisões novas (registrar no `docs/adr/README.md` na primeira tarefa, conferindo antes o último número; hoje D73)

| #   | Tema                                | Decisão (resumo)                                                                                                                                                                                                                                                                |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D74 | Credencial do denunciante           | JWT HS256 por `JwtSigner`/`JwtVerifier` do `@nestjs/authentication` 0.1.8, sem `accessToken` no módulo nem Bearer no guard global; `REPORTER_TOKEN_SECRET`, `aud` `reporter`, `typ` `reporter+jwt`, 15 min sem renovação; `ReporterTokenGuard` só nas rotas do denunciante (R1) |
| D75 | Acesso em tempo constante           | 1 consulta, 1 argon2id (hash fictício pré-calculado) e 1 registro na trilha em todo desfecho; 401 único para inexistente, malformado, chave errada e expurgada; `test:timing` (R2)                                                                                              |
| D76 | Limite de tentativas do denunciante | Sem IP: por protocolo (HMAC `throttle-protocol`) e global, janela fixa no Redis, `TRACKING_RATE_LIMIT_*`; 429 `TOO_MANY_ATTEMPTS` com `Retry-After`, sem argon2id e sem trilha (R3)                                                                                             |
| D77 | Status público e linha do tempo     | Mapeamento do PUB-03 com `ARCHIVED` herdando o status anterior; linha do tempo só com datas, sem repetição consecutiva; `reporterCanReply` compartilhado com a MSG-01 (R4)                                                                                                      |
| D78 | Prazo de resposta gravado           | `reports.reply_due_at` com CHECK de equivalência com `AWAITING_REPORTER`; gravado pela CASE-01, lido pela PUB-03 (R5)                                                                                                                                                           |
| D79 | Encerramento do acesso              | Revogação por `jti` no Redis até a expiração; guard confere a cada requisição; falha fechada (503) sem Redis (R6)                                                                                                                                                               |

Também na primeira tarefa: linhas na tabela "Decisões tomadas" de `docs/tarefas/README.md` para Q1 a Q5 (com as
respostas do usuário) e o ajuste dos backlogs `08-public-tracking.md` (mapeamento de `ARCHIVED`, limite) e
`09-case-management.md` (CASE-01 grava e limpa `reply_due_at`).

## Project Structure

### Documentation (this feature)

```text
specs/010-public-report-tracking/
├── plan.md
├── research.md                    # R1–R10
├── data-model.md
├── quickstart.md
├── contracts/acompanhamento-api.md
├── checklists/requirements.md
└── tasks.md                       # (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── config/env.schema.ts                              # TRACKING_RATE_LIMIT_* (padrões 10/900, 300/60)
├── infra/auth/hmac-keys.ts                           # + finalidade 'throttle-protocol'
├── database/migrations/<ts>-ReporterTracking.ts      # reply_due_at + CHECK, preenchimento defensivo, down()
├── modules/reports/
│   ├── protocol.ts                                   # + canonicalProtocol() (R2)
│   ├── entities/report.entity.ts                     # + replyDueAt, @Check
│   └── reports.module.ts                             # exporta REPORTS_CLOCK (se ainda não exporta)
└── modules/public-tracking/
    ├── public-tracking.module.ts                     # importa Reports, Crypto (AccessKeyHasher), Audit; controllers
    ├── reporter-token-policy.ts                      # TTL 15 min, issuer, audience, typ (R1)
    ├── reporter-token.service.ts                     # JwtSigner/JwtVerifier com REPORTER_TOKEN_SECRET e REPORTS_CLOCK
    ├── reporter-token.guard.ts                       # ReporterTokenGuard + ReporterRoute() + @Reporter() (R1, R6)
    ├── reporter-revocations.ts                       # marca/consulta de jti no Redis (R6)
    ├── tracking-rate-limits.ts                       # TRACKING_RATE_LIMITS do ambiente (R3)
    ├── tracking-throttle.guard.ts                    # contadores por protocolo e global, 429 (R3)
    ├── tracking-access.service.ts                    # abertura em tempo constante, hash fictício (R2)
    ├── public-status.ts                              # mapeamento, desfecho, canReply, linha do tempo (R4)
    ├── reporter-tracking.service.ts                  # andamento + REPORTER_REPORT_VIEWED (R7)
    ├── tracking.schemas.ts                           # entrada (strictObject) e respostas (zod → OpenAPI)
    ├── tracking-sessions.controller.ts               # @PublicApi('tracking'): POST sessions, DELETE sessions/current
    └── reporter-me.controller.ts                     # @PublicApi('me'): GET report

test/
├── public-tracking/
│   ├── access.e2e-spec.ts                            # US1
│   ├── access-denied.timing-spec.ts                  # US1 (test:timing)
│   ├── reporter-guard.e2e-spec.ts                    # US2
│   ├── report.e2e-spec.ts                            # US3
│   ├── rate-limit.e2e-spec.ts                        # US4
│   ├── sign-out.e2e-spec.ts                          # US5
│   ├── constraints.e2e-spec.ts                       # CHECK de reply_due_at, down(), drift
│   ├── no-leak.e2e-spec.ts                           # protocolo, chave, credencial, IP
│   └── support.ts                                    # app com Redis de prefixo próprio, envio + abertura de acesso
├── openapi/tracking-contract.e2e-spec.ts             # OpenAPI × respostas × toAccessGrant/toTrackingReport do portal
└── support/factories.ts                              # reply_due_at automático em AWAITING_REPORTER; histórico
openapi/public.json                                   # regerado
docs/adr/README.md, docs/tarefas/README.md,
docs/tarefas/08-public-tracking.md, 09-case-management.md, AGENTS.md, README.md
specs/001-transversal-infrastructure/contracts/environment.md, .env.example
```

**Structure Decision**: projeto único. O domínio fica em `src/modules/public-tracking/` (módulo já existe, vazio); a
normalização do protocolo fica ao lado da chave em `src/modules/reports/protocol.ts`; a finalidade de HMAC nova entra no
catálogo único `hmac-keys.ts`. `src/common/http` não muda.

## Complexity Tracking

| Violation                                                                                                             | Why Needed                                                                                                                                      | Simpler Alternative Rejected Because                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rota de entrada sem o `AuthThrottleGuard` (regra do AGENTS.md: "rota nova de entrada passa pelo `AuthThrottleGuard`") | O `AuthThrottleGuard` conta por IP, que o princípio I proíbe registrar na área pública; atrás do proxy do portal o IP é sempre o do proxy (D38) | Usar o guard existente violaria a constituição (que prevalece sobre o AGENTS.md); throttlers nomeados no mesmo `ThrottlerModule` passariam a valer também no login (R3). A regra do AGENTS.md é ajustada para citar a exceção (D76) |
