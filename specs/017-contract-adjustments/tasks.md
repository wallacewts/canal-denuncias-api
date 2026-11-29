# Tasks: Ajustes de contrato (TRV-13) e medição de memória dos anexos

**Input**: `specs/017-contract-adjustments/` (spec, plan, research, contracts)

**Tests**: obrigatórios nas regras de permissão e de contrato (constituição VII): escritos antes e vistos falhando.

**Formato**: `[ID] [P?] [Story] Descrição`. `[P]` = arquivos diferentes, sem dependência.

## Phase 1: Setup

- [x] T001 Conferir o último número do ADR e registrar D119 a D121 em `docs/adr/README.md` (relido antes de editar)

## Phase 2: Foundational

- [x] T002 Helpers `ApiTooManyRequests(description)` (429 + `Retry-After` inteiro, mínimo 1) e
      `ApiKeysUnavailable(description)` (503 genérico) em `src/common/http/api-errors.decorator.ts`

## Phase 3: US1 - `Retry-After` no contrato (P1)

- [x] T003 [P] [US1] Teste: 429 de `sign-in` e `mfa/challenge` declaram `Retry-After` inteiro em
      `test/openapi/auth-contract.e2e-spec.ts`; 429 de `POST /me/messages` em `test/openapi/messages-contract.e2e-spec.ts`
- [x] T004 [US1] `ApiTooManyRequests` em `src/modules/auth/auth.controller.ts` (sai o 429 do `ApiErrors`) e em
      `src/modules/messages/reporter-message-route.ts`

## Phase 4: US2 - Parâmetros e categorias (P1)

- [x] T005 [P] [US2] Teste: 400 `SETTING_VALUE_OUT_OF_RANGE` com `details { min, max }` sem eco; decimal/texto/extra 400
      de validação; decimal em chave inexistente 400 em `test/catalog/settings.e2e-spec.ts`
- [x] T006 [P] [US2] Teste de contrato: `value` `integer`, `code` com `minLength` 2 e 400 do código de 1 caractere em
      `test/openapi/catalog-contract.e2e-spec.ts`; unitário dos schemas em `src/modules/catalog/catalog.schemas.spec.ts`
- [x] T007 [US2] `z.int()` no `updateSettingSchema` e `text({ min: 2, max: 40 })` no código em
      `src/modules/catalog/catalog.schemas.ts`; `DomainError` 400 no `src/modules/catalog/settings.controller.ts`

## Phase 5: US3 - 503 do cofre (P2)

- [x] T008 [P] [US3] Teste de contrato com `decryptDataKey` falhando: notas e bloqueios (Gestora e autodeclarado) em
      `test/openapi/case-contract.e2e-spec.ts`; mensagens da equipe e do denunciante em
      `test/openapi/messages-contract.e2e-spec.ts`
- [x] T009 [US3] `ApiKeysUnavailable` em `case-notes.controller.ts`, `case-admin.controller.ts` (transição pelo helper,
      bloqueios), `staff-messages.controller.ts`; 503 único (credenciais ou cofre) em `reporter-messages.controller.ts`

## Phase 6: US4 - Alvo do bloqueio (P1)

- [x] T010 [US4] Teste e2e em `test/case-management/access-blocks.e2e-spec.ts`: inexistente, desativada, `BLOCKED`, só
      Administrador, só Auditor → 409 `BLOCK_TARGET_INVALID` sem linha nem trilha; Administrador + Analista → 201;
      desbloqueio de pessoa desativada depois do bloqueio continua 200
- [x] T011 [US4] Consulta do alvo com `status = 'ACTIVE'` e perfil de `reports.read` em
      `src/modules/case-management/access-blocks.service.ts`; descrição do 409 no controller

## Phase 7: US5 - Teste de memória (P1)

- [x] T012 [P] [US5] `keepPayload` em `test/support/fake-clamd.ts` (janela móvel para a EICAR; padrão `true`) e teste do
      modo em `test/infra/clamav.client.spec.ts`
- [x] T013 [US5] `test/attachments/upload-memory.e2e-spec.ts`: app com o antivírus falso sem cópias e gc real antes da
      base; teto 520 MB inalterado; rodar isolado 5 vezes e registrar os números em `research.md`

## Phase 8: Polish

- [x] T014 `npm run openapi:export` e commit só das mudanças desta feature em `openapi/`
- [x] T015 [P] Contrato da gestão do caso (`specs/011-case-management/contracts/gestao-caso-api.md`), `AGENTS.md`
      (regra do bloqueio) e backlog `docs/tarefas/00-transversal.md` (TRV-13 marcado; pendências)
- [x] T016 Checagens separadas: lint, typecheck, test, test:e2e (com a trava), build, openapi:export

## Dependências

T001 → T002 → (US1, US2, US3, US4 em qualquer ordem) ; US5 independente; T014 depois de T004, T007, T009, T011; T016 por
último.

## Analyze (2026-11-28)

Sem achado crítico ou alto. Todos os FR têm tarefa (FR-001 T003/T004; FR-002 a FR-004 T005 a T007; FR-005 T008/T009;
FR-006 e FR-007 T010/T011; FR-008 T001/T015; FR-009 e FR-010 T001/T012/T013; FR-011 T014). Médio, tratado na
implementação: o `KEYS_UNAVAILABLE` da gestão do caso é usado pela feature 016 em paralelo, então ficou exportado e a
transição continua com ele (o helper novo cobre as rotas desta feature). Baixo: os números D119 a D121 foram conferidos
no ADR antes de escrever (a 016 parou na D118).
