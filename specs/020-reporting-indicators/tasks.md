# Tasks: Indicadores agregados e exportação

**Input**: `specs/020-reporting-indicators/` (spec, plan, research, data-model, contracts/relatorios-api.md, quickstart)

**Tests**: obrigatórios (constituição VII): os testes de cada fase são escritos antes e vistos falhando.

**Formato**: `[ID] [P?] [Story] Descrição`. `[P]` = arquivos diferentes, sem dependência pendente.

## Phase 1: Setup

- [x] T001 Registrar D125 a D127 em `docs/adr/README.md` (R1 a R8; conferir o último número antes, a 019 pode registrar).
      `CLAUDE.md` e `.specify/feature.json` só se a 019 já tiver terminado (ficaram com a 019, ainda aberta)

## Phase 2: Foundational (bloqueia todas as histórias)

- [x] T002 [P] Testes dos formatos da trilha em `src/modules/audit/audit-metadata.schemas.spec.ts`: `REPORTING_VIEWED`
      (`SUMMARY` com datas, `MONTHLY` com 1 a 24) e `REPORTING_EXPORTED` (datas); texto, instante, campo extra e mês fora
      da faixa recusados
- [x] T003 Formatos em `src/modules/audit/audit-metadata.schemas.ts`
- [x] T004 [P] Testes unitários de `countCell` em `src/modules/reporting/count-cell.spec.ts` (0, 1, 2, 3, grandes) e do
      período em `src/modules/reporting/reporting-period.spec.ts` (padrão de 30 dias pelo relógio no fuso de São Paulo,
      dias do período, janela de meses na virada do ano)
- [x] T005 `src/modules/reporting/count-cell.ts` e `src/modules/reporting/reporting-period.ts`
- [x] T006 [P] Testes dos schemas de entrada em `src/modules/reporting/reporting.schemas.spec.ts`: `from`/`to` juntos,
      `from <= to`, até 366 dias, data inválida, `months` 1 a 24 com padrão 12, campo extra; mensagens sem eco
- [x] T007 `src/modules/reporting/reporting.schemas.ts` e `src/modules/reporting/reporting.responses.ts`
- [x] T008 Índices: `@Index` em `src/modules/reports/entities/report.entity.ts` e migration
      `src/database/migrations/1796800000000-ReportingIndexes.ts` (com `down()`, sem enum); aplicar com
      `npm run migration:run` e conferir `migration:generate` sem diferença
- [x] T009 Suporte e2e em `test/reporting/support.ts`: app com sessões reais e `REPORTS_CLOCK` controlado, denúncias
      preparadas direto no banco (recebimento, status, categoria, tipo, desfecho, prazo, encerramento, histórico),
      helpers das três rotas e da trilha
- [x] T010 Esqueleto do módulo: `src/modules/reporting/reporting.module.ts` (imports), controller com as três rotas e
      serviço vazio; limiar de cobertura em `vitest.config.coverage.ts`

**Checkpoint**: trilha, supressão, período, schemas, índices e suporte prontos.

## Phase 3: User Story 1 — resumo (P1) 🎯 MVP

- [x] T011 [US1] E2E em `test/reporting/summary.e2e-spec.ts`: contagens por status/categoria/tipo/desfecho com 0 e
      `"<3"`; virada do dia em São Paulo; medianas (2,5 h com 4; nula com amostra `"<3"`); vencidas (aberta com prazo
      passado sim, aguardando e encerrada não); expurgada conta; categoria desativada com e sem denúncia; período padrão;
      400 sem eco; 403 para Analista e Administrador com `ACCESS_DENIED`; 200 para os três perfis; uma entrada
      `REPORTING_VIEWED` com o período; `no-store`; resposta validada pelo schema
- [x] T012 [US1] `ReportingQueryService.summary` em `src/modules/reporting/reporting-query.service.ts` (GROUPING SETS,
      medianas por `LATERAL`, `REPEATABLE READ READ ONLY`, trilha) e rota `summary` em `reporting.controller.ts` com
      `ApiOkResponse` e `ApiErrors`

**Checkpoint**: resumo entregue (MVP).

## Phase 4: User Story 2 — série mensal (P2)

- [x] T013 [US2] E2E em `test/reporting/monthly.e2e-spec.ts`: `months=3` com os 3 meses em ordem; virada do mês em São
      Paulo; recebidas e encerradas com supressão; padrão 12; 400 fora de 1 a 24; 403; `REPORTING_VIEWED` com `months`
- [x] T014 [US2] `ReportingQueryService.monthly` e rota `monthly`

## Phase 5: User Story 3 — exportação CSV (P3)

- [x] T015 [P] [US3] Testes unitários em `src/modules/reporting/csv.spec.ts`: aspas, vírgula, quebra de linha, espaço
      nas pontas, neutralização de `=`, `+`, `-`, `@`, `\t`, `\r`, BOM e CRLF
- [x] T016 [US3] `src/modules/reporting/csv.ts`
- [x] T017 [US3] E2E em `test/reporting/export.e2e-spec.ts`: cabeçalhos HTTP (tipo, anexo com nome, `nosniff`,
      `no-store`), BOM, cabeçalho, linhas por dia (totais sempre, grupos só com denúncia), `"<3"`, categoria `=HYPERLINK`
      neutralizada, nenhuma célula começando com caractere de fórmula; 400; 403; `REPORTING_EXPORTED` com o período
- [x] T018 [US3] `ReportingQueryService.exportCsv` e rota `export.csv` (`StreamableFile`, `ApiProduces`/`ApiOkResponse`
      com `text/csv`)

## Phase 6: Polish e transversais

- [x] T019 [P] E2E de não vazamento em `test/reporting/no-leak.e2e-spec.ts`: nenhuma resposta nem a trilha contém ids,
      protocolos ou o relato (`XQZ`); plano da consulta do período usa os índices novos (`EXPLAIN`) e não lê `bytea`
- [x] T020 [P] Contrato em `test/openapi/reporting-contract.e2e-spec.ts`: respostas reais (200, 400, 403) batem com o
      `openapi/admin.json`; `text/csv` declarado
- [x] T021 Documentação: `AGENTS.md` (regra dos indicadores), backlog `docs/tarefas/15-reporting.md` (critérios
      marcados), contrato final; `npm run openapi:export` e commit só do `openapi/` desta feature
- [x] T022 Checagens no container, uma por vez: `format:check`, `lint`, `typecheck`, `test`, `test:e2e` (trava),
      `test:timing` (trava), `build`, `openapi:export`

## Dependências

- Phase 2 antes de tudo; US1 antes de US2 e US3 (mesmo serviço e controller); US2 e US3 independentes entre si.
- T002 → T003; T004 → T005; T006 → T007; T015 → T016; cada e2e antes da implementação da sua história.

## Achados do analyze (2026-11-29)

| Id  | Severidade | Achado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Correção                                                                                                             |
| --- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| F1  | Alta       | Diferenciação anula a supressão: o resumo aceita qualquer período em dias, então `[d1, d10]` menos `[d1, d9]` dá as contagens exatas do dia 10 por status, categoria, tipo e desfecho. Num dia com uma denúncia só, isso revela o cruzamento categoria × tipo × desfecho dela — o caso que a REPT-01 quer evitar. Gestora e DPO já leem as denúncias na caixa; o Auditor não, mas vê o instante de `REPORT_CREATED` na trilha e passaria a ligar esse instante à categoria e ao tipo. PS-006 da spec não se sustenta | **Pendente de decisão do usuário** (parada pedida para achado ALTO)                                                  |
| F2  | Baixa      | FR-003 não dizia que `from` e `to` vêm juntos (só a Clarification)                                                                                                                                                                                                                                                                                                                                                                                                                                                   | FR-003 e o cenário 7 da US1 corrigidos                                                                               |
| F3  | Baixa      | "Percentual dentro do SLA" da BRPT-02 sem dado gravado que o sustente                                                                                                                                                                                                                                                                                                                                                                                                                                                | Confirmado pelo usuário: fora por ora; tarefa futura no backlog 15 (gravar o cumprimento do prazo em cada transição) |
| F4  | Baixa      | Cobertura: FR-001..003 → T011–T012; FR-004 → T013–T014; FR-005..006 → T015–T018; FR-007..008 → T002–T003, T011, T013, T017; FR-009 → T011; FR-010 → T020; PS-001..006 → T011, T017, T019                                                                                                                                                                                                                                                                                                                             | —                                                                                                                    |

Decisões do usuário (2026-11-29): F1 opção A; percentual de SLA fora; zero sai 0; os três perfis veem os mesmos números, sem escopo por registro.

## Implementação (2026-11-29)

- `migration:run` no dev e `migration:generate` sem diferença; o teste `auth-stores.migration` desfazia no máximo 10
  migrations e a 020 é a 11ª depois da `AuthStores`: teto subido para 50 (exercita também o `down()` da
  `ReportingIndexes`).
- `ApiProduces('text/csv')` documentava os erros do CSV como `text/csv`; retirado (só o 200 declara `text/csv`).
