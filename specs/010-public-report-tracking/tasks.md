---
description: 'Tarefas da feature 010: acompanhamento público (PUB-01 a PUB-04)'
---

# Tasks: Acompanhamento público da denúncia por protocolo e chave

**Input**: Design documents from `specs/010-public-report-tracking/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R10), data-model.md, contracts/acompanhamento-api.md, quickstart.md

**Tests**: obrigatórios para toda regra de anonimato, credencial, auditoria e restrição do banco (princípio VII;
FR-026): cada teste é escrito antes da implementação e falha primeiro. Testes de "não vazou" usam também textos curtos.

**Organization**: por user story. Ordem: US1 (abrir o acesso) → US2 (guarda) → US3 (andamento) → US4 (limite) → US5
(encerrar).

**Restrições de todas as tarefas**: commit por fase ou história; nunca `--no-verify` nem push; ler antes de escrever;
stack de dev compartilhado (não parar nem recriar containers, nunca `down -v`, uma suíte e2e por vez); e2e com
`createTestApp({ vault: 'api' })`; nada de IP, user-agent, cabeçalho ou corpo em log, trilha ou contador; protocolo,
chave e credencial nunca na URL nem em log; `src/common/http` não muda; nenhum Bearer no guard global (D53).

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [x] T001 Registrar em `docs/adr/README.md`, depois da D73 (conferir antes), com status "Decidido", D74 a D79 conforme
      a tabela de `plan.md` (credencial opaca no Redis com HMAC `reporter-session`, sem JWT e sem
      `REPORTER_TOKEN_SECRET`; acesso em tempo constante; limite sem IP 10/15 min por protocolo e 60/min global, nova
      decisão sobre abuso do princípio IX só na rota de entrada, com o risco da trilha; `ARCHIVED` herda o status;
      `reply_due_at` e desfecho obrigatório em `CONCLUDED`; encerramento apaga a credencial). Mesmas larguras de coluna
- [x] T002 [P] `docs/tarefas/README.md` (tabela "Decisões tomadas": Q1 a Q5 de 28/11/2026);
      `docs/tarefas/08-public-tracking.md` (PUB-01: credencial opaca no lugar do token assinado, limite sem IP; PUB-03:
      `ARCHIVED` sem desfecho → `CLOSED`; PUB-04: revogação = apagar a credencial; nota "feature 010");
      `docs/tarefas/09-case-management.md` (CASE-01 grava/limpa `reply_due_at` e respeita o desfecho obrigatório; CASE-08
      consulta `reply_due_at`)

---

## Phase 2: Foundational

- [x] T003 [P] Teste da migration `test/public-tracking/constraints.e2e-spec.ts`: `AWAITING_REPORTER` sem
      `reply_due_at` recusado; `reply_due_at` em outro status recusado; `CONCLUDED` sem desfecho recusado; válidos
      aceitos; preenchimento defensivo (linha em `AWAITING_REPORTER` preparada entre `down()` e `up()`); `down()`
      remove coluna e CHECKs
- [x] T004 [P] Fábricas em `test/support/factories.ts`: `createBareReport` aceita `outcome` e `replyDueAt` e preenche
      `reply_due_at` sozinho em `AWAITING_REPORTER`; `createEncryptedReport` idem para status; helper
      `addStatusHistory(ds, reportId, entries)` com ator `SYSTEM` (CHECK de ator)
- [x] T005 Migration à mão `src/database/migrations/1796300000000-ReporterTracking.ts` e `replyDueAt` + `@Check`s em
      `src/modules/reports/entities/report.entity.ts` (depois de T003, T004); `npm run dev:migrate`
- [x] T006 [P] Testes antes: `src/config/env.schema.spec.ts` (`TRACKING_RATE_LIMIT_*` com padrões 10/900/60/60,
      inteiros positivos; `REPORTER_TOKEN_SECRET` deixa de ser exigida e é ignorada se vier);
      `src/infra/auth/hmac-keys.spec.ts` (finalidades `reporter-session` e `throttle-protocol` com chaves distintas)
- [x] T007 `src/config/env.schema.ts` (variáveis novas; remove `REPORTER_TOKEN_SECRET` e as regras dela),
      `src/infra/auth/hmac-keys.ts`, `.env.example`, `docker-compose.yml`, `docker-compose.dev.yml`,
      `.github/workflows/ci.yml`, `test/support/test-env.ts`, `src/scripts/export-openapi.ts`,
      `specs/001-transversal-infrastructure/contracts/environment.md` (depois do T006)
- [x] T008 [P] Teste antes em `src/modules/reports/protocol.spec.ts`: `canonicalProtocol`
- [x] T009 `canonicalProtocol()` em `src/modules/reports/protocol.ts` (depois do T008)
- [x] T010 [P] Teste antes `src/modules/public-tracking/reporter-sessions.spec.ts` (Redis falso em memória): `issue`
      devolve token `^[A-Za-z0-9_-]{43}$` e `expiresAt` = relógio + TTL, grava só a chave HMAC (nenhuma chave ou valor
      contém o token) com o TTL e `NX`; `resolve` devolve o id ou `null`, sem renovar o TTL; `revoke` apaga; token fora
      do formato → `null` sem consultar; erro do Redis → `DomainError` 503 `SERVICE_UNAVAILABLE`
- [x] T011 `src/modules/public-tracking/reporter-session-policy.ts` e `src/modules/public-tracking/reporter-sessions.ts`
      (depois do T010)
- [x] T012 `src/modules/reports/reports.module.ts` exporta `REPORTS_CLOCK`; `public-tracking.module.ts` importa
      `ReportsModule`, `CryptoModule`, `AuditModule`, `TypeOrmModule.forFeature([Report, ReportStatusHistory])` e provê
      `ReporterSessions` e o TTL; `test/public-tracking/support.ts` (`createTrackingApp()` com TTL e limites
      substituíveis e prefixo exclusivo, `submitReport()`, `openAccess()`)

---

## Phase 3: User Story 1 - Abrir o acesso (P1) 🎯 MVP

- [x] T013 [P] [US1] E2e `test/public-tracking/access.e2e-spec.ts`: sucesso (chaves exatas, token 43 base64url,
      `expiresAt` pelo relógio, `no-store`, sem `Set-Cookie`); normalizações; quatro recusas com status, corpo sem
      `requestId` e cabeçalhos (exceto `Date` e `x-request-id`) idênticos; trilha `GRANTED`/`DENIED` com IP/UA nulos
      mesmo com `X-Forwarded-For`, `User-Agent`, `Cookie`; mesma quantidade de consultas SQL nas recusas; 400 para corpo
      inválido, vazio, só espaços, longo, campo a mais, sem trilha; falha da trilha → 500 sem credencial no Redis
- [x] T014 [P] [US1] `test/public-tracking/access-denied.timing-spec.ts` (40 amostras, medianas < 10%)
- [x] T015 [P] [US1] `test/openapi/tracking-contract.e2e-spec.ts` (`describe` da abertura): OpenAPI e `toAccessGrant`
- [x] T016 [US1] `src/modules/public-tracking/tracking.schemas.ts` (entrada com `text({ min: 1, max })` + não só
      espaços; resposta `{ token, expiresAt }`)
- [x] T017 [US1] `src/modules/public-tracking/tracking-access.service.ts` (hash fictício no `onModuleInit`, fluxo R2)
- [x] T018 [US1] `src/modules/public-tracking/tracking-sessions.controller.ts` (`@PublicApi('tracking')`,
      `@Post('sessions')`, `@HttpCode(200)`) e `addBearerAuth` em `src/app.setup.ts` e `src/scripts/export-openapi.ts`
- [x] T019 [US1] `npm run openapi:export`

---

## Phase 4: User Story 2 - Guarda (P1)

- [x] T020 [P] [US2] Fixture `test/support/fixtures/reporter-fixture.module.ts` (`@PublicApi('me')`, `@Get('fixture')`
      com `ReporterRoute()`) e e2e `test/public-tracking/reporter-guard.e2e-spec.ts`, emitindo credenciais pelo
      `ReporterSessions` (independe da US1): A só vê A; sem cabeçalho, `Basic`, fora do formato, inventado, alterado,
      expirado (TTL curto), apagado, denúncia inexistente ou expurgada → 401 idêntico; cookie da equipe → 401;
      credencial em `GET /api/admin/v1/reports` → 401; Redis falhando → 503; credencial fora dos logs
- [x] T021 [US2] `src/modules/public-tracking/reporter-session.guard.ts` (`ReporterSessionGuard`, `ReporterRoute()` com
      `@ApiBearerAuth('reporter')`, `@Reporter()`)

---

## Phase 5: User Story 3 - Andamento (P1)

- [x] T022 [P] [US3] Unitário `src/modules/public-tracking/public-status.spec.ts`
- [x] T023 [P] [US3] E2e `test/public-tracking/report.e2e-spec.ts`
- [x] T024 [P] [US3] Contrato (`describe` do andamento em `test/openapi/tracking-contract.e2e-spec.ts`): OpenAPI e
      `toTrackingReport` para cada status público
- [x] T025 [US3] `src/modules/public-tracking/public-status.ts`
- [x] T026 [US3] Schema da resposta e `src/modules/public-tracking/reporter-tracking.service.ts`
- [x] T027 [US3] `src/modules/public-tracking/reporter-me.controller.ts` (`@PublicApi('me')`, `@Get('report')`);
      `npm run openapi:export`

---

## Phase 6: User Story 4 - Limite (P1)

- [x] T028 [P] [US4] Unitários `tracking-rate-limits.spec.ts` e `tracking-throttle.guard.spec.ts` (chave HMAC do
      protocolo normalizado, nenhuma chave com o protocolo, nunca lê `req.ip` nem cabeçalhos)
- [x] T029 [P] [US4] E2e `test/public-tracking/rate-limit.e2e-spec.ts`
- [x] T030 [US4] `src/modules/public-tracking/tracking-rate-limits.ts`
- [x] T031 [US4] `src/modules/public-tracking/tracking-throttle.guard.ts` no `POST sessions`; `npm run openapi:export`

---

## Phase 7: User Story 5 - Encerrar (P3)

- [x] T032 [P] [US5] E2e `test/public-tracking/sign-out.e2e-spec.ts`
- [x] T033 [US5] `@Delete('sessions/current')` com `ReporterRoute()` e `@HttpCode(204)`; `npm run openapi:export`

---

## Phase 8: Polish

- [x] T034 [P] E2e `test/public-tracking/no-leak.e2e-spec.ts` (logs, `audit_logs`, corpos de erro, chaves do Redis)
- [x] T035 [P] Convenções (`test/conventions/*`) verdes; ajustar só se a regra mudar
- [x] T036 [P] `AGENTS.md` e `README.md` (D74 a D79; exceção do `AuthThrottleGuard`; variáveis novas; sem
      `REPORTER_TOKEN_SECRET`)
- [x] T037 [P] `docs/tarefas/08-public-tracking.md`: critérios marcados e nota do que as próximas tarefas reaproveitam
- [x] T038 Validação final: lint, typecheck, test, test:e2e (uma suíte por vez), test:timing (isolado), build,
      cobertura ≥ 80% em `src/modules/public-tracking`, `migration:generate` sem diferença, medição do SC-008 fora do
      CI (10 aberturas e 20 consultas, p95 ≤ 1 s; medido em 2026-11-28: abertura 65,7 ms, andamento 11,0 ms)

## Dependencies

- Setup → Foundational → US1. US2 depende só da Foundational (emite pelo `ReporterSessions`). US3 depende da US2 e do
  T005. US4 depende da US1. US5 depende da US1 e da US2. Polish por último.
- Paralelos: T001 ∥ T002; T003 ∥ T004 ∥ T006 ∥ T008 ∥ T010; testes de cada story entre si. E2e sempre um por vez no
  stack compartilhado.

## Implementation Strategy

MVP = Setup, Foundational, US1, US2, US3 (o front troca o simulador na abertura e no andamento); US4 antes de
produção; US5 e Polish por último. Nenhuma dependência nova.
