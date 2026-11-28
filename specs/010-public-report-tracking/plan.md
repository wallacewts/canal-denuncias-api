# Implementation Plan: Acompanhamento público da denúncia por protocolo e chave

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-28 | **Spec**:
[spec.md](spec.md)

**Input**: Feature specification from `specs/010-public-report-tracking/spec.md`

## Summary

PUB-01 a PUB-04 sobre o que a 009 entregou (`AccessKeyHasher`, `canonicalAccessKey`, `toReporterDate`, `REPORTS_CLOCK`,
`reports`, `report_status_history`) e a infraestrutura existente (`AuditService`, `RedisConnection`,
`RedisThrottlerStorage`, `hmac-keys.ts`):

- **Abrir o acesso** `POST /api/public/v1/tracking/sessions`: normaliza protocolo e chave, faz sempre uma consulta, um
  argon2id (hash fictício sem denúncia) e um registro na trilha; 401 único; 200 `{ token, expiresAt }` no sucesso.
- **Credencial opaca** (Q5): 256 bits aleatórios em base64url; no Redis só o HMAC → id da denúncia, 15 min sem
  renovação. `ReporterSessionGuard` nas rotas do denunciante. Sem JWT e sem `REPORTER_TOKEN_SECRET` (removido).
- **Andamento** `GET /api/public/v1/me/report`: status público em código (`ARCHIVED` herda o anterior), desfecho, prazo
  gravado, categoria, datas, linha do tempo sem repetição, `canReply`; `REPORTER_REPORT_VIEWED` antes da resposta.
- **Limite de tentativas** sem IP: 10 por protocolo a cada 15 min e 60 no total por minuto, 429 com `Retry-After`.
- **Encerrar** `DELETE /api/public/v1/tracking/sessions/current`: apaga a credencial.
- **Banco**: `reports.reply_due_at` com CHECK de equivalência e CHECK de desfecho em `CONCLUDED`.

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes — `ioredis` 5, `@nestjs/throttler` 6.7.1 (só o storage), zod 4, TypeORM 1.x,
`@nestjs/swagger`, `nestjs-pino`, `node:crypto`. **Nenhuma dependência nova.**

**Storage**: PostgreSQL 18 — migration `ReporterTracking` (1 coluna e 2 CHECKs em `reports`). Redis (credenciais e
contadores, efêmeros).

**Testing**: Vitest. Unitários (`canonicalProtocol`, `public-status`, sessões do denunciante com Redis falso, chaves do
limite, `env.schema`, `hmac-keys`); e2e com Postgres e Redis reais e `createTestApp({ vault: 'api' })`; novo
`test/public-tracking/access-denied.timing-spec.ts` em `test:timing`.

**Target Platform**: container Linux (`node:26-alpine`), on-premise, atrás do nginx do portal (D38).

**Project Type**: web-service (API NestJS).

**Performance Goals**: abrir o acesso e consultar o andamento em até 1 s no p95 (SC-008, medido fora do CI).

**Constraints**:

- Rotas públicas sem parâmetro de caminho nem query, sem cookie, sem registro de IP, user-agent, cabeçalho ou corpo.
- Protocolo, chave e credencial nunca em log, trilha, erro ou chave do Redis em claro.
- 401 igual em toda recusa (D75). Área administrativa só com cookie (D53).
- Nenhum Vault; nada decifrado. Catálogos da trilha e de habilidades inalterados. `src/common/http` não muda.

**Scale/Scope**: 3 rotas públicas, 1 guarda, 1 migration pequena, 5 user stories.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] **I. Anonimato**: sem parâmetro na URL; protocolo e chave só no corpo, credencial só no `Authorization`; nenhum
      cookie. Nenhum IP, user-agent ou fingerprint em log, banco, trilha ou contador (limite por protocolo derivado e
      global). Respostas e trabalho iguais em toda recusa. Credencial opaca, sem id nem horário da denúncia.
- [x] **II. Minimização**: o andamento não devolve nem decifra o relato; `REPORTER_ACCESS_DENIED` sem nada do digitado.
- [x] **III. Criptografia**: nada cifrado; argon2id do `node:crypto` (D67) e HMAC-SHA-256 com chaves por finalidade, sem
      código caseiro. A API não usa a `identity-kek`.
- [x] **IV. Acesso**: nenhuma rota administrativa nova; a guarda restringe à denúncia da credencial (id só do servidor).
- [x] **V. Auditoria**: `REPORTER_ACCESS_*` na transação da decisão; `REPORTER_REPORT_VIEWED` antes da resposta. Nada
      altera `audit_logs`.
- [x] **VI. Banco**: dois CHECKs novos; migration à mão com `down()`; nenhum ler-e-salvar.
- [x] **VII. Testes**: toda regra com teste escrito antes e falhando primeiro.
- [x] **VIII. Qualidade**: stack fixa, nenhuma dependência nova.
- [x] **IX. Simplicidade**: só PUB-01 a 04. O limite de tentativas é a **nova decisão sobre abuso** que o princípio exige
      (D76), restrita à rota de entrada do acompanhamento. Decisões D74 a D79 no ADR antes do código.

**Re-check após o design**: todos ✅. O risco da trilha sob ataque (até ~86 mil `REPORTER_ACCESS_DENIED` por dia com o
limite global de 60/min) está registrado e aceito na D76. Uma exceção ao AGENTS.md no Complexity Tracking.

## Decisões do usuário (2026-11-28)

- **Q1**: `ARCHIVED` sem desfecho → `CLOSED`.
- **Q2**: prazo de resposta gravado em `reports.reply_due_at`; CASE-01 preenche. Junto, CHECK de desfecho em `CONCLUDED`
  (sem dado violando no banco de dev).
- **Q3**: 10 por protocolo a cada 15 min e 60 no total por minuto, sem progressão.
- **Q4**: PUB-04 nesta feature.
- **Q5**: credencial opaca no Redis (refaz a D74).

## Decisões novas (registrar no `docs/adr/README.md` na T001; hoje termina em D73)

| #   | Tema                                | Decisão (resumo)                                                                                                                                                                    |
| --- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D74 | Credencial do denunciante           | Opaca, 256 bits base64url; Redis com HMAC (`reporter-session`) → id da denúncia, TTL 15 min sem renovação; guard próprio; sem JWT nem `REPORTER_TOKEN_SECRET` (R1)                  |
| D75 | Acesso em tempo constante           | 1 consulta, 1 argon2id (hash fictício), 1 registro na trilha; 401 único; `test:timing` (R2)                                                                                         |
| D76 | Limite de tentativas do denunciante | Sem IP: por protocolo (HMAC `throttle-protocol`, 10/15 min) e global (60/min), sem progressão; nova decisão sobre abuso do princípio IX, só nessa rota; risco da trilha aceito (R3) |
| D77 | Status público e linha do tempo     | `ARCHIVED` herda o status anterior; linha do tempo só com datas, sem repetição; `reporterCanReply` para a MSG-01 (R4)                                                               |
| D78 | Prazo de resposta e desfecho        | `reply_due_at` com CHECK de equivalência, gravado pela CASE-01; CHECK de desfecho em `CONCLUDED` (R5)                                                                               |
| D79 | Encerramento do acesso              | `DELETE /tracking/sessions/current` apaga a credencial; sem Redis, 503 (R6)                                                                                                         |

## Project Structure

### Documentation (this feature)

```text
specs/010-public-report-tracking/
├── plan.md, research.md (R1–R10), data-model.md, quickstart.md
├── contracts/acompanhamento-api.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/
├── app.setup.ts, scripts/export-openapi.ts          # addBearerAuth 'reporter' (opaque); sem REPORTER_TOKEN_SECRET
├── config/env.schema.ts                             # TRACKING_RATE_LIMIT_*; remove REPORTER_TOKEN_SECRET
├── infra/auth/hmac-keys.ts                          # + 'reporter-session', 'throttle-protocol'
├── database/migrations/<ts>-ReporterTracking.ts     # reply_due_at + 2 CHECKs, preenchimento defensivo, down()
├── modules/reports/
│   ├── protocol.ts                                  # + canonicalProtocol()
│   ├── entities/report.entity.ts                    # + replyDueAt, 2 @Check
│   └── reports.module.ts                            # exporta REPORTS_CLOCK
└── modules/public-tracking/
    ├── public-tracking.module.ts
    ├── reporter-session-policy.ts                   # REPORTER_SESSION_TTL_MS, provider REPORTER_SESSION_TTL
    ├── reporter-sessions.ts                         # issue / resolve / revoke no Redis (HMAC), 503 sem Redis
    ├── reporter-session.guard.ts                    # ReporterSessionGuard, ReporterRoute(), @Reporter()
    ├── tracking-rate-limits.ts                      # TRACKING_RATE_LIMITS
    ├── tracking-throttle.guard.ts                   # contadores por protocolo e global, 429
    ├── tracking-access.service.ts                   # abertura em tempo constante
    ├── public-status.ts                             # mapeamento, desfecho, canReply, linha do tempo
    ├── reporter-tracking.service.ts                 # andamento + REPORTER_REPORT_VIEWED
    ├── tracking.schemas.ts                          # entrada e respostas (zod → OpenAPI)
    ├── tracking-sessions.controller.ts              # POST sessions, DELETE sessions/current
    └── reporter-me.controller.ts                    # GET me/report

test/public-tracking/{access,reporter-guard,report,rate-limit,sign-out,constraints,no-leak}.e2e-spec.ts,
  access-denied.timing-spec.ts, support.ts
test/support/fixtures/reporter-fixture.module.ts, test/support/factories.ts, test/support/test-env.ts
test/openapi/tracking-contract.e2e-spec.ts
openapi/public.json
docs/adr/README.md, docs/tarefas/{README,08-public-tracking,09-case-management}.md, AGENTS.md, README.md,
specs/001-transversal-infrastructure/contracts/environment.md, .env.example, docker-compose*.yml, .github/workflows/ci.yml
```

**Structure Decision**: projeto único; domínio em `src/modules/public-tracking/` (módulo já existe, vazio).

## Complexity Tracking

| Violation                                                                                                    | Why Needed                                                                                                                | Simpler Alternative Rejected Because                                                                                                             |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rota de entrada sem o `AuthThrottleGuard` (AGENTS.md: "rota nova de entrada passa pelo `AuthThrottleGuard`") | O `AuthThrottleGuard` conta por IP, proibido na área pública (princípio I); atrás do proxy o IP é sempre o do proxy (D38) | O guard existente violaria a constituição; throttlers nomeados no mesmo `ThrottlerModule` valeriam também no login. O AGENTS.md é ajustado (D76) |
