# Tasks: Identity-worker estável no dev e teste de horário sem falso positivo

**Input**: Design documents from `/specs/019-dev-worker-and-flaky-test/`

**Prerequisites**: plan.md, spec.md, research.md, quickstart.md

**Tests**: o helper da checagem de horário tem teste unitário escrito antes e que falha antes da implementação
(princípio VII). A correção do worker é validada pelo roteiro do [quickstart.md](quickstart.md) (3 × 3 cenários).

## Phase 1: Setup

- [x] T001 Registrar a D124 em `docs/adr/README.md` (worker de dev compila sozinho, saída só no container; checagem de
      horário por campo) e citar a mudança na `docs/adr/0072-ambiente-de-desenvolvimento.md`

## Phase 2: User Story 2 - Teste de "sem horário" sem falso positivo (P1)

- [x] T002 [US2] Teste primeiro: `test/support/reporter-dates.spec.ts` (datas exatas, ids só pelo formato, horário em
      outro campo, número com cara de instante, chave com nome de instante, ids que casariam com a regex antiga);
      rodar e ver falhar (módulo inexistente)
- [x] T003 [US2] `test/support/reporter-dates.ts`: `reporterTimeLeaks` e `expectNoTimeOfDay`; T002 passa
- [x] T004 [P] [US2] `test/attachments/reporter-download.e2e-spec.ts`: trocar a regex pelo helper (`sentOn` data; `id`,
      `messageId` ids)
- [x] T005 [P] [US2] `test/messages/reporter-read.e2e-spec.ts`: trocar as 4 regex pelo helper (`sentOn` data; `id` id)
- [x] T006 [P] [US2] `test/public-tracking/report.e2e-spec.ts`: trocar a regex pelo helper (`receivedOn`,
      `replyDeadline`, `on` datas) e fixar o código da categoria do teste sem dígitos
- [x] T007 [US2] `test/support/README.md`: linha do `reporter-dates.ts`
- [x] T008 [US2] Rodar a suíte de anexos do denunciante 10 vezes seguidas e as de mensagens e acompanhamento

## Phase 3: User Story 1 - Identity-worker de dev sempre de pé (P1)

- [x] T009 [US1] `tsconfig.identity-worker.json`: estende `tsconfig.build.json`, inclui só `src/identity-worker/main.ts`
- [x] T010 [US1] `docker-compose.dev.yml`, serviço `identity-worker`: entrypoint `nest start --watch -p
  tsconfig.identity-worker.json --entryFile identity-worker/main`; montagens só leitura de `src/`, `package.json`,
      `nest-cli.json`, `tsconfig.json`, `tsconfig.build.json`, `tsconfig.identity-worker.json`, `node_modules` e
      `identity-tls`; depende de `migrate`, `vault-init` e `identity-tls-init`; `start_period` 120 s; comentários
- [x] T010a [US1] `docker-compose.dev.yml`, serviço `api` (achado na validação, R8): montagens só leitura de `src/` e dos
      arquivos de configuração, `node_modules` no volume, build na camada do container; comentários
- [x] T011 [US1] Recriar o worker (`up -d --wait`) e conferir a saúde e um envio identificado com 201
- [x] T012 [US1] Cenário 1 × 3: `restart api identity-worker`
- [x] T013 [US1] Cenário 2 × 3: build pelo `tools` (`build`, `migration:run`, `openapi:export`) com o worker observado
      durante a compilação
- [x] T014 [US1] Cenário 3 × 3: mudança em `src/` (API e worker), desfeita no fim; e uma vez um erro de tipo no código
      do worker (o worker continua saudável com a versão anterior)
- [x] T015 [P] [US1] `README.md` (hot reload, sem códigos de decisão) e `AGENTS.md` (ambiente de dev) com o novo
      funcionamento; comentário do topo do `docker-compose.dev.yml`

## Phase 4: Polish

- [x] T016 `format:check`, `lint`, `typecheck`, `npm test`, `npm run test:e2e`, `npm run test:timing`, `build`, cada um
      em separado no container; `Dockerfile` e `docker-compose.yml` sem diferença
- [x] T017 Stack de dev no ar e saudável; commits

## Dependencies

- T001 antes do código (princípio IX). T002 → T003 → T004..T006 → T008. T009 → T010 → T011 → T012..T014.
- US1 e US2 são independentes; T016 depende de tudo.
