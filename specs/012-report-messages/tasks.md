---
description: 'Tarefas da feature 012: mensagens entre denunciante e equipe (MSG-01 a MSG-04)'
---

# Tasks: Mensagens entre denunciante e equipe

**Input**: Design documents from `specs/012-report-messages/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R9), data-model.md, contracts/mensagens-api.md, quickstart.md

**Tests**: obrigatórios para toda regra de anonimato, acesso, concorrência, cifragem, auditoria e limite (princípio VII;
FR-021): cada teste é escrito antes da implementação e falha primeiro. Testes de "não vazou" usam também textos curtos
(`XQZ`).

**Organization**: por user story. Ordem: US1 (denunciante envia) → US2 (denunciante lê) → US3 (equipe envia e D82) → US4
(equipe lê) → US5 (limite do denunciante).

**Restrições de todas as tarefas**: commit por fase ou história; nunca `--no-verify` nem push; ler antes de escrever;
stack de dev compartilhado (não parar nem recriar containers, nunca `down -v`, uma suíte e2e por vez); e2e com
`createTestApp({ vault: 'api' })`, sessões reais e acesso real do denunciante; limite com prefixo próprio no Redis; rota
administrativa por id com `resolve` antes de tudo e `authorize` depois; Vault antes da transação; trilha na transação;
texto das mensagens nunca em log, trilha, erro ou coluna em claro; nenhuma habilidade, perfil ou método de política novo;
nenhuma migration.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [x] T001 Registrar em `docs/adr/README.md`, depois da D86 (conferir antes), com status "Decidido", D87 a D91 conforme a
      tabela de `plan.md` e as respostas do usuário; mesmas larguras de coluna
- [x] T002 [P] `docs/tarefas/10-messages.md` (corpo e códigos: `REPORT_CLOSED`, `MESSAGE_LIMIT_REACHED`,
      `TOO_MANY_MESSAGES`, `REPORTER_MESSAGE_REQUIRED`; id público opaco; `read`; quem marca como lida; MSG-05 fora; nota
      "feature 012"), `docs/tarefas/09-case-management.md` (D82 em vigor com a MSG-03) e `docs/tarefas/README.md` (tabela
      "Decisões tomadas" com as respostas do usuário)

---

## Phase 2: Foundational

- [x] T003 [P] Teste antes em `src/modules/audit/audit-metadata.schemas.spec.ts`: `MESSAGE_SENT` `{ reportId }` e
      `MESSAGES_VIEWED` `{ count, marked }` aceitos; texto, campo a mais e negativos recusados
- [x] T004 [P] Teste antes `src/modules/messages/message-public-id.spec.ts`: determinístico, 22 caracteres base64url,
      diferente do UUID e sem relação com o instante (dois ids do mesmo milissegundo dão valores sem prefixo comum
      previsível), muda com a chave; e em `src/infra/auth/hmac-keys.spec.ts`: as finalidades `public-message-id` e
      `throttle-report` têm chaves distintas das demais
- [x] T005 [P] Teste antes `src/modules/messages/reporter-message-rate-limits.spec.ts` e em
      `src/config/env.schema.spec.ts`: padrões 10/900 e 120/60, recusa de zero e negativos
- [x] T006 `src/modules/audit/audit-metadata.schemas.ts` (depois de T003)
- [x] T007 `src/infra/auth/hmac-keys.ts` (+ `public-message-id`, `throttle-report`), `src/modules/messages/message-public-id.ts`,
      `src/modules/messages/messages-policy.ts` (`MESSAGE_MAX = 5000`, `REPORTER_MESSAGE_CAP = 500`,
      `PUBLIC_READ_CAP = 2000`) (depois de T004)
- [x] T008 `src/config/env.schema.ts` (`REPORTER_MESSAGE_RATE_LIMIT_*`), `.env.example` e
      `src/modules/messages/reporter-message-rate-limits.ts` (token `REPORTER_MESSAGE_RATE_LIMITS`, prefixo
      `reporter-messages`) (depois de T005)
- [x] T009 Exportar `CaseTextCipher` em `src/modules/case-management/case-management.module.ts` e `TRACKING_REDIS` em
      `src/modules/public-tracking/public-tracking.module.ts`; `LockedReport` com `outcome` em
      `src/modules/case-management/case-locks.ts`; `src/modules/messages/messages.module.ts` com os imports de R8
- [x] T010 [P] `src/modules/messages/messages.schemas.ts` (`{ body: requiredText(MESSAGE_MAX) }`, `pageQueryShape`) e
      `messages.responses.ts` (`PublicMessage`, `PublicMessageList`, `StaffMessage`, `StaffMessagePage`)
- [x] T011 [P] Fábricas em `test/support/factories.ts`: `createMessage(ds, { reportId, authorType, authorUserId?,
createdAt?, read? })` (corpo cifrado de verdade quando o teste pede, bytes fictícios quando só a existência importa);
      `test/support/factories.e2e-spec.ts` atualizado; `test/messages/support.ts` (`createMessagesApp()` com
      `REPORTS_CLOCK` substituível, `REPORTER_MESSAGE_RATE_LIMITS` com prefixo aleatório e números altos, sessões de
      Gestora, Analistas, DPO e Administrador, abertura real do acesso do denunciante, helpers `sendAsReporter`,
      `readAsReporter`, `sendAsStaff`, `readAsStaff`, `openBody` que abre `body_enc` com a DEK no teste)

---

## Phase 3: User Story 1 - O denunciante responde à equipe (P1) 🎯 MVP

- [x] T012 [P] [US1] E2e `test/messages/reporter-messages.e2e-spec.ts` (`describe` do envio): 201 em `RECEIVED`,
      `IN_TRIAGE` e `UNDER_INVESTIGATION` sem mudar o status; em `AWAITING_REPORTER`, volta para `UNDER_INVESTIGATION` na
      mesma transação (histórico `REPORTER` sem pessoa, `due_at` do instante da resposta, `reply_due_at` nulo,
      `REPORT_STATUS_CHANGED` com ator denunciante, andamento público `IN_REVIEW`); 409 `REPORT_CLOSED` em `CONCLUDED`,
      `INVALID` e `ARCHIVED` sem gravar nem auditar; 400 (vazio, só espaços, 5.001, sem campo, campo a mais, tipo) sem eco;
      401 (sem credencial, expirada, encerrada, expurgada); coluna `body_enc` sem o texto e aberta com a DEK e AAD da
      mensagem; `author_user_id` nulo; `MESSAGE_SENT` com ator denunciante, IP e user-agent nulos mesmo com
      `X-Forwarded-For`, `User-Agent` e `Cookie` no pedido; Vault indisponível → 503 sem gravar; falha da trilha desfaz
      mensagem e transição; resposta no formato público (autor `REPORTER`, `sentOn` só data); texto com caracteres de
      vários bytes (emoji e acentos) com 5.000 unidades aceito e 5.001 recusado; `Cache-Control: no-store` no 201, 400,
      401 e 409
- [x] T013 [P] [US1] E2e `test/messages/concurrency.e2e-spec.ts` (`describe` do denunciante, 20 repetições): envio ×
      `AWAITING_REPORTER → CONCLUDED` da equipe → (mensagem gravada, status `UNDER_INVESTIGATION`, transição 409
      `REPORT_CHANGED`) ou (concluída, envio 409 `REPORT_CLOSED`, nenhuma mensagem); duas mensagens simultâneas em
      `AWAITING_REPORTER` → duas mensagens, uma linha de histórico, um `REPORT_STATUS_CHANGED`
- [x] T014 [US1] `src/modules/messages/reporter-messages.service.ts` (`send`, R1: cifragem fora, `lockReport`,
      `reporterCanReply(toPublicStatus(...))`, teto, `INSERT`, `CaseTransitions.apply` com ator denunciante,
      `MESSAGE_SENT`) e `reporter-messages.controller.ts` (`@PublicApi('me')`, `@Post('messages')`, `@HttpCode(201)`,
      `ReporterRoute()` por ora, `@ApiErrors` com os códigos, `ApiTrackingUnavailable`); `npm run openapi:export`

---

## Phase 4: User Story 2 - O denunciante lê a conversa (P1) 🎯 MVP

- [x] T015 [P] [US2] E2e em `test/messages/reporter-messages.e2e-spec.ts` (`describe` da leitura): conversa das duas
      partes (autores da equipe com nomes-marcadores) em ordem cronológica; chaves exatas `{ items: [{ id, author, body,
sentOn }] }`; autor `REPORTER`/`TEAM`; nenhum nome, id de pessoa ou UUID interno; teste do backlog: o corpo da
      resposta (leitura e envio; só o corpo, o cabeçalho HTTP `Date` fica de fora) não casa com hora (`T\d{2}:`), fuso, `Z` de data-hora nem com os UUIDs das mensagens;
      `sentOn` pela data de America/Sao_Paulo perto da meia-noite (`REPORTS_CLOCK`); `id` igual em duas leituras e igual ao
      do 201; marca as da equipe como lidas uma vez (o `read_at` não muda na segunda leitura), as do denunciante não;
      `MESSAGES_VIEWED` com ator denunciante sem IP, `{ count, marked }`, antes da resposta (falha da trilha → sem
      conversa); encerrada → 200; vazia → `{ items: [] }`; acima de 2.000 → erro genérico; `Cache-Control: no-store` no 200
- [x] T016 [US2] `ReporterMessagesService.list` (R4, `openMany`, marcação e trilha na mesma transação) e
      `@Get('messages')` no `reporter-messages.controller.ts`; `npm run openapi:export`

---

## Phase 5: User Story 3 - A equipe escreve ao denunciante e a D82 entra em vigor (P1) 🎯 MVP

- [x] T017 [P] [US3] Unitários: `src/modules/case-management/report-state-machine.spec.ts`
      (`UNDER_INVESTIGATION → AWAITING_REPORTER` com `preconditions: ['REPORTER_MESSAGE']`, demais sem mudança) e
      `case-state.spec.ts` (`unmet: ['REPORTER_MESSAGE']` com `reporter_message` falso, vazio com verdadeiro; `ASSIGNEE` e
      `REPORTER_MESSAGE` independentes)
- [x] T018 [P] [US3] E2e `test/messages/staff-messages.e2e-spec.ts` (`describe` do envio): 201 como Gestora e Analista
      atribuída (autor com id e nome, instante exato, `read: false`); `author_user_id` gravado; cifragem com AAD por
      mensagem; 403 DPO e Administrador sem perfil (`ACCESS_DENIED`); 404 Analista não atribuída, pessoa bloqueada,
      inexistente; 410 expurgada; 409 `REPORT_CLOSED` em encerrada; 400 sem eco; `MESSAGE_SENT` com ator da equipe; Vault
      indisponível → 503 sem gravar
- [x] T019 [P] [US3] E2e em `test/case-management/transitions.e2e-spec.ts` (exigência da D82): `AWAITING_REPORTER` sem
      mensagem → 400 `REPORTER_MESSAGE_REQUIRED` sem gravar; detalhe e `ReportCaseState` com `unmet: ['REPORTER_MESSAGE']`;
      com mensagem da equipe posterior → 200 e `unmet: []`; mensagem do denunciante não conta; mensagem anterior à última
      entrada em investigação não conta (volta pelo denunciante com o relógio avançado); sem histórico de investigação,
      qualquer mensagem da equipe vale; em `test/case-management/concurrency.e2e-spec.ts`: a condição na gravação (gancho
      `CASE_STATE_READER` que devolve `reporter_message` verdadeiro sem mensagem no banco → 409 `REPORT_CHANGED`); envio da
      equipe × transição para `AWAITING_REPORTER` (20 repetições) nunca aceita sem mensagem
- [x] T020 [US3] `src/modules/case-management/report-state-machine.ts` (pré-condição), `case-state.ts`
      (`staffMessageSinceInvestigationSql(alias)`, coluna `reporter_message` no `CASE_STATE_COLUMNS`, `CaseRow`, `unmet`),
      `case.responses.ts` (`unmet` com `REPORTER_MESSAGE`, `.max(2)`), `case-transitions.ts` (`andWhere` da pré-condição),
      `transition.service.ts` (400 depois do `ASSIGNEE_REQUIRED`) e `src/modules/reports/reports-query.service.ts`
      (coluna no detalhe, mesmo fragmento) (depois de T017, T019)
- [x] T021 [US3] Ajustar os testes da 011 que pedem `UNDER_INVESTIGATION → AWAITING_REPORTER` para criar antes uma
      mensagem da equipe (`createMessage`): `test/case-management/{transitions,concurrency,access-blocks,history}.e2e-spec.ts`
      e `reporter-transition.e2e-spec.ts` se preciso; o caso "aceita sem mensagem (D82)" vira o teste de T019 (depois de T020)
- [x] T022 [US3] `src/modules/messages/staff-messages.service.ts` (`send`, R2) e `staff-messages.controller.ts`
      (`@AdminApi('reports')`, `@Post(':id/messages')`, `@Can(ReportsPolicy, 'treatAny')`); `test/openapi/case-contract`
      e `reports-contract` ajustados ao `unmet`; `npm run openapi:export`

---

## Phase 6: User Story 4 - A equipe lê a conversa (P1) 🎯 MVP

- [x] T023 [P] [US4] E2e em `test/messages/staff-messages.e2e-spec.ts` (`describe` da leitura): Gestora, Analista
      atribuída e DPO leem; ordem de criação com cursor; autor `STAFF` com nome (também de pessoa desativada ou retirada)
      e `REPORTER` sem dado; instante exato; `read` reflete a marcação; Gestora e Analista atribuída marcam as do
      denunciante só da página devolvida; DPO não marca; `MESSAGES_VIEWED` `{ count, marked }` antes da resposta; 404
      fora do escopo, 410 expurgada, 401 sem sessão; nenhuma resposta traz `readAt`
- [x] T024 [US4] `StaffMessagesService.list` (R4, `paginate()`, marcação condicionada a `reports.treat` pela função de
      escopo) e `@Get(':id/messages')` com `@Can(ReportsPolicy, 'readAny')`; `npm run openapi:export`

---

## Phase 7: User Story 5 - Limite de envio do denunciante (P2)

- [x] T025 [P] [US5] E2e `test/messages/rate-limit.e2e-spec.ts` com prefixo e números próprios: acima do limite por
      denúncia → 429 `TOO_MANY_MESSAGES` com `Retry-After`, sem chamada ao Vault (espião no `KEY_SERVICE`), sem mensagem e
      sem trilha; outra denúncia não afetada; global → 429 para todas; chaves do Redis só `report:<hex>` e `global` (sem id
      da denúncia, protocolo, IP ou texto); sem credencial → 401 sem contar; Redis indisponível → 503; teto de 500 (500
      mensagens preparadas por fábrica) → 409 `MESSAGE_LIMIT_REACHED` e a equipe ainda escreve; `Cache-Control: no-store`
      no 429; limpeza só das próprias chaves
- [x] T026 [US5] `src/modules/messages/reporter-message-throttle.guard.ts` (R5, `RedisThrottlerStorage`, HMAC
      `throttle-report`) e `reporter-message-route.ts` (`ReporterMessageRoute()` = `ReporterRoute()` + guarda + `@ApiErrors`
      do 429, na ordem certa); o `@Post('messages')` passa a usá-lo; teto já no serviço (T014); `npm run openapi:export`

---

## Phase 8: Polish

- [x] T027 [P] E2e `test/messages/no-leak.e2e-spec.ts`: textos-marcador (longos e `XQZ`) nas quatro rotas, em sucesso e
      em erro forçado (400, 409, 429, Vault fora); nada em logs capturados, `audit_logs.metadata`, corpos de erro, chaves
      do Redis e colunas em claro; nenhum IP ou user-agent na trilha das rotas públicas
- [x] T028 [P] Contrato `test/openapi/messages-contract.e2e-spec.ts`: respostas reais das quatro rotas validadas pelo
      schema publicado; `PublicMessage` com exatamente `id`, `author`, `body`, `sentOn` (o que o portal valida)
- [x] T029 [P] Convenções (`test/conventions/*`): rotas públicas novas sem parâmetro de caminho e fora de
      `PUBLIC_CACHE_ALLOWED`; administrativas com `@Can`, fora de `ANYONE_ALLOWED`; `policy-abilities` sem método novo
- [x] T030 [P] `AGENTS.md` e `README.md` (mensagens: cifragem, `REPORT_CLOSED`, id público opaco, só data, D82 em vigor,
      limite `REPORTER_MESSAGE_RATE_LIMIT_*` e teto, quem marca como lida, exceção de paginação da leitura pública)
- [x] T031 [P] `docs/tarefas/10-messages.md`: critérios marcados e nota do que fica (MSG-05 com NOT-02; anexos em
      mensagem com ATT-02)
- [x] T032 Validação final: lint, typecheck, test, test:e2e (uma suíte por vez), test:timing (isolado), build, cobertura
      ≥ 80% em `src/modules/messages` (limiar no `vitest.config.coverage.ts`), `migration:generate` sem diferença,
      `openapi/` sem divergência, medição do SC-005 fora do CI (feito em 2026-11-28: unitários 1.327 verdes; e2e 118
      arquivos verdes, 747 testes; timing verde; build ok; `migration:generate` sem mudança; cobertura de `src/modules/messages`
      com 100% das linhas e 80% dos ramos, limiar no `vitest.config.coverage.ts`; envio e leitura entre 10 e 60 ms por
      requisição nas suítes)

## Dependencies

- Setup → Foundational → US1. US2 depende da T014 (controller). US3 depende da Foundational (T009, T011); a T021 depende
  da T020 (os testes da 011 só quebram depois da pré-condição). US4 depende da T022. US5 depende da T014. Polish por
  último.
- Paralelos: T001 ∥ T002; T003 ∥ T004 ∥ T005 ∥ T010 ∥ T011; testes de cada story entre si. E2e sempre um por vez no
  stack compartilhado.

## Implementation Strategy

MVP = Setup, Foundational e US1 a US4 (passos 4 a 6 do marco do MVP: a equipe pergunta, aguarda, o denunciante lê e
responde, a equipe lê). US5 completa o limite pedido pelo usuário antes do marco Produção. Ao fim, o front faz a T045 da
feature 003 (cliente gerado) e o BREP-04.
