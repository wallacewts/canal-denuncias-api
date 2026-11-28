---
description: 'Tarefas da feature 008: catálogo (CAT-01 a CAT-04)'
---

# Tasks: Catálogo — categorias, configurações e cálculo do SLA

**Input**: Design documents from `specs/008-catalog-settings/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R9), data-model.md, contracts/catalog-api.md, quickstart.md

**Tests**: obrigatórios para toda regra de anonimato, permissão, auditoria e restrição do banco (constituição,
princípio VII): cada teste é escrito antes da implementação e precisa falhar primeiro.

**Organization**: tarefas agrupadas por user story da spec (US1 a US4), na ordem de prioridade: as P1 (US1, US4,
US3) antes da P2 (US2).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivos diferentes, sem dependência de tarefa incompleta)
- **[Story]**: user story da spec (US1 a US4)

---

## Phase 1: Setup

**Purpose**: decisões registradas antes do código (princípio IX).

- [x] T001 Registrar em `docs/adr/README.md`, depois da última linha existente (conferir o arquivo antes; hoje termina
      em D63; a numeração segue a que estiver livre), com status "Decidido": **D64** cache público só por
      `PublicCache(s)`, só em `@PublicApi` + `GET`, hoje só a lista de categorias (60 s), com teste de convenção;
      **D65** parâmetros do sistema em catálogo fechado (unidade, limites e permissão por chave), retenção de 30 a 3.650
      dias também em CHECK, mudança de retenção só para encerramentos futuros, leitura tipada com cache de 30 s;
      **D66** método de política com mais de um código (`policy-abilities` aceita lista; `ACCESS_DENIED` ganha `codes`).
      Mesmas larguras de coluna da tabela, sem mexer em linhas de outros (`git diff -w`)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: restrições do banco, catálogo de parâmetros, trilha, exceção de cache e permissão por chave. Nenhuma user
story começa antes.

- [x] T002 [P] Teste da migration `test/catalog/catalog-constraints.migration.e2e-spec.ts` (R6): código fora do formato
      recusado, `sort_order` negativo recusado, `UPDATE` de `code` recusado pelo gatilho (por SQL direto), valor de
      parâmetro não numérico recusado, texto numa chave `retention.*` recusado como violação de CHECK (não erro de
      conversão), `retention.*` com 29 e 3651 recusados e 30/3650 aceitos, `sla.*` sem o limite de
      retenção; as 3 categorias e os 7 parâmetros da `SeedCatalog` continuam válidos; `down()` volta ao schema
      anterior; drift check sem diferença
- [x] T003 Migration à mão `src/database/migrations/<ts>-CatalogConstraints.ts` com CHECKs, gatilho e `down()`
      (depois do T002)
- [x] T004 [P] Teste antes em `src/modules/catalog/settings-catalog.spec.ts`: exatamente as 7 chaves, com unidade,
      limites e método de edição da research R2; os padrões da `SeedCatalog` cabem nos limites; o schema de cada chave
      recusa não inteiro, fora do limite e texto (inclusive `XQZ`), sem ecoar o valor
- [x] T005 Catálogo `src/modules/catalog/settings-catalog.ts` (tipo `SettingKey`, schema por chave, `SettingsSnapshot`,
      `SlaSettings`) (depois do T004)
- [x] T006 [P] Teste antes em `src/modules/audit/audit-metadata.schemas.spec.ts`: `CATEGORY_CREATED` sem metadata;
      `CATEGORY_UPDATED` `{ fields: (name|description|sortOrder|active)[] (1–4, sem repetição), active: boolean }`;
      `SETTING_UPDATED` `{ key: chave do catálogo, before: int, after: int }`; `ACCESS_DENIED` aceita `codes` (lista de
      códigos do catálogo, 2 a 12); recusa nome ou descrição de categoria, chave fora do catálogo e texto (`XQZ`)
- [x] T007 Schemas em `src/modules/audit/audit-metadata.schemas.ts` (depois do T005, T006)
- [x] T008 [P] Teste antes em `src/modules/access-control/policy-abilities.spec.ts` e
      `src/infra/auth/auth-audit.subscriber.spec.ts`: o mapa aceita lista de códigos por método; `SettingsPolicy.view`
      mapeia para `['settings.sla', 'retention.manage']`; negação de `view` grava `codes` (e não `code`); negação de
      `sla`/`retention` continua com `code`; e em `src/modules/access-control/policies/matrix.spec.ts`:
      `SettingsPolicy.view` para ADMIN e DPO (isolados e combinados), negado aos demais
- [x] T009 `SettingsPolicy.view` em `src/modules/access-control/policies/settings.policy.ts`, lista de códigos em
      `src/modules/access-control/policy-abilities.ts` e `codes` no `src/infra/auth/auth-audit.subscriber.ts` (depois do
      T007, T008)
- [x] T010 [P] Teste antes em `src/common/http/no-store.interceptor.spec.ts` (novo) e
      `src/common/http/route-decorators.spec.ts`: com `PublicCache(60)` numa rota `@PublicApi` + `GET`, o cabeçalho
      `Cache-Control` vale `public, max-age=60` e não há `Pragma`; em `POST` público ou em rota `@AdminApi` com o mesmo
      decorador, continua `no-store`; `Set-Cookie` continua descartado na área pública
- [x] T011 `PublicCache(seconds)` em `src/common/http/route-decorators.ts` e o respeito a ele no
      `src/common/http/no-store.interceptor.ts` (depois do T010)
- [x] T012 [P] Schemas de resposta `src/modules/catalog/catalog.responses.ts` (categoria pública, categoria
      administrativa, parâmetro) e de entrada `src/modules/catalog/catalog.schemas.ts` (criação e edição de categoria com
      `strictObject`, `text({ max })`, código no formato; parâmetro `{ value: int }`; `:key` só no formato), com teste em
      `src/modules/catalog/catalog.schemas.spec.ts` (campo extra e `code` no PATCH dão erro, edição vazia recusada,
      mensagens sem valor recebido)

**Checkpoint**: banco, catálogo, trilha, cache público e permissão por chave prontos.

---

## Phase 3: User Story 1 - Categorias no formulário público (Priority: P1) 🎯 MVP

**Goal**: `GET /api/public/v1/categories` com as ativas, na ordem, no formato do portal e com cache de 60 s.

**Independent Test**: chamar a rota sem cookie; conferir conteúdo, ordem, formato, cabeçalho e ausência de IP; desativar
uma categoria e conferir que some.

### Tests for User Story 1 ⚠️ (escrever antes, devem falhar)

- [x] T013 [P] [US1] E2e `test/catalog/public-categories.e2e-spec.ts`: as 3 iniciais na ordem de `sort_order`, só
      `code`/`name`/`description`; categoria sem descrição com `description: null`; desativada some; empate de ordem
      desempatado pelo código; sem nenhuma ativa → `[]`; `Cache-Control: public, max-age=60`, sem `Set-Cookie`; com
      `X-Forwarded-For` e user-agent, nenhum log nem registro de trilha com IP ou user-agent (SC-002); a resposta passa
      pelo `toCategories` do portal (lido só para leitura de `canal-denuncias-web`, pulado sem o repositório) (SC-001)
- [x] T014 [P] [US1] Convenção em `test/conventions/public-routes.e2e-spec.ts`: lista explícita de rotas com cache
      público (só `GET /api/public/v1/categories`); toda outra rota pública e toda administrativa respondem `no-store`

### Implementation for User Story 1

- [x] T015 [US1] `CategoriesService.listPublic()` em `src/modules/catalog/categories.service.ts` (uma consulta, só
      ativas, `ORDER BY sort_order, code`) e `CategoriesPublicController` em
      `src/modules/catalog/categories-public.controller.ts` (`@PublicApi('categories')`, `GET`, `@PublicCache(60)`,
      `@ApiOkResponse` com a lista); registro no `src/modules/catalog/catalog.module.ts` (depois do T011–T014)
- [x] T016 [US1] `npm run openapi:export` e conferir `openapi/public.json` com o schema da lista (depois do T015)

**Checkpoint**: o portal consome a rota real sem mudança.

---

## Phase 4: User Story 4 - Cálculo do prazo de SLA (Priority: P1)

**Goal**: `computeDeadlines` puro, por status.

**Independent Test**: unitários em tabela.

### Tests for User Story 4 ⚠️

- [x] T017 [P] [US4] Teste em tabela `src/modules/catalog/sla.spec.ts` (R8): `RECEIVED` e `IN_TRIAGE` → `since` mais
      `triageHours`; `UNDER_INVESTIGATION` → mais `investigationDays × 24 h`; `AWAITING_REPORTER` → `dueAt` nulo e
      `reporterReplyDueAt` mais `replyDeadlineDays`; retomada (saída de `AWAITING_REPORTER` em `r`) recalcula a partir de
      `r`; `CONCLUDED`, `INVALID`, `ARCHIVED` → ambos nulos; borda de fim de mês e de horário de verão (intervalos fixos
      em UTC); a entrada não é alterada

### Implementation for User Story 4

- [x] T018 [US4] `computeDeadlines` em `src/modules/catalog/sla.ts`, exportado pelo módulo (depois do T005, T017)

**Checkpoint**: reports e case-management têm o cálculo pronto.

---

## Phase 5: User Story 3 - Parâmetros do sistema por perfil (Priority: P1)

**Goal**: leitura e alteração dos parâmetros com permissão por chave, trilha com antes e depois e leitura tipada com
cache.

**Independent Test**: com sessão de ADMIN e de DPO, ler e alterar; recusas de chave desconhecida, fora do limite e de
outro perfil; trilha; leitura interna atualizada.

### Tests for User Story 3 ⚠️

- [x] T019 [P] [US3] Unitário `src/modules/catalog/settings.service.spec.ts` (R3, R5): cache carregado numa consulta;
      `get` sem consulta enquanto vale (30 s, relógio controlado) e nova consulta depois; alteração local invalida na
      hora; chave ausente ou valor inválido no banco → erro com código `SETTING_INVALID`, nunca padrão inventado; mesmo
      valor → nenhuma escrita nem trilha
- [x] T020 [P] [US3] E2e `test/catalog/settings.e2e-spec.ts` (sessão real, `vault: 'api'`): ADMIN e DPO leem as 7
      chaves com `value`, `unit`, `min`, `max`, `editable` e `updatedAt` (ADMIN edita `sla.*`, `reporter.*`,
      `identityReveal.*`; DPO edita `retention.*`); ADMIN altera `sla.triageHours` → 200, `updated_by_id` e
      `SETTING_UPDATED { key, before, after }` na mesma transação, e `SettingsService.get` devolve o novo valor; ADMIN em
      `retention.substantiatedDays` → 403 com `ACCESS_DENIED` (`SettingsPolicy`, `retention`, `code: retention.manage`);
      DPO em `sla.triageHours` → 403; Gestora, Analista e Auditor → 403 na lista (`codes` com as duas habilidades);
      chave inexistente → 404 sem criar nada; fora do limite, decimal ou texto (`XQZ`) → 400 sem eco; DPO altera
      retenção para 30 e 3650 (aceitos) e 29 (400); mesmo valor → 200 sem trilha; duas alterações simultâneas → cada
      registro com o `before` que de fato substituiu

### Implementation for User Story 3

- [x] T021 [US3] `SettingsService` em `src/modules/catalog/settings.service.ts`: snapshot validado, cache de 30 s com
      relógio injetável, carga na inicialização, `update()` com `UPDATE … WHERE key AND value <> $2 RETURNING old.value`
      e `SETTING_UPDATED` na mesma transação, invalidação depois do commit (depois do T019, T020)
- [x] T022 [US3] `SettingsController` em `src/modules/catalog/settings.controller.ts` (`@AdminApi('settings')`,
      `@Can(SettingsPolicy, 'view')`; `PUT :key`: 404 fora do catálogo, depois `authorize(SettingsPolicy, sla|retention)`,
      depois validação do valor; `@ApiOkResponse`/`@ApiErrors`); `CatalogModule` exporta o `SettingsService` (depois do
      T021)

**Checkpoint**: P1 completa (US1, US4, US3).

---

## Phase 6: User Story 2 - Gestão das categorias pelo Administrador (Priority: P2)

**Goal**: listar todas, criar, editar e ativar/desativar, com código imutável e trilha.

**Independent Test**: com sessão de ADMIN, criar, editar, desativar e reativar; conferir trilha e lista pública; outros
perfis negados.

### Tests for User Story 2 ⚠️

- [x] T023 [P] [US2] E2e `test/catalog/categories-admin.e2e-spec.ts` (sessão real): ADMIN lista todas (ativas e
      inativas, na ordem); cria (201, ativa, `CATEGORY_CREATED` com `resource_id`); código repetido → 409
      `CATEGORY_CODE_TAKEN` (também em duas criações simultâneas); código fora do formato, nome com mais de 80 ou campo
      extra → 400 sem eco; edita nome, descrição (inclusive `null`), ordem e ativo → 200 e `CATEGORY_UPDATED` só com os
      nomes dos campos e o novo `active`; `code` no PATCH → 400; edição sem mudança real → 200 sem trilha; id inexistente
      → 404; desativar uma categoria usada por denúncia → some da lista pública e a denúncia continua ligada; não existe
      rota de exclusão; Gestora, Analista, DPO e Auditor → 403 com `ACCESS_DENIED` (`CatalogPolicy`,
      `categories.manage`) (SC-003); nenhum nome ou descrição na metadata da trilha (SC-004)

### Implementation for User Story 2

- [x] T024 [US2] `CategoriesService.listAll/create/update` em `src/modules/catalog/categories.service.ts` (`update()`
      com `WHERE id` e `affected`; unicidade → `DomainConflictError('CATEGORY_CODE_TAKEN')`; trilha na mesma transação) e
      `CategoriesAdminController` em `src/modules/catalog/categories-admin.controller.ts` (`@AdminApi('categories')`,
      `@Can(CatalogPolicy, 'manageCategories')`, `@ApiOkResponse`/`@ApiCreatedResponse`/`@ApiErrors`) (depois do T023)

**Checkpoint**: todas as histórias funcionando.

---

## Phase 7: Polish & Cross-Cutting Concerns

- [x] T025 [P] Contrato `test/openapi/catalog-contract.e2e-spec.ts`: as respostas reais das rotas de categorias e
      parâmetros (sucesso e erro) batem com o schema publicado em `openapi/public.json` e `openapi/admin.json`
      (`test/openapi/json-schema-check.ts`); erros com status e códigos documentados
- [x] T026 `npm run openapi:export` e commit de `openapi/`
- [x] T027 [P] Regras no `AGENTS.md` (ler antes): cache público só com `PublicCache` (lista do teste de convenção);
      parâmetro novo só no catálogo de parâmetros (com CHECK quando decidir expurgo); leitura de parâmetros só pelo
      `SettingsService`; prazos só pelo `computeDeadlines`
- [x] T028 [P] Backlog: marcar os critérios atendidos do CAT-01 a CAT-04 em `docs/tarefas/06-catalog.md` (ler antes),
      com a nota de como reports e case-management usam `SettingsService.snapshot()` e `computeDeadlines` (gravam o
      `due_at` calculado e não o recalculam quando o parâmetro muda, FR-015); e no RET-01 de
      `docs/tarefas/14-retention.md` (ler antes) a nota de que `retention_until` é calculado com os parâmetros do momento
      do encerramento e nunca recalculado (FR-016, D65; M2 do analyze)
- [x] T029 Cobertura mínima de 80% em `src/modules/catalog` no `vitest.config.coverage.ts`
- [x] T030 Rodar os cenários do `quickstart.md` e a suíte completa, cada um separado: lint, typecheck, format,
      unitários, e2e, `npm run test:timing`, build, openapi em dia, cobertura; gitleaks

---

## Dependencies & Execution Order

- **Setup (T001)**: antes de qualquer código.
- **Foundational (T002–T012)**: depois do Setup; bloqueia as histórias. Pares teste → implementação: T002→T003,
  T004→T005, T006→T007, T008→T009, T010→T011; T012 independente.
- **US1 (T013–T016)**: depois da Foundational.
- **US4 (T017–T018)**: depois do T005; independente das outras histórias.
- **US3 (T019–T022)**: depois da Foundational; independente da US1 e da US4.
- **US2 (T023–T024)**: depois da Foundational; usa a lista pública da US1 no teste de desativação.
- **Polish (T025–T030)**: depois das histórias.

## Parallel Opportunities

- Foundational: T002, T004, T006, T008, T010 e T012 juntos; depois T003, T005, T011; T007 depois do T005; T009 por
  último.
- US1: T013 e T014 juntos. US4 e US3 podem andar em paralelo à US1 (T017, T019 e T020 juntos).
- Polish: T025, T027 e T028.

### Parallel Example: User Story 3

```text
Task: "T019 unitário do SettingsService (cache, invalidação, valor inválido)"
Task: "T020 e2e dos parâmetros por perfil"
```

## Implementation Strategy

### MVP First

1. Setup + Foundational.
2. US1 (lista pública) → o portal passa a usar a API real.
3. Parar e validar com o front.

### Incremental Delivery

1. US1 → MVP do formulário público.
2. US4 + US3 → prazos e parâmetros (fecha a P1; destrava reports e case-management).
3. US2 → gestão das categorias (marco Produção).
4. Polish (contrato, regras, backlog, cobertura).

## Notes

- Commits locais por fase/história na implementação, Conventional Commits, sem `--no-verify`, sem push.
- Nunca `down -v` no Postgres local. Nunca abrir arquivo para escrita antes de ler.
- Nada de `test/` importado por `src/`.

## Pendências do analyze

Achados opcionais da análise de 2026-11-28, a resolver durante a implementação ou depois:

- **L1** (contracts/catalog-api.md × spec FR-010): o contrato inclui `updatedAt` em cada parâmetro; citar na FR-010.
- **L2** (spec FR-015): a regra do SLA novo só nos próximos cálculos vale por construção nesta feature (nota no T028).
- **L3** (T013): a conferência com o `toCategories` do portal é pulada no CI; o formato continua conferido contra o
  schema publicado (T025).
- **L4** (R3, T021): a validação dos parâmetros na inicialização derruba a API com um parâmetro inválido no banco;
  falha com mensagem e código, sem expor o valor, e citada no README.

Resolvidas no Polish (2026-11-28): L1 (FR-010 cita `updatedAt`), L2 (nota no CAT e no AGENTS.md), L3 (T025 confere a
lista pública contra o `openapi/public.json`) e L4 (seção "Parâmetros do sistema" no README).
