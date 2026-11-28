---
description: 'Tarefas da feature 011: gestão do caso (CASE-01 a CASE-07 e RET-01)'
---

# Tasks: Gestão do caso pela equipe

**Input**: Design documents from `specs/011-case-management/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R10), data-model.md, contracts/gestao-caso-api.md, quickstart.md

**Tests**: obrigatórios para toda regra de acesso, concorrência, cifragem, auditoria e restrição do banco (princípio
VII; FR-026): cada teste é escrito antes da implementação e falha primeiro. Testes de "não vazou" usam também textos
curtos (`XQZ`).

**Organization**: por user story. Ordem: US1 (transições) → US2 (atribuição) → US3 (conflito) → US4 (prioridade) → US5
(notas) → US6 (linha do tempo).

**Restrições de todas as tarefas**: commit por fase ou história; nunca `--no-verify` nem push; ler antes de escrever;
stack de dev compartilhado (não parar nem recriar containers, nunca `down -v`, uma suíte e2e por vez); e2e com
`createTestApp({ vault: 'api' })` e sessões reais; rota por id com `resolve` antes de tudo e `authorize` depois;
Vault antes da transação; trilha na transação; justificativa, nota e motivo nunca em log, trilha, erro ou coluna em
claro; nenhuma habilidade, perfil ou método de política novo.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [x] T001 Registrar em `docs/adr/README.md`, depois da D79 (conferir antes), com status "Decidido", D80 a D86 conforme a
      tabela de `plan.md` e as respostas do usuário (em especial a D82); mesmas larguras de coluna
- [x] T002 [P] `docs/tarefas/10-messages.md` (MSG-03 passa a exigir a mensagem da equipe para `AWAITING_REPORTER`:
      pré-condição, 400 `REPORTER_MESSAGE_REQUIRED` e `unmet: 'REPORTER_MESSAGE'`; MSG-01 usa `CaseTransitions.apply`);
      `specs/007-access-control-policies/contracts/access-control.md` (comentário: notas lidas com `readAny`; terceiro
      intérprete do escopo); `docs/tarefas/README.md` (tabela "Decisões tomadas" com as respostas do usuário; pontos 4 e 5 do front
      atendidos), `docs/tarefas/09-case-management.md` (corpo com `from`, códigos de erro, elegíveis, lista de bloqueios,
      `ReportCaseState`; CASE-08 fora; nota "feature 011") e `docs/tarefas/14-retention.md` (RET-01 feita na 011)

---

## Phase 2: Foundational

- [x] T003 [P] Teste antes da migration `test/case-management/constraints.e2e-spec.ts`: segunda atribuição aberta
      recusada; segundo bloqueio ativo da mesma pessoa recusado e rebloqueio depois de encerrar aceito; CHECKs de
      encerramento (`released_at`/`released_by_id`) em atribuições e bloqueios; `closed_at` em aberta e ausente em
      encerrada recusados; encerrada sem `retention_until` recusada; `due_at` em `AWAITING_REPORTER` ou encerrada
      recusado; preenchimento defensivo (linhas preparadas entre `down()` e `up()`); `down()` restaura a PK composta
- [x] T004 [P] Teste antes em `test/access-control/report-scope.e2e-spec.ts` e no unitário de
      `src/modules/access-control/report-scope.spec.ts`: bloqueio encerrado não nega; concordância exaustiva entre
      `allowsReport`, `scopeReportsFor` e o novo `scopePredicateSql` (UPDATE condicionado) com bloqueios ativos e
      encerrados; `test/access-control/report-access.e2e-spec.ts` (resolve ignora bloqueio encerrado)
- [x] T005 [P] Teste antes em `src/modules/crypto/encryption-context.spec.ts` (`report_access_blocks.reason_enc` com um
      id) e em `src/modules/audit/audit-metadata.schemas.spec.ts` (metadata de `REPORT_ACCESS_BLOCKED`,
      `REPORT_ACCESS_UNBLOCKED`, `INTERNAL_NOTE_CREATED`, `INTERNAL_NOTES_VIEWED`, nova `REPORT_ACCESS_BLOCKS_VIEWED`;
      texto recusado)
- [x] T006 Migration à mão `src/database/migrations/1796400000000-CaseManagement.ts` (R9) e entidades
      `src/modules/case-management/entities/report-assignment.entity.ts` e `report-access-block.entity.ts` (id,
      `releasedAt`, `releasedById`, índices parciais, `@Check`s) e `src/modules/reports/entities/report.entity.ts` (3
      `@Check`); `npm run dev:migrate`; `migration:generate` sem diferença (depois de T003)
- [x] T007 `src/modules/access-control/report-scope.ts` (`scopePredicateSql`; `scopeReportsFor` passa a usá-lo; só
      bloqueio ativo) e `FACTS_SQL` em `src/modules/access-control/report-access.service.ts` (depois de T004, T006)
- [x] T008 `src/modules/crypto/encryption-context.ts`, `src/modules/audit/audit-action.enum.ts` e
      `src/modules/audit/audit-metadata.schemas.ts` (depois de T005)
- [x] T009 [P] Fábricas em `test/support/factories.ts`: `blockReport` com id, motivo opcional e `releasedAt`;
      `assignReport(ds, reportId, userId, by)` (atribuição aberta + `assigned_to_id`); `createBareReport` coerente com os CHECKs novos (`closed_at`, `retention_until`, `due_at` por status);
      `test/support/factories.e2e-spec.ts` atualizado; `test/case-management/support.ts` (`createCaseApp()` com
      `REPORTS_CLOCK` substituível, sessões de Gestora, Analistas, DPO e Administrador, `caseState()` helper)
- [x] T010 [P] Teste antes `src/modules/retention/retention-policy.spec.ts` (por desfecho e invalidação, a partir do
      encerramento, dias corridos UTC, limites 30 e 3.650)
- [x] T011 `src/modules/retention/retention-policy.ts` (RET-01) e export no `retention.module.ts` (depois de T010)

---

## Phase 3: User Story 1 - Transições de status (P1) 🎯 MVP

- [x] T012 [P] [US1] Unitário `src/modules/case-management/report-state-machine.spec.ts`: os 49 pares (aceitos e
      recusados), habilidade, requisitos e pré-condições de cada regra; `transitionsFrom`
- [x] T013 [P] [US1] Unitário `src/modules/case-management/case-state.spec.ts`: `allowedTransitions` por perfil e
      escopo (Gestora, Analista atribuída e não atribuída, Gestora+Analista, DPO vazio), `requires` e `unmet`
- [x] T014 [P] [US1] E2e `test/case-management/transitions.e2e-spec.ts`: cada transição da tabela pela rota com o perfil
      certo; recusas 409 `INVALID_TRANSITION` (com `details` só códigos), 403 (Analista em triagem, DPO, Administrador sem
      perfil), 404 (não atribuída, bloqueado), 400 de cada requisito e pré-condição; `UNDER_INVESTIGATION →
AWAITING_REPORTER` aceita sem mensagem (D82); prazos e `reply_due_at` pelo relógio;
      encerramento e expurgo; arquivamento mantém datas e desfecho; prazos e expurgo não mudam depois de alterar os
      parâmetros (SettingsService invalidado); histórico com justificativa cifrada (abre com a DEK no teste) e ator;
      `REPORT_STATUS_CHANGED` com `from`, `to`, `outcome`; resposta `ReportCaseState`; 410 com justificativa em expurgada;
      Vault indisponível → 503 sem gravar; falha da trilha desfaz tudo; o andamento público (feature 010) reflete a
      transição
- [x] T015 [P] [US1] E2e `test/case-management/concurrency.e2e-spec.ts`: duas transições simultâneas (20 repetições)
      → uma 200 e uma 409 `REPORT_CHANGED`, uma linha de histórico e um registro na trilha; `from` desatualizado → 409;
      Analista desatribuída ou bloqueada entre a leitura e a gravação → 409; responsável retirada entre leitura e
      gravação de `IN_TRIAGE → UNDER_INVESTIGATION` → 409; gancho pelo `overrideProvider(CASE_STATE_READER)` que roda o
      SQL do teste depois da leitura real (research R11)
- [x] T015b [P] [US1] E2e `test/case-management/reporter-transition.e2e-spec.ts` com fixture
      `test/support/fixtures/case-transition-fixture.module.ts` (`@PublicApi`, só de teste) que chama
      `CaseTransitions.apply` com ator denunciante: `AWAITING_REPORTER → UNDER_INVESTIGATION` grava histórico `REPORTER`
      sem usuário, prazo da equipe pela retomada, `reply_due_at` nulo e trilha com ator denunciante, IP e user-agent
      nulos; outra transição com ator denunciante → erro interno sem gravar (FR-006, research R10)
- [x] T016 [P] [US1] Contrato `test/openapi/case-contract.e2e-spec.ts` (`describe` das transições e do detalhe):
      respostas reais validadas pelo schema publicado; detalhe com `replyDueAt`, `retentionUntil`, `allowedTransitions`
- [x] T017 [US1] `src/modules/case-management/report-state-machine.ts` (R1)
- [x] T018 [US1] `src/modules/case-management/case.schemas.ts` (corpo da transição; `text({ min: 1, max: 2000 })` + não só
      espaços) e `case.responses.ts` (`ReportCaseState`, `CaseTransition`)
- [x] T019 [US1] `src/modules/case-management/case-state.ts` só com funções puras e o SQL das colunas
      (`CASE_STATE_COLUMNS`, `allowedTransitions`, `toCaseState`), sem provider nem import de módulo (research R7); e
      `case-state.reader.ts` (provider `CASE_STATE_READER` com a leitura real, research R11)
- [x] T020 [US1] `src/modules/case-management/case-transitions.ts` (gravação condicionada interna, histórico, trilha;
      ator denunciante só na volta de `AWAITING_REPORTER`) e `transition.service.ts` (resolve, validação, snapshot,
      `computeDeadlines`, `retentionUntil`, cifragem antes da transação)
- [x] T021 [US1] `src/modules/case-management/case-admin.controller.ts` (`@AdminApi('reports')`,
      `@Post(':id/transitions')`, `@Can(ReportsPolicy, 'treatAny')`, `@ApiErrors` com os códigos) e
      `case-management.module.ts` (importa `AccessControlModule`, `AuditModule`, `CryptoModule`, `CatalogModule`,
      `ReportsModule`, `RetentionModule`; exporta `CaseTransitions`)
- [x] T022 [US1] Detalhe: `src/modules/reports/reports.responses.ts` e `reports-query.service.ts` com `replyDueAt`,
      `retentionUntil` e `allowedTransitions` (sem dependência circular: `case-state.ts` sem importar o módulo de
      reports); `test/reports/detail.e2e-spec.ts` e `test/openapi/reports-contract.e2e-spec.ts` ajustados;
      `npm run openapi:export`

---

## Phase 4: User Story 2 - Atribuição (P1)

- [x] T023 [P] [US2] E2e `test/case-management/assignment.e2e-spec.ts`: elegíveis (só ativas, Analistas, sem bloqueio,
      por nome); atribuir, trocar (fecha a anterior com `released_by_id`), retirar, repetir sem gravar; 409
      `ASSIGNEE_NOT_ELIGIBLE` (inexistente, `BLOCKED`, `DISABLED`, sem perfil), `ASSIGNEE_BLOCKED`, `REPORT_CLOSED`;
      403 para Analista e DPO; trilha `REPORT_UNASSIGNED`/`REPORT_ASSIGNED` só com ids; Analista retirada passa a 404;
      corrida atribuição × desativação (20 repetições, nunca inativa com aberta) e atribuição × retirada de perfil;
      `assigned_to_id` igual à atribuição aberta
- [x] T024 [US2] `src/modules/case-management/assignment.service.ts` (travas denúncia → pessoa, R5) e rotas `PUT`/`DELETE
:id/assignee`, `GET :id/assignable-users` no controller; schemas e respostas; `npm run openapi:export`

---

## Phase 5: User Story 3 - Conflito de interesse (P1)

- [x] T025 [P] [US3] E2e `test/case-management/access-blocks.e2e-spec.ts`: bloquear com motivo (cifrado, AAD por id),
      a pessoa recebe 404 em detalhe, caixa e rotas do caso na requisição seguinte; bloquear a responsável desfaz a
      atribuição na mesma transação; autodeclaração (Gestora, Analista atribuída, DPO) → 204 e perda imediata; motivo
      opcional na autodeclaração; desbloquear encerra (não apaga) e devolve o acesso do perfil sem reatribuir; 409
      `ALREADY_BLOCKED`, `NOT_BLOCKED`, `BLOCK_TARGET_INVALID`; Gestora bloqueada não desbloqueia (404); lista dos ativos
      com motivo decifrado e `REPORT_ACCESS_BLOCKS_VIEWED`; 403 para Analista e DPO na lista e no bloqueio de outros; 410
      em expurgada; trilha sem motivo; rebloqueio cria novo período
- [x] T026 [US3] `src/modules/case-management/access-blocks.service.ts` (R6) e rotas `GET`/`POST :id/access-blocks`,
      `DELETE :id/access-blocks/:userId`, `POST :id/access-blocks/me` (declarada antes de `:userId`); schemas e
      respostas; `npm run openapi:export`

---

## Phase 6: User Story 4 - Prioridade (P2)

- [x] T027 [P] [US4] E2e `test/case-management/priority.e2e-spec.ts`: definir, trocar, mesmo valor sem gravar nem
      auditar, 400 fora do enum, 409 `REPORT_CLOSED`, 403 Analista/DPO, `REPORT_PRIORITY_CHANGED` com `from`/`to`, filtro
      da caixa
- [x] T028 [US4] `src/modules/case-management/priority.service.ts` (`RETURNING old`) e `PUT :id/priority`;
      `npm run openapi:export`

---

## Phase 7: User Story 5 - Notas internas (P2)

- [x] T029 [P] [US5] E2e `test/case-management/notes.e2e-spec.ts`: criar como Gestora e Analista atribuída, ler como
      DPO; 403 DPO ao criar; 400 vazio, só espaços, acima de 5.000; cifragem com AAD por nota (coluna sem texto);
      paginação por cursor em ordem de criação; `INTERNAL_NOTE_CREATED` e `INTERNAL_NOTES_VIEWED` antes da resposta; 410
      em expurgada; nenhuma rota pública devolve notas (percorre as rotas `@PublicApi` registradas)
- [x] T030 [US5] `src/modules/case-management/internal-notes.service.ts` e `case-notes.controller.ts` (`POST`/`GET
:id/notes`); `npm run openapi:export`

---

## Phase 8: User Story 6 - Linha do tempo (P2)

- [x] T031 [P] [US6] E2e `test/case-management/history.e2e-spec.ts`: caso completo (triagem, atribuição, troca,
      bloqueio, desbloqueio, investigação, aguardando, retomada, conclusão, arquivamento) em ordem, com autores, instantes
      exatos, justificativas decifradas, `self` no bloqueio, sem motivo do bloqueio, denunciante sem dado; `REPORT_VIEWED`
      antes da resposta; 404 fora do escopo; 410 em expurgada
- [x] T032 [US6] `src/modules/case-management/case-history.service.ts` e `GET :id/history`; `npm run openapi:export`

---

## Phase 9: Polish

- [x] T033 [P] E2e `test/case-management/no-leak.e2e-spec.ts`: textos-marcador (longos e `XQZ`) em justificativa, nota e
      motivo, em sucesso e em erro forçado; nada em logs capturados, `audit_logs.metadata`, corpos de erro e colunas em
      claro
- [x] T034 [P] Convenções (`test/conventions/*`): rotas novas declaram `@Can`, nenhuma em `ANYONE_ALLOWED`, `@AdminApi`;
      `policy-abilities` sem método novo
- [x] T035 [P] `AGENTS.md` e `README.md` (máquina de estados, `REPORT_CHANGED`, trava denúncia → pessoa, bloqueio com
      encerramento lógico, exceções de paginação, `CaseTransitions` para a MSG-01)
- [x] T036 [P] `docs/tarefas/09-case-management.md` e `14-retention.md`: critérios marcados e nota do que as próximas
      tarefas reaproveitam (MSG-01 `CaseTransitions.apply`, MSG-03 libera `AWAITING_REPORTER`, CASE-08 lê `reply_due_at`)
- [x] T037 Validação final: lint, typecheck, test, test:e2e (uma suíte por vez), test:timing (isolado, sem regressão do
      404 da feature 007), build, cobertura ≥ 80% em `src/modules/case-management` e `src/modules/retention`,
      `migration:generate` sem diferença, `openapi/` sem divergência, medição do SC-007 fora do CI (feito em 2026-11-28: e2e 109 arquivos verdes; timing
      verde, o login oscilou uma vez com carga e passou ao repetir; cobertura de 98,4% das linhas em `case-management` e
      `retention`, com limiar de 80% no `vitest.config.coverage.ts`; p95 com 20 rodadas: triagem 13,6 ms, atribuição
      13,8 ms, encaminhamento 13,8 ms, conclusão 17,3 ms, linha do tempo 14,1 ms)

## Dependencies

- Setup → Foundational → US1. US2 e US3 dependem da Foundational e do controller/módulo da US1 (T021). US4, US5 e US6
  dependem da T021; US6 usa os dados de US1 a US3 nos testes (fábricas cobrem a ausência). Polish por último.
- Paralelos: T001 ∥ T002; T003 ∥ T004 ∥ T005 ∥ T009 ∥ T010; testes de cada story entre si. E2e sempre um por vez no
  stack compartilhado.

## Implementation Strategy

MVP = Setup, Foundational, US1, US2 e US3 (a Gestora tria, atribui, encaminha, bloqueia e conclui; o denunciante vê o
andamento). US4 a US6 completam as telas BCASE-03, 05 e BREP-03. Nenhuma dependência nova.
