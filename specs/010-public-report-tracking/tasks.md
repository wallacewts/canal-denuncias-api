---
description: 'Tarefas da feature 010: acompanhamento público (PUB-01 a PUB-04)'
---

# Tasks: Acompanhamento público da denúncia por protocolo e chave

**Input**: Design documents from `specs/010-public-report-tracking/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R10), data-model.md, contracts/acompanhamento-api.md, quickstart.md

**Tests**: obrigatórios para toda regra de anonimato, credencial, permissão, auditoria e restrição do banco (constituição,
princípio VII; FR-026): cada teste é escrito antes da implementação e precisa falhar primeiro. Testes de "não vazou"
usam também textos curtos (`XQZ`, trechos de 3 caracteres do protocolo).

**Organization**: tarefas agrupadas por user story da spec. Ordem: US1 (abrir o acesso) → US2 (guarda) → US3
(andamento) → US4 (limite, sobre a rota da US1) → US5 (encerrar, P3).

**Restrições de todas as tarefas**: sem commit nem push sem pedido do usuário; nunca abrir arquivo para escrita sem ler
antes; stack de dev compartilhado (não parar nem recriar containers, nunca `down -v`, uma suíte e2e por vez); e2e com
`createTestApp({ vault: 'api' })`; nada de IP, user-agent, cabeçalho ou corpo em log, trilha ou contador; protocolo,
chave e credencial nunca na URL nem em log; `src/common/http` não muda; nenhum Bearer no guard global (D53).

**Antes do implement**: aplicar as respostas do usuário a Q1–Q5 (plan.md). Se alguma resposta mudar um padrão, ajustar
spec, research, data-model, contrato e as tarefas afetadas antes de começar.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivos diferentes, sem dependência de tarefa incompleta)
- **[Story]**: user story da spec (US1 a US5)

---

## Phase 1: Setup

**Purpose**: decisões registradas antes do código (princípio IX).

- [ ] T001 Registrar em `docs/adr/README.md`, depois da última linha existente (conferir antes; hoje termina em D73; se
      já houver D74, renumerar a partir do próximo livre e ajustar `plan.md` e `research.md`), com status "Decidido":
      **D74** credencial do denunciante (JWT HS256 por `JwtSigner`/`JwtVerifier` do `@nestjs/authentication` 0.1.8, sem
      `accessToken` no módulo nem Bearer no guard global, `REPORTER_TOKEN_SECRET`, `aud` `reporter`, `typ`
      `reporter+jwt`, 15 min sem renovação, guard próprio; R1); **D75** acesso em tempo constante (1 consulta, 1
      argon2id com hash fictício pré-calculado, 1 registro na trilha; 401 único; R2); **D76** limite de tentativas sem IP
      (por protocolo com HMAC `throttle-protocol` e global, Redis, `TRACKING_RATE_LIMIT_*`, 429 `TOO_MANY_ATTEMPTS`;
      exceção ao `AuthThrottleGuard`; R3); **D77** status público e linha do tempo (`ARCHIVED` herda o anterior, só
      datas, sem repetição consecutiva; R4); **D78** `reports.reply_due_at` com CHECK de equivalência, gravado pela
      CASE-01 (R5); **D79** revogação por `jti` no Redis, falha fechada (R6). Mesmas larguras de coluna da tabela, sem
      mexer em linhas de outros (`git diff -w`). Aplicar as respostas do usuário a Q1–Q5
- [ ] T002 [P] Acrescentar à tabela "Decisões tomadas" de `docs/tarefas/README.md` (data da resposta) as respostas a
      Q1–Q5; ajustar `docs/tarefas/08-public-tracking.md` (mapeamento de `ARCHIVED` conforme Q1, critério do limite de
      tentativas sem IP, nota de que a PUB-04 entra na feature 010 conforme Q4) e `docs/tarefas/09-case-management.md`
      (CASE-01 grava `reply_due_at` com `computeDeadlines(...).reporterReplyDueAt` ao entrar em `AWAITING_REPORTER` e o
      limpa ao sair, no mesmo `UPDATE`; CASE-08 consulta `reply_due_at`)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: banco, fábricas, ambiente, normalização do protocolo, credencial e módulo. Nenhuma user story começa antes.

- [ ] T003 [P] Teste da migration em `test/public-tracking/constraints.e2e-spec.ts` (R5), por SQL direto:
      `AWAITING_REPORTER` sem `reply_due_at` recusado; `reply_due_at` preenchido em `RECEIVED`, `UNDER_INVESTIGATION`,
      `CONCLUDED` recusado; `AWAITING_REPORTER` com `reply_due_at` aceito; preenchimento defensivo de uma linha já em
      `AWAITING_REPORTER` antes do CHECK (rodando `down()` e `up()` com a linha preparada); `down()` volta ao schema
      anterior; drift check (`migration:generate` sem diferença)
- [ ] T004 [P] Fábricas em `test/support/factories.ts`: `createBareReport` e `createEncryptedReport` preenchem
      `reply_due_at` automaticamente quando `status = 'AWAITING_REPORTER'` (aceitando valor explícito) e helper
      `addStatusHistory(ds, reportId, entries: Array<{ to, at, outcome? }>)` com ator `SYSTEM`/`REPORTER` válido para o
      CHECK `status_history_actor_consistency`. `test/openapi/reports-contract.e2e-spec.ts` (que cria `AWAITING_REPORTER`)
      continua verde antes e depois da migration
- [ ] T005 Migration à mão `src/database/migrations/<ts>-ReporterTracking.ts` (coluna `reply_due_at timestamptz NULL`,
      preenchimento defensivo das linhas em `AWAITING_REPORTER` com o último histórico para o status — ou `received_at` —
      mais `reporter.replyDeadlineDays` dias, CHECK `CHK_reports_reply_due_at_awaiting`, `down()` funcional, sem
      recriar enums) e `replyDueAt` + `@Check` em `src/modules/reports/entities/report.entity.ts` (depois do T003, T004);
      `npm run dev:migrate`
- [ ] T006 [P] Testes antes: em `src/config/env.schema.spec.ts`, `TRACKING_RATE_LIMIT_PROTOCOL_LIMIT` (padrão 10),
      `TRACKING_RATE_LIMIT_PROTOCOL_WINDOW_SECONDS` (900), `TRACKING_RATE_LIMIT_GLOBAL_LIMIT` (300),
      `TRACKING_RATE_LIMIT_GLOBAL_WINDOW_SECONDS` (60), inteiros positivos, erro só com o nome da variável; em
      `src/infra/auth/hmac-keys.spec.ts`, finalidade `throttle-protocol` com chave de 32 bytes diferente das outras
- [ ] T007 Variáveis em `src/config/env.schema.ts`, `.env.example` (comentadas com os padrões),
      `specs/001-transversal-infrastructure/contracts/environment.md` e, se preciso, `src/scripts/export-openapi.ts`;
      finalidade `throttle-protocol` em `HMAC_PURPOSES` de `src/infra/auth/hmac-keys.ts` (depois do T006)
- [ ] T008 [P] Teste antes em `src/modules/reports/protocol.spec.ts`: `canonicalProtocol` — `dv-7k2qm-9xr4t`,
      `DV7K2QM9XR4T`, `DV 7K2QM 9XR4T`, `DV--7K2QM-9XR4T` → `DV-7K2QM-9XR4T`; texto sem `DV` ou com tamanho errado →
      texto compacto em maiúsculas (sem reformatar); não troca `O`/`I`/`L`
- [ ] T009 `canonicalProtocol()` em `src/modules/reports/protocol.ts`, ao lado de `canonicalAccessKey` (depois do T008)
- [ ] T010 [P] Teste antes em `src/modules/public-tracking/reporter-token.service.spec.ts` (R1, R9): emitir e verificar
      devolve `sub`, `jti` e `exp`; `expiresAt` = `exp` × 1000 em ISO UTC; `exp − iat` = 900; relógio de teste: um
      segundo depois de `exp` → recusa; recusa credencial assinada com outro segredo, com `alg: none`, HS512, `aud`,
      `iss` ou `typ` diferentes, sem `jti`/`sub`/`iat`, `sub` que não é UUID, texto qualquer; toda recusa é o mesmo erro
      do serviço, sem a credencial na mensagem
- [ ] T011 `src/modules/public-tracking/reporter-token-policy.ts` (TTL 900 s, `issuer`, `audience`, `typ`) e
      `src/modules/public-tracking/reporter-token.service.ts` (`JwtSigner`/`JwtVerifier` com `REPORTER_TOKEN_SECRET`,
      `algorithms: ['HS256']`, `required`, `now` do `REPORTS_CLOCK`; `issue(reportId) → { token, expiresAt }`,
      `verify(token) → { reportId, jti, exp }`) (depois do T010)
- [ ] T012 Módulo: `src/modules/reports/reports.module.ts` exporta `REPORTS_CLOCK`;
      `src/modules/public-tracking/public-tracking.module.ts` importa `ReportsModule`, `CryptoModule`
      (`AccessKeyHasher`), `AuditModule` e `TypeOrmModule.forFeature([Report, ReportStatusHistory, Category])` e provê o
      `ReporterTokenService`, sem controllers ainda; `test/public-tracking/support.ts` com `createTrackingApp()`
      (`vault: 'api'`, `REPORTS_CLOCK` de teste, `TRACKING_RATE_LIMITS` folgado com prefixo exclusivo por suíte),
      `submitReport()` pela rota real e `openAccess(protocol, accessKey)`

**Checkpoint**: banco, ambiente, normalização e credencial prontos; as suítes existentes verdes.

---

## Phase 3: User Story 1 - Abrir o acesso com protocolo e chave (Priority: P1) 🎯 MVP

**Goal**: `POST /api/public/v1/tracking/sessions` em tempo constante, com 401 único e credencial de 15 minutos (PUB-01).

**Independent Test**: quickstart, cenários 1 a 3.

### Tests for User Story 1 ⚠️

- [ ] T013 [P] [US1] E2e em `test/public-tracking/access.e2e-spec.ts`: sucesso com protocolo e chave como recebidos →
      200 com exatamente `token` e `expiresAt` (agora + 15 min pelo relógio de teste), `no-store`, sem `Set-Cookie`;
      chave em minúsculas, sem hífens, com espaços e protocolo sem hífens → 200; protocolo inexistente, malformado
      (`XQZ`, `DV-123`), chave errada e denúncia expurgada (`shredded_at` preparado) → 401 com status, corpo (sem
      `requestId`) e cabeçalhos idênticos; cada recusa grava um `REPORTER_ACCESS_DENIED` sem `resource_id` nem metadata,
      cada sucesso um `REPORTER_ACCESS_GRANTED` com o id; `ip`/`user_agent` nulos com `X-Forwarded-For`, `User-Agent` e
      `Cookie`; mesma quantidade e forma de consultas SQL nos quatro casos de recusa (contador de queries do
      `DataSource`); corpo não objeto, campo a mais, campo ausente, tipo errado, vazio, acima do tamanho → 400 sem eco e
      sem trilha; falha forçada da trilha → 500 sem credencial; dois pedidos simultâneos certos → duas credenciais
- [ ] T014 [P] [US1] Teste de tempo em `test/public-tracking/access-denied.timing-spec.ts` (roda em `npm run
  test:timing`): 40 amostras alternadas de protocolo inexistente, chave errada e denúncia expurgada; diferença das
      medianas < 10% da menor (piso de 1 ms), no molde de `test/access-control/report-not-found.timing-spec.ts`
- [ ] T015 [P] [US1] Contrato em `test/openapi/tracking-contract.e2e-spec.ts` (`describe` próprio da abertura): resposta
      real × schema de `openapi/public.json`; `toAccessGrant` de
      `../canal-denuncias-web/projects/portal/src/app/features/tracking/tracking.types.ts` aceita a resposta sem mudança
      (`it.skipIf` sem o repositório do front, como em `test/openapi/reports-contract.e2e-spec.ts`)

### Implementation for User Story 1

- [ ] T016 [US1] `src/modules/public-tracking/tracking.schemas.ts`: entrada `strictObject({ protocol: text({ max: 40 }),
  accessKey: text({ max: 80 }) })` com `src/common/validation/schemas.ts` e resposta `{ token, expiresAt }` (zod →
      OpenAPI)
- [ ] T017 [US1] `src/modules/public-tracking/tracking-access.service.ts` (R2): hash fictício em `onModuleInit` pelo
      `AccessKeyHasher.hash` de uma chave aleatória descartada; `open(input)`: `canonicalProtocol` → uma consulta
      (`id`, `access_key_hash` por `addSelect`, `shredded_at`) → `verify(canonicalAccessKey(chave), hash real ou
  fictício)` sempre → transação com `AuditService.record()` (`GRANTED` com `REPORT`/id ou `DENIED` sem recurso) →
      `ReporterTokenService.issue` só se concedido; recusa com `DomainError` 401 de mensagem fixa; nada do recebido em
      log ou erro
- [ ] T018 [US1] `src/modules/public-tracking/tracking-sessions.controller.ts` com `@PublicApi('tracking')`,
      `@Post('sessions')`, `@HttpCode(200)`, `@Body({ schema })`, `@ApiOkResponse` e `@ApiErrors({ 400, 401, 500 })`;
      registrar no módulo (depois do T016, T017)
- [ ] T019 [US1] `npm run openapi:export` e conferir `openapi/public.json` (T013–T015 verdes)

**Checkpoint**: o denunciante abre o acesso; recusas indistinguíveis em resposta e tempo.

---

## Phase 4: User Story 2 - Credencial presa à própria denúncia (Priority: P1)

**Goal**: `ReporterTokenGuard` para as rotas do denunciante (PUB-02).

**Independent Test**: quickstart, cenário 4 (contra uma rota de fixture de teste, sem depender da US3).

### Tests for User Story 2 ⚠️

- [ ] T020 [P] [US2] Fixture só de teste `test/support/fixtures/reporter-fixture.module.ts` (`@PublicApi('me')`,
      `@Get('fixture')` com `ReporterRoute()` que devolve o id da denúncia do contexto) e e2e em
      `test/public-tracking/reporter-guard.e2e-spec.ts`: credencial da denúncia A só devolve A; sem cabeçalho, esquema
      `Basic`, credencial adulterada, de outro segredo, `alg: none`, `aud`/`iss`/`typ` diferentes, expirada (relógio de
      teste), de denúncia inexistente, de denúncia expurgada depois da emissão, `jti` marcado como revogado direto no
      Redis → 401 com corpo e cabeçalhos idênticos; cookie de sessão real da equipe (`test/users/support.ts`) sem
      Bearer → 401; credencial do denunciante em `GET /api/admin/v1/reports` e `GET /api/admin/v1/me` → 401; Redis
      indisponível (cliente substituído que falha) → 503; credencial ausente dos logs (`LogCapture`)

### Implementation for User Story 2

- [ ] T021 [US2] `src/modules/public-tracking/reporter-revocations.ts`: `isRevoked(jti)` com `EXISTS
  tracking:revoked:<jti>` no `RedisConnection`; falha do Redis vira 503 genérico (`DomainError`), nunca acesso
- [ ] T022 [US2] `src/modules/public-tracking/reporter-token.guard.ts`: lê só `Authorization: Bearer`, verifica pelo
      `ReporterTokenService`, confere a denúncia (existe e `shredded_at` nulo) e a revogação, põe `{ reportId, jti, exp }`
      na requisição; decorators `ReporterRoute()` (`UseGuards` + documentação `bearer` no OpenAPI) e `@Reporter()`;
      qualquer recusa → `DomainError` 401 de mensagem fixa (depois do T021)

**Checkpoint**: rotas do denunciante protegidas; credencial e sessão da equipe isoladas.

---

## Phase 5: User Story 3 - Consultar o andamento (Priority: P1)

**Goal**: `GET /api/public/v1/me/report` com status público, desfecho, prazo, linha do tempo e `canReply` (PUB-03).

**Independent Test**: quickstart, cenário 5.

### Tests for User Story 3 ⚠️

- [ ] T023 [P] [US3] Unitário em `src/modules/public-tracking/public-status.spec.ts` (R4): cada um dos 7 status
      internos → público (com `ARCHIVED` com e sem desfecho); `publicOutcome` só em `CONCLUDED`; `reporterCanReply` por
      status público; `buildTimeline` — ordem, `RECEIVED → IN_TRIAGE → UNDER_INVESTIGATION` vira duas entradas,
      `AWAITING_REPORTER → UNDER_INVESTIGATION` volta a `IN_REVIEW`, `CONCLUDED → ARCHIVED` e `INVALID → ARCHIVED` não
      acrescentam entrada, datas pelo fuso de São Paulo perto da meia-noite
- [ ] T024 [P] [US3] E2e em `test/public-tracking/report.e2e-spec.ts`: denúncias preparadas em cada status (histórico
      por `addStatusHistory`, `reply_due_at` em `AWAITING_REPORTER`, inclusive vencido) → `status`, `outcome`,
      `replyDeadline`, `canReply`, `category`, `receivedOn` e `timeline` esperados; chaves exatas; o corpo serializado
      não contém `IN_TRIAGE`, `UNDER_INVESTIGATION`, `INVALID`, `ARCHIVED`, nenhum `T\d{2}:` nem fuso, nem protocolo,
      id, nome do responsável ou texto do relato; `no-store`; duas consultas → dois `REPORTER_REPORT_VIEWED` com id,
      ator `REPORTER`, IP/UA nulos; falha forçada da trilha → 500 sem andamento; categoria desativada continua aparecendo
- [ ] T025 [P] [US3] Contrato em `test/openapi/tracking-contract.e2e-spec.ts` (`describe` próprio do andamento, em
      sequência com o T015 se o arquivo for o mesmo): resposta real × `openapi/public.json`; `toTrackingReport` do
      portal aceita sem mudança para cada status público

### Implementation for User Story 3

- [ ] T026 [US3] `src/modules/public-tracking/public-status.ts`: `toPublicStatus`, `publicOutcome`, `reporterCanReply`
      (exportado para a MSG-01) e `buildTimeline`, com `switch` exaustivo (depois do T023)
- [ ] T027 [US3] Schema da resposta do andamento em `src/modules/public-tracking/tracking.schemas.ts` e
      `src/modules/public-tracking/reporter-tracking.service.ts` (R7): uma consulta da denúncia com categoria, uma do
      histórico ordenado, montagem com `toReporterDate`, `REPORTER_REPORT_VIEWED` pelo `AuditService.record()` antes de
      devolver; nenhuma coluna cifrada lida (depois do T026)
- [ ] T028 [US3] `src/modules/public-tracking/reporter-me.controller.ts` com `@PublicApi('me')`, `@Get('report')`,
      `ReporterRoute()`, `@ApiOkResponse` e `@ApiErrors({ 401, 500, 503 })`; registrar no módulo; `npm run
  openapi:export` (depois do T022, T027)

**Checkpoint**: o front pode trocar o simulador pela API na abertura e no andamento (mensagens continuam simuladas).

---

## Phase 6: User Story 4 - Limite de tentativas que não identifica a pessoa (Priority: P1)

**Goal**: `TrackingThrottleGuard` por protocolo e global, sem IP (R3).

**Independent Test**: quickstart, cenário 6.

### Tests for User Story 4 ⚠️

- [ ] T029 [P] [US4] Unitários em `src/modules/public-tracking/tracking-rate-limits.spec.ts` (conversão do ambiente,
      prefixo `tracking`) e `src/modules/public-tracking/tracking-throttle.guard.spec.ts` (chave do protocolo = HMAC da
      forma normalizada, igual para `dv7k2qm9xr4t` e `DV-7K2QM-9XR4T`; nenhuma chave contém o protocolo; corpo sem
      protocolo usa a chave fixa; o guard nunca lê `req.ip` nem cabeçalhos)
- [ ] T030 [P] [US4] E2e em `test/public-tracking/rate-limit.e2e-spec.ts` com `TRACKING_RATE_LIMITS` de teste (3 por
      protocolo, 8 global, prefixo exclusivo): 4ª tentativa do mesmo protocolo → 429 `TOO_MANY_ATTEMPTS` com
      `Retry-After`, mesmo com a chave certa, sem `REPORTER_ACCESS_*` novo; outro protocolo segue; protocolo inexistente
      bloqueia na mesma tentativa que um existente; 9ª tentativa global → 429 para qualquer protocolo; variar
      `X-Forwarded-For` não muda nada; `SCAN` das chaves do prefixo não encontra protocolo em claro nem IP; fim da
      janela (TTL curto) → acesso concedido de novo; Redis indisponível → 503

### Implementation for User Story 4

- [ ] T031 [US4] `src/modules/public-tracking/tracking-rate-limits.ts` (`TRACKING_RATE_LIMITS` a partir do ambiente,
      provider no módulo) (depois do T029)
- [ ] T032 [US4] `src/modules/public-tracking/tracking-throttle.guard.ts` sobre o `RedisThrottlerStorage` (contadores
      `protocol:<hmac>` e `global`, `Retry-After` com o maior tempo restante, `DomainError` 429 `TOO_MANY_ATTEMPTS`,
      503 sem Redis) e `@UseGuards(TrackingThrottleGuard)` no `POST sessions`; `@ApiErrors` com 429 e 503; `npm run
  openapi:export` (depois do T031)

**Checkpoint**: força bruta e sobrecarga freadas sem rastro de pessoa.

---

## Phase 7: User Story 5 - Encerrar o acesso (Priority: P3)

**Goal**: `DELETE /api/public/v1/tracking/sessions/current` com revogação por `jti` (PUB-04).

**Independent Test**: quickstart, cenário 7.

### Tests for User Story 5 ⚠️

- [ ] T033 [P] [US5] E2e em `test/public-tracking/sign-out.e2e-spec.ts`: encerrar → 204 sem corpo; a mesma credencial
      em `GET /me/report` → 401; outra credencial da mesma denúncia → 200; TTL de `tracking:revoked:<jti>` ≤ restante da
      validade e chave sem nada além do `jti`; sem credencial ou com credencial inválida → 401; encerrar duas vezes → 401
      na segunda; Redis indisponível → 503; nada na trilha

### Implementation for User Story 5

- [ ] T034 [US5] `revoke(jti, exp)` em `src/modules/public-tracking/reporter-revocations.ts` (`SET … PX <restante> NX`,
      pelo `REPORTS_CLOCK`) e `@Delete('sessions/current')` com `ReporterRoute()` e `@HttpCode(204)` em
      `src/modules/public-tracking/tracking-sessions.controller.ts`; `npm run openapi:export` (depois do T033)

**Checkpoint**: encerramento no servidor disponível para o front adotar.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T035 [P] E2e de não vazamento em `test/public-tracking/no-leak.e2e-spec.ts`: protocolo, chave, trechos de 3
      caracteres de ambos, credencial e IPs de `X-Forwarded-For` ausentes das linhas de log (`LogCapture`), de
      `audit_logs` (todas as colunas) e dos corpos de 400, 401, 429, 500 e 503
- [ ] T036 [P] Conferir os testes de convenção (`test/conventions/public-routes.e2e-spec.ts`: nenhum parâmetro de
      caminho novo, nenhuma rota nova em `PUBLIC_CACHE_ALLOWED`; `test/conventions/test-only-imports.e2e-spec.ts` com a
      fixture nova); ajustar só se a regra mudar
- [ ] T037 [P] `AGENTS.md` e `README.md`: credencial do denunciante só pelo `ReporterTokenService`/`ReporterRoute()` (D74),
      nada de Bearer no guard global; acesso em tempo constante (D75); a rota de entrada pública usa o
      `TrackingThrottleGuard`, nunca o `AuthThrottleGuard` (D76, exceção registrada); status público só por
      `public-status.ts` e `canReply` por `reporterCanReply` (D77); `reply_due_at` (D78); variáveis
      `TRACKING_RATE_LIMIT_*`
- [ ] T038 [P] `docs/tarefas/08-public-tracking.md`: marcar os critérios de PUB-01 a PUB-04 entregues e acrescentar a
      nota "Feito na feature 010" com o que as próximas tarefas reaproveitam (`ReporterRoute()`, `@Reporter()`,
      `reporterCanReply` para a MSG-01, `reply_due_at` para a CASE-01)
- [ ] T039 Validação final pelo quickstart: `npm run dev:check`, `npm run dev:test`, `npm run dev:test:e2e` (uma suíte
      por vez, sem rodar no host ao mesmo tempo), `npm run dev:test:timing` (sozinho), `npm run build`, cobertura ≥ 80%
      em `src/modules/public-tracking`, `migration:generate` sem diferença, `openapi/` atualizado

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: depois das respostas do usuário a Q1–Q5.
- **Foundational (Phase 2)**: depois do Setup; bloqueia todas as stories.
- **US1 (Phase 3)**: depende da Phase 2.
- **US2 (Phase 4)**: depende da Phase 2 (usa a credencial); testa contra fixture, então pode andar em paralelo com a US1
  depois do T012 (o e2e precisa da US1 só para emitir credenciais reais; até lá, emite pelo `ReporterTokenService`).
- **US3 (Phase 5)**: depende da US2 (guarda) e da migration (T005).
- **US4 (Phase 6)**: depende da US1 (rota de abertura).
- **US5 (Phase 7)**: depende da US2 (guarda e `reporter-revocations.ts`) e do controller da US1.
- **Polish (Phase 8)**: depois de todas as stories.

### Within Each User Story

- Testes escritos e falhando antes da implementação; schema antes do serviço; serviço antes do controller;
  `openapi:export` ao fim de cada story com rota nova.

### Parallel Opportunities

- Phase 1: T001 ∥ T002.
- Phase 2: T003 ∥ T004 ∥ T006 ∥ T008 ∥ T010; depois T005, T007, T009, T011 (arquivos diferentes) e T012.
- US1: T013 ∥ T014 ∥ T015.
- US2 (testes) pode começar junto com a US1.
- US3: T023 ∥ T024 ∥ T025 (T025 em sequência com T015 se no mesmo `describe`).
- US4: T029 ∥ T030.
- Polish: T035 ∥ T036 ∥ T037 ∥ T038.
- **Execução dos e2e**: no stack compartilhado, uma suíte e2e por vez, mesmo que as tarefas sejam paralelas.

## Parallel Example: User Story 1

```text
Tarefa: "T013 E2e da abertura em test/public-tracking/access.e2e-spec.ts"
Tarefa: "T014 Teste de tempo em test/public-tracking/access-denied.timing-spec.ts"
Tarefa: "T015 Contrato em test/openapi/tracking-contract.e2e-spec.ts"
```

## Implementation Strategy

### MVP First

1. Phase 1 e Phase 2.
2. US1 (abrir o acesso), US2 (guarda) e US3 (andamento).
3. **Parar e validar**: cenários 1 a 5 do quickstart; o front troca o simulador pela API na abertura e no andamento.

### Incremental Delivery

1. Setup + Foundational → base pronta.
2. US1 → abertura em tempo constante.
3. US2 + US3 → andamento (MVP do acompanhamento).
4. US4 → limite de tentativas (necessário antes de expor em produção).
5. US5 → encerramento no servidor (marco Produção); Polish.

### Notes

- Commits por story (Conventional Commits, em português) só quando o usuário pedir.
- Nenhuma dependência nova no `package.json` (D74 usa o `@nestjs/authentication` já fixado).
- Mensagens (MSG-01, MSG-02) ficam para a feature de mensagens; a integração do front fica parcial até lá.
