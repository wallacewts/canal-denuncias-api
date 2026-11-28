---
description: 'Tarefas da feature 009: denúncias (REP-01 a REP-05)'
---

# Tasks: Denúncias — envio anônimo com protocolo e chave, listagem e detalhe para a equipe

**Input**: Design documents from `specs/009-reports-submission-reading/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R11), data-model.md, contracts/denuncias-api.md, quickstart.md

**Tests**: obrigatórios para toda regra de anonimato, cifragem, permissão, auditoria e restrição do banco (constituição,
princípio VII): cada teste é escrito antes da implementação e precisa falhar primeiro. Testes de "não vazou" usam
também textos curtos (`XQZ`).

**Organization**: tarefas agrupadas por user story da spec (todas P1). Ordem: US2 (protocolo e chave, de que o envio
depende) → US1 (envio) → US3 (caixa) → US4 (detalhe) → US5 (não vazamento).

**Restrições de todas as tarefas**: sem commit nem push sem pedido do usuário; nunca abrir arquivo para escrita sem
ler antes; mudança em `src/common/http/` só pela T038 e com teste antes; Vault sempre antes de abrir transação; nada de
`createCipheriv` fora de `src/modules/crypto/`; e2e com `createTestApp({ vault: 'api' })`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivos diferentes, sem dependência de tarefa incompleta)
- **[Story]**: user story da spec (US1 a US5)

---

## Phase 1: Setup

**Purpose**: decisões registradas antes do código (princípio IX).

- [x] T001 Registrar em `docs/adr/README.md`, depois da última linha existente (conferir o arquivo antes; hoje termina
      em D66; se já houver D67, renumerar a partir do próximo livre e ajustar as referências em `plan.md` e
      `research.md`), com status "Decidido": **D67** hash da chave do denunciante com argon2id nativo do Node
      (`crypto.argon2`), m=19 MiB, t=2, p=1, sal de 16 bytes, saída de 32 bytes, formato PHC, sobre a forma canônica
      (maiúsculas, sem hífens nem espaços), CHECK `$argon2id$` no banco, plano B `@node-rs/argon2` 2.2.2 com o mesmo
      formato (detalhe em `specs/009-reports-submission-reading/research.md`, R1); **D68** protocolo `DV-XXXXX-XXXXX` e
      chave de 28 caracteres em 7 grupos de 4, base32 Crockford com `crypto.randomInt`, CHECK de formato do protocolo,
      colisão → até 3 tentativas (R2, R3); **D69** datas mostradas ao denunciante e nas exportações em
      `America/Sao_Paulo`, banco em `timestamptz` exato (R4); **D70** limite do corpo JSON de 256 kB (R6); **D71** ordem
      da caixa `due_at ASC NULLS LAST, id` com cursor composto opaco, exceção justificada ao `paginate()` (R7). Mesmas
      larguras de coluna da tabela, sem mexer em linhas de outros (`git diff -w`)
- [x] T002 [P] Acrescentar à tabela "Decisões tomadas" de `docs/tarefas/README.md` (data 28/11/2026): limite de
      `name`/`role` dos envolvidos = 200 caracteres, minimização, front ajusta wizard e simulador (REP-02, Q1); chave do
      denunciante com 28 caracteres em 7 grupos de 4 e hash argon2id da forma canônica, PUB-01 normaliza igual (REP-01,
      PUB-01, Q2); datas para o denunciante e exportações em `America/Sao_Paulo` (REP-02, PUB-03, REPT, Q3)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: restrições do banco, fábricas de teste, metadata da trilha, data do denunciante, relógio e módulo.
Nenhuma user story começa antes.

- [x] T003 [P] Teste da migration `test/reports/constraints.e2e-spec.ts` (R8), por SQL direto: protocolo fora do
      formato (minúsculas, letra I/L/O/U, sem hífen, 12 caracteres) recusado; `access_key_hash` sem o prefixo
      `$argon2id$` (texto puro, `$test$…`, `$scrypt$…`) recusado; valores válidos aceitos; índice `(due_at, id)`
      presente; `down()` volta ao schema anterior; drift check (`migration:generate` sem diferença)
- [x] T004 [P] Fábricas de teste com valores válidos para os novos CHECKs: em `test/support/factories.ts` criar
      `testProtocol()` (sorteio Crockford no formato `DV-XXXXX-XXXXX`) e `TEST_ACCESS_KEY_HASH` (string PHC argon2id
      fixa, de uma chave que nenhum teste usa) e usá-los em `createEncryptedReport` e `createBareReport`; trocar os
      `INSERT INTO reports` de `test/users/support.ts` e `test/contract/auth/authorization.e2e-spec.ts` para os mesmos
      helpers. As suítes existentes continuam verdes antes e depois da migration
- [x] T005 Migration à mão `src/database/migrations/<ts>-ReportsIntake.ts` (CHECK do protocolo, CHECK `$argon2id$`,
      índice `(due_at, id)`, `down()` funcional, sem recriar enums) e os `@Check`/`@Index(['dueAt', 'id'])`
      correspondentes em `src/modules/reports/entities/report.entity.ts` (depois do T003, T004)
- [x] T006 [P] Teste antes em `src/modules/audit/audit-metadata.schemas.spec.ts`: `REPORT_LIST_VIEWED` aceita
      `filters` com `status`, `categoryId`, `priority`, `assignedToId`, `assignedToMe` (booleano), `overdue` (booleano)
      e `count`; recusa texto (`XQZ`), protocolo e campo desconhecido; `REPORT_CREATED` e `REPORT_VIEWED` continuam sem
      metadata
- [x] T007 Ampliar o schema de `REPORT_LIST_VIEWED` em `src/modules/audit/audit-metadata.schemas.ts` (depois do T006)
- [x] T008 [P] Teste antes em `src/common/time/reporter-date.spec.ts`: `2026-11-29T01:30:00Z` → `2026-11-28`;
      `2026-11-28T03:00:00Z` → `2026-11-28`; meia-noite de São Paulo; formato `AAAA-MM-DD`
- [x] T009 `src/common/time/reporter-date.ts` com `REPORTER_TIME_ZONE = 'America/Sao_Paulo'` e `toReporterDate()`
      por `Intl.DateTimeFormat` (R4) (depois do T008)
- [x] T010 Relógio `REPORTS_CLOCK` (`now(): Date`, padrão do sistema) em `src/modules/reports/reports-clock.ts` e
      `src/modules/reports/reports.module.ts` importando `CryptoModule`, `AuditModule`, `AccessControlModule` e
      `CatalogModule` (que exporta o `SettingsService`), sem controllers ainda

**Checkpoint**: banco, trilha e infraestrutura prontos; as suítes existentes verdes.

---

## Phase 3: User Story 2 - Protocolo e chave seguros (Priority: P1)

**Goal**: gerar protocolo e chave no formato decidido e guardar só o hash argon2id da forma canônica (REP-01).

**Independent Test**: unitários de formato, alfabeto, distribuição e nova tentativa; hash PHC que confirma a chave
certa e recusa outra (quickstart, cenário 3).

### Tests for User Story 2 (escritos antes, falhando primeiro)

- [ ] T011 [P] [US2] Teste em `src/modules/reports/protocol.spec.ts`: em 10.000 amostras, protocolo casa
      `^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$` e cabe em 16; chave casa
      `^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$`; todo símbolo do alfabeto aparece em cada posição; nenhum
      I, L, O, U; 1.000 protocolos gerados em sequência não formam sequência monotônica (nem crescente nem decrescente) e
      nenhum contém trechos do id da denúncia nem da data; `canonicalAccessKey` tira hífens e espaços e passa para
      maiúsculas; o gerador usa `crypto.randomInt` (espião)
- [ ] T012 [P] [US2] Teste em `src/modules/crypto/access-key-hasher.spec.ts`: `hash()` devolve PHC
      `$argon2id$v=19$m=19456,t=2,p=1$<sal>$<hash>` com sal diferente a cada chamada; `verify()` verdadeiro para a
      mesma forma canônica e falso para outra chave, para outra caixa/hífen sem canonizar, para string malformada, com
      parâmetros fora da faixa aceita ou de outro algoritmo (sem lançar e sem citar valores); nada registrado em log;
      roda pelo `crypto.argon2` assíncrono (não bloqueia o event loop)

### Implementation for User Story 2

- [ ] T013 [US2] `src/modules/reports/protocol.ts`: alfabeto Crockford, `generateProtocol()`, `generateAccessKey()`
      (28 caracteres em 7 grupos de 4), `canonicalAccessKey()` e um provider injetável `ReportCredentials` que os
      embrulha (substituível em teste para forçar colisão) (R2) (depois do T011)
- [ ] T014 [US2] `src/modules/crypto/access-key-hasher.ts` (`hash`, `verify`, PHC, `timingSafeEqual`, parâmetros de R1)
      e exportação pelo `src/modules/crypto/crypto.module.ts` (depois do T012)

**Checkpoint**: credenciais do denunciante prontas e reutilizáveis pela PUB-01.

---

## Phase 4: User Story 1 - Envio anônimo da denúncia (Priority: P1) 🎯 MVP

**Goal**: `POST /api/public/v1/reports` grava a denúncia cifrada e devolve protocolo, chave e data (REP-02).

**Independent Test**: enviar o corpo do `toSubmission` e conferir 201, banco, histórico e trilha sem IP (quickstart,
cenários 1 e 2).

### Tests for User Story 1 (escritos antes, falhando primeiro)

- [ ] T015 [P] [US1] Teste em `src/modules/reports/report-submission.schema.spec.ts` (R5): aceita o corpo mínimo e o
      completo; recusa campo extra (inclusive `identity`, `name`, `email`, `attachments`), `reporterType` fora da
      lista, `categoryCode` fora do formato, descrição com 99 e 10.001 caracteres ou só espaços (aceita 100 e 10.000),
      texto opcional vazio, só espaços ou com 2.001, `occurredOn` `2026-13`, `2026-04-31` e `2026-02-30` (aceita
      `2026-02`, `2024-02-29`), `dataTypes` fora da lista ou repetido (aceita `[]`), 21 envolvidos, envolvido vazio,
      nome ou papel com 201 caracteres; nenhuma issue mapeada repete valor recebido (com `XQZ`)
- [ ] T016 [P] [US1] E2e `test/reports/submission.e2e-spec.ts`: 201 com exatamente `protocol`, `accessKey`,
      `receivedOn`, `Cache-Control: no-store`, sem `Set-Cookie`; no banco `RECEIVED`, categoria e tipo em claro,
      `has_identity` falso, `content_enc`/`wrapped_dek` preenchidos, `access_key_hash` que o `AccessKeyHasher` confirma
      com a chave devolvida, `due_at` = `received_at` + `sla.triageHours`; uma linha em `report_status_history`
      (`null → RECEIVED`, `REPORTER`, sem usuário); um `REPORT_CREATED` (`REPORT`, id) com ator `REPORTER`, `ip` e
      `user_agent` nulos e sem metadata, enviando `X-Forwarded-For`, `User-Agent` e `Cookie`; `receivedOn` =
      `2026-11-28` com `REPORTS_CLOCK` em `2026-11-29T01:30:00Z`; relato aberto pelo `RecordCipher` igual ao enviado
      (`dataTypes: []` omitido); recusas do schema, categoria inativa e inexistente (400 `categoryCode`
      `invalid_value`) sem nenhuma linha nova em `reports`, `report_status_history` e `audit_logs` e sem chamada ao
      Vault (espião no `KEY_SERVICE` via `app.get(KEY_SERVICE)`, contando `generateDataKey`); Vault fora (modo de falha do `CryptoFixtureModule`) → 503 e nada gravado; colisão forçada pelo
      `ReportCredentials` (1ª tentativa repetida → sucesso com outro protocolo; 3 repetidas → 409 com `code: 'PROTOCOL_UNAVAILABLE'`
      e nada gravado em nenhuma tabela nem na trilha); dois envios iguais → protocolos e chaves distintos
- [ ] T017 [P] [US1] E2e `test/reports/body-limit.e2e-spec.ts` (R6): o maior corpo válido (todos os textos no limite,
      20 envolvidos, caracteres de 3 bytes como `€`) é aceito com 201; corpo acima de 256 kB → 413 genérico sem eco; e
      medição do envio (SC-006) em `test/reports/submission-latency.e2e-spec.ts`, no padrão de
      `test/crypto/latency.e2e-spec.ts`: 50 envios, p95 sempre registrado, limite de 2 s só fora do CI
- [ ] T018 [P] [US1] Teste de contrato `test/openapi/reports-contract.e2e-spec.ts` (parte pública, R10): o 201 real
      valida contra `openapi/public.json` e contra as regras do `toReceipt` do portal (campos preenchidos, `receivedOn`
      `AAAA-MM-DD`); corpos no formato do `toSubmission` (com e sem opcionais, `occurredOn` mês e dia) aceitos

### Implementation for User Story 1

- [ ] T019 [US1] Schema de entrada `src/modules/reports/report-submission.schema.ts` com `strictObject`, `text()` e o
      `REPORT_DATA_TYPES` de `report-content.ts` (R5) (depois do T015)
- [ ] T020 [P] [US1] Resposta do envio em `src/modules/reports/reports.responses.ts` (`ReportReceipt` zod → OpenAPI,
      com os padrões de protocolo, chave e data do contrato)
- [ ] T021 [US1] `src/modules/reports/report-submission.service.ts` na ordem de R3: categoria ativa (400 pelo
      `validationExceptionFactory`), `newRecordId`, `ReportContentV1` validado, `createReportKey` + `sealJson`, chave e
      hash, snapshot de SLA e `computeDeadlines`, transação com `reports` + histórico + `REPORT_CREATED` pelo
      `AuditService.record(…, manager)`, nova tentativa só para 23505 da constraint do protocolo, até 3, e na terceira
      `DomainConflictError` `PROTOCOL_UNAVAILABLE` (409); resposta com
      `toReporterDate` (depois do T010, T013, T014, T019)
- [ ] T022 [US1] `src/modules/reports/reports-public.controller.ts` com `@PublicApi('reports')`, `POST` sem parâmetro,
      201, schema do T019 e documentação OpenAPI; registrar no `reports.module.ts` (depois do T020, T021)
- [ ] T023 [US1] `app.useBodyParser('json', { limit: '256kb' })` em `src/app.setup.ts` (R6)
- [ ] T024 [US1] `npm run openapi:export` e conferir `openapi/public.json`; T016 a T018 verdes; teste de convenção
      `test/conventions/public-routes.e2e-spec.ts` verde com a rota nova (sem parâmetro, sem cache público)

**Checkpoint**: o denunciante envia e recebe protocolo e chave; o front pode trocar o simulador pela API.

---

## Phase 5: User Story 3 - Caixa de denúncias da equipe (Priority: P1)

**Goal**: `GET /api/admin/v1/reports` com escopo, filtros, ordem por prazo e só metadados (REP-03).

**Independent Test**: denúncias preparadas em estados, prazos e atribuições diferentes, conferidas por perfil
(quickstart, cenário 5).

### Tests for User Story 3 (escritos antes, falhando primeiro)

- [ ] T025 [P] [US3] Teste em `src/common/pagination/cursor-due.spec.ts`: cursor opaco com `due_at` em microssegundos
      e id (ida e volta), marcador "sem prazo", forma canônica única, cursor malformado ou adulterado → nulo
- [ ] T026 [P] [US3] E2e `test/reports/inbox.e2e-spec.ts` com sessões reais (`test/users/support.ts`, `createStaff`)
      e denúncias de `createBareReport`/`blockReport` com `due_at`, status, prioridade e responsável preparados: Gestor
      e DPO veem todas menos as bloqueadas para eles; Analista só as atribuídas a ele; ADMIN e AUDITOR → 403 com
      `ACCESS_DENIED`; cada filtro (`status`, `categoryId`, `priority`, `assignedTo=me`, `assignedTo=<id>`,
      `overdue=true|false`) e combinações; Analista com `assignedTo` de outra pessoa → lista vazia; ordem vencidas →
      a vencer → sem prazo, desempate por id; percorrer com `after` e `limit=2` sem repetir nem pular; filtro, `limit`
      ou cursor inválidos → 400 sem eco; item com exatamente os campos de `ReportSummary` (sem `contentEnc`,
      `wrappedDek`, `accessKeyHash`, `hasIdentity`); `overdue` calculado com o `REPORTS_CLOCK`; `REPORT_LIST_VIEWED`
      com filtros e `count`; responsável desativado ou bloqueado continua aparecendo com id e nome; 1.000 denúncias →
      primeira página em até 1 s
- [ ] T027 [P] [US3] Teste de contrato da caixa em `test/openapi/reports-contract.e2e-spec.ts` (resposta real ×
      `openapi/admin.json`)

### Implementation for User Story 3

- [ ] T028 [US3] `src/common/pagination/cursor-due.ts` (`paginateByDue`: keyset `due_at ASC NULLS LAST, id`, `LIMIT
limit + 1`, `due_at` lido como inteiro de microssegundos) (depois do T025)
- [ ] T029 [P] [US3] Query da caixa `src/modules/reports/report-list.schema.ts` (`strictObject` com um shape novo de
      paginação: `limit` igual ao do `pageQueryShape` e `after` que decodifica o cursor composto do T028, não o de UUID; `status`, `categoryId`, `priority`, `assignedTo` `me`|uuid, `overdue` booleano) e
      `ReportSummary`/página em `src/modules/reports/reports.responses.ts`
- [ ] T030 [US3] `ReportsQueryService.list()` em `src/modules/reports/reports-query.service.ts`: `scopeReportsFor`
      primeiro, filtros, joins de categoria e responsável só com colunas de metadados, `paginateByDue`, `overdue` com o
      mesmo `:now`, `REPORT_LIST_VIEWED` (R7) (depois do T007, T028, T029)
- [ ] T031 [US3] `src/modules/reports/reports-admin.controller.ts` com `@AdminApi('reports')` e
      `@Can(ReportsPolicy, 'list')` no `GET`; registrar no `reports.module.ts`; `npm run openapi:export`; testes de
      convenção `test/conventions/admin-routes.e2e-spec.ts` e `admin-routes-negative.e2e-spec.ts` verdes (depois do
      T030)

**Checkpoint**: a equipe encontra as denúncias que pode ver.

---

## Phase 6: User Story 4 - Detalhe da denúncia com o relato (Priority: P1)

**Goal**: `GET /api/admin/v1/reports/:id` decifra e devolve o relato para quem está no escopo, com `REPORT_VIEWED`
(REP-04).

**Independent Test**: abrir uma denúncia enviada pela US1 com cada perfil (quickstart, cenário 6).

### Tests for User Story 4 (escritos antes, falhando primeiro)

- [ ] T032 [P] [US4] E2e `test/reports/detail.e2e-spec.ts`: denúncia criada pela rota pública (ou
      `createEncryptedReport`) aberta por Gestor, DPO e Analista atribuído → 200 com metadados, `hasIdentity`,
      `outcome`, `closedAt` e `content` igual ao enviado (sem `v`, sem hash, sem DEK, sem identidade); duas aberturas →
      dois `REPORT_VIEWED` (`REPORT`, id, ator equipe, sem metadata); outro analista, bloqueada e id inexistente → mesmo
      404 com `ACCESS_DENIED` (`OUT_OF_SCOPE`/`NOT_FOUND`) e sem `REPORT_VIEWED`; expurgada no escopo (sem
      `wrapped_dek`, com `shredded_at`) → 410 `REPORT_SHREDDED`, fora do escopo → 404; ADMIN e AUDITOR → 403; id
      malformado → 400 sem auditoria; conteúdo adulterado → 500 genérico sem `REPORT_VIEWED`; denúncia com `wrapped_dek`
      nulo e `shredded_at` nulo → 500 genérico, motivo técnico no log (sem conteúdo) e sem `REPORT_VIEWED`; perfil
      acumulado (ADMIN + DPO) → 200 (D21); falha forçada do `AuditService.record` → erro sem relato na resposta
- [ ] T033 [P] [US4] Teste de contrato do detalhe em `test/openapi/reports-contract.e2e-spec.ts` (resposta real ×
      `openapi/admin.json`)

### Implementation for User Story 4

- [ ] T034 [P] [US4] `ReportDetail` em `src/modules/reports/reports.responses.ts`
- [ ] T035 [US4] `ReportsQueryService.detail()` em `src/modules/reports/reports-query.service.ts`: `resolve(user, id,
'reports.read', { content: true })` antes de tudo, leitura da linha, `withReportKey` + `openJson` com
      `{ 1: ReportContentV1Schema }`, `ContentUnavailableError` → 500 genérico com motivo no log, `REPORT_VIEWED` pelo
      `AuditService.record()` antes de devolver, resposta sem `v`
      (R9) (depois do T030)
- [ ] T036 [US4] `GET :id` em `src/modules/reports/reports-admin.controller.ts` com `@Can(ReportsPolicy, 'readAny')`
      e id validado como uuid; `npm run openapi:export`; `npm run test:timing` verde (depois do T034, T035)

**Checkpoint**: a equipe lê o relato; o caminho do MVP do backlog até a leitura está fechado.

---

## Phase 7: User Story 5 - Prova de que nenhum conteúdo vaza (Priority: P1)

**Goal**: prova automática de que nenhum texto do relato nem a chave aparecem fora do conteúdo cifrado (REP-05).

**Independent Test**: `npm run test:e2e -- reports/no-leak` (quickstart, cenário 7).

### Tests for User Story 5

- [ ] T037 [US5] E2e `test/reports/no-leak.e2e-spec.ts` (R11; pode ser escrito junto com o T016, mas só fica verde
      depois do T036): marcadores longos e curtos (`XQZ`, `QZX7`) em cada campo de texto e em nome/papel dos
      envolvidos; com a `LogCapture`, varre as linhas de log da requisição e do processamento; `audit_logs` inteira
      (metadata e colunas de texto); respostas de erro forçado (validação, categoria inválida, Vault fora, colisão
      esgotada, conteúdo adulterado no detalhe); consulta direta a todas as tabelas do schema `public` por
      `row_to_json` (exceto a comparação binária de `content_enc`); a resposta da caixa; a chave em claro não aparece em
      lugar nenhum; nenhum `ip`/`user_agent` nas entradas do denunciante
- [ ] T038 [US5] Corrigir qualquer vazamento apontado pelo T037 na origem (serviço, schema, log ou o filtro de erros
      em `src/common/http/`, que já inclui a correção do commit `2d66091`), sempre com um teste unitário ou e2e que
      reproduza o vazamento escrito antes e falhando primeiro

**Checkpoint**: todas as user stories verdes.

---

## Phase 8: Polish & Cross-Cutting Concerns

- [ ] T039 [P] Acrescentar ao `AGENTS.md` (seção "Regras que não podem ser quebradas") as regras novas: chave do
      denunciante só pelo `AccessKeyHasher` (argon2id nativo, forma canônica; nunca em log, trilha ou resposta depois
      do 201); datas para o denunciante só por `toReporterDate` (`America/Sao_Paulo`); exceção ao `paginate()` para a
      caixa de denúncias (`paginateByDue`, D71)
- [ ] T040 [P] Marcar REP-01 a REP-05 em `docs/tarefas/07-reports.md` e atualizar a tabela "Feito / falta construir" e
      o trecho de denúncias em `docs/adr/0053-autenticacao-e-autorizacao.md` (as rotas reais `list`/`readAny` já usam o
      controle de acesso)
- [ ] T041 Validar o `quickstart.md` cenário a cenário e rodar `npm run lint`, `npm run typecheck`,
      `npm run format:check`, `npm test`, `npm run test:e2e`, `npm run test:timing`, `npm run build`, cobertura ≥ 80% em
      `src/modules/reports` (`npm run test:cov:all`) e `npm run openapi:export` sem diferença pendente em `openapi/`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sem dependências; T001 e T002 em paralelo.
- **Foundational (Phase 2)**: depois do Setup; bloqueia todas as user stories. T004 antes do T005 (as suítes
  existentes não podem quebrar com os CHECKs).
- **US2 (Phase 3)**: depois da Phase 2.
- **US1 (Phase 4)**: depende da US2 (protocolo, chave e hash).
- **US3 (Phase 5)**: depende só da Phase 2 (usa denúncias preparadas); pode rodar em paralelo com US2/US1.
- **US4 (Phase 6)**: depende da US3 (mesmo serviço e controller) e usa denúncias cifradas (fábrica ou US1).
- **US5 (Phase 7)**: depende de US1 e US4.
- **Polish (Phase 8)**: depois de todas as stories.

### Within Each User Story

- Testes escritos e falhando antes da implementação; schema e respostas antes do serviço; serviço antes do controller;
  `openapi:export` ao fim de cada story com rota nova.

### Parallel Opportunities

- Phase 1: T001 ∥ T002.
- Phase 2: T003 ∥ T004 ∥ T006 ∥ T008; depois T005, T007, T009 (arquivos diferentes) e T010.
- US2: T011 ∥ T012; T013 ∥ T014.
- US1: T015 ∥ T016 ∥ T017 ∥ T018; T019 ∥ T020 ∥ T023.
- US3: T025 ∥ T026 ∥ T027; T028 ∥ T029. US3 inteira pode andar em paralelo com US2 + US1 (outra pessoa/agente).
- US4: T032 ∥ T033 ∥ T034.
- Polish: T039 ∥ T040.
- `test/openapi/reports-contract.e2e-spec.ts` é tocado por T018, T027 e T033: em paralelo só se cada parte ficar num
  `describe` próprio; senão, em sequência.

## Parallel Example: User Story 1

```text
Tarefa: "T015 Teste do schema de entrada em src/modules/reports/report-submission.schema.spec.ts"
Tarefa: "T016 E2e do envio em test/reports/submission.e2e-spec.ts"
Tarefa: "T017 E2e do limite do corpo em test/reports/body-limit.e2e-spec.ts"
Tarefa: "T018 Contrato público em test/openapi/reports-contract.e2e-spec.ts"
```

## Implementation Strategy

### MVP First

1. Phase 1 e Phase 2.
2. US2 (protocolo, chave, hash) e US1 (envio).
3. **Parar e validar**: cenários 1 a 4 do quickstart; o front pode trocar o simulador pela API real no envio.

### Incremental Delivery

1. Setup + Foundational → base pronta.
2. US2 + US1 → envio anônimo (MVP desta feature).
3. US3 → caixa da equipe.
4. US4 → detalhe com relato (fecha a etapa 3 do marco MVP do backlog).
5. US5 → prova de não vazamento; Polish.

### Notes

- Commits por story (Conventional Commits, em português) só quando o usuário pedir.
- Nenhuma dependência nova no `package.json` (argon2id nativo, D67).
- A dependência do front (limite de 200 em `involved`) fica com o agente do front; o contrato real recusa 201+ com 400.
