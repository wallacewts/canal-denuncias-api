# Tasks: Retenção, expurgo e legal hold

**Input**: `specs/016-retention-purge/` (spec, plan, research, data-model, contracts/retencao-api.md, quickstart)

**Tests**: obrigatórios (constituição VII): os testes de cada fase são escritos antes e vistos falhando.

**Formato**: `[ID] [P?] [Story] Descrição`. `[P]` = arquivos diferentes, sem dependência pendente.

## Phase 1: Setup

- [x] T001 Registrar D113 a D118 em `docs/adr/README.md` (R1 a R6; conferir o último número antes) e apontar
      `CLAUDE.md` e `.specify/feature.json` para a 016

## Phase 2: Foundational (bloqueia todas as histórias)

- [x] T002 [P] Testes do ambiente em `src/config/env.schema.spec.ts`: `RETENTION_PURGE_CRON` e `RETENTION_CLEANUP_CRON`
      com padrão, cron de 5 campos ou `off`
- [x] T003 Variáveis em `src/config/env.schema.ts` e `.env.example`; forçar as duas em `off` em `test/support/test-env.ts`
- [x] T004 [P] Testes dos formatos da trilha em `src/modules/audit/audit-metadata.schemas.spec.ts` e do catálogo em
      `audit-action.enum.spec.ts`: `REPORT_SHREDDED`, `RETENTION_RUN`, `LEGAL_HOLD_CHANGED`, `LEGAL_HOLD_VIEWED`,
      `RETENTION_CLEANUP_RUN` só com inteiros/booleano; texto recusado
- [x] T005 Ações novas e formatos em `src/modules/audit/audit-action.enum.ts` e `audit-metadata.schemas.ts`
- [x] T006 [P] E2E das restrições em `test/retention/constraints.e2e-spec.ts`: marcador só em expurgada, expurgo iniciado
      sem hold e com `retention_until`, migration com `down()` revertendo (D118)
- [x] T007 Entidades (`Report`: `legalHold`, `shreddingStartedAt`, CHECKs, índice parcial; `ReportLegalHoldEvent` em
      `src/modules/retention/entities/`) em `src/database/entities.ts`, campo em `ENCRYPTED_FIELDS`
      (`src/modules/crypto/encryption-context.ts`) e migration `src/database/migrations/<ts>-RetentionPurge.ts` (sem
      enums duplicados; `migration:generate` sem diferença); aplicar com `npm run dev:migrate`
- [x] T008 [P] Teste unitário de `paginateByDue` com outra coluna em `src/common/pagination/cursor-due.spec.ts`
- [x] T009 `paginateByDue` com a coluna como parâmetro em `src/common/pagination/cursor-due.ts` (caixa inalterada)
- [x] T010 Suporte e2e em `test/retention/support.ts`: app dos anexos com relógio das denúncias, denúncia encerrada e
      vencida com mensagens, notas, anexos reais, bloqueio, identificação e pedido; helpers de hold e de execução

**Checkpoint**: migration aplicada, catálogo da trilha e paginação prontos.

## Phase 3: User Story 1 — expurgo (P1) 🎯 MVP

- [x] T011 [P] [US1] Testes unitários em `src/modules/retention/retention-purge.service.spec.ts`: ordem início → storage →
      transação; falha do storage conta em `failed` e segue para a próxima; denúncia pulada quando o início não pega
      linha; `RETENTION_RUN` com os totais; trava ocupada → `skipped` sem trilha; log sem conteúdo
- [x] T012 [P] [US1] E2E em `test/retention/purge.e2e-spec.ts`: nada decifrável (linhas apagadas, relato/DEK nulos,
      marcador, justificativas nulas, objetos sumidos), estatística mantida (categoria, tipo, datas, status, desfecho,
      contagem por categoria igual), `REPORT_SHREDDED` com contagens e `RETENTION_RUN`, cadeia íntegra
      (`AuditVerifierService`), detalhe 410, acompanhamento 401 (credencial aberta antes também), prazo futuro intacto
- [x] T013 [P] [US1] E2E em `test/retention/purge-resilience.e2e-spec.ts`: storage falhando numa denúncia (as outras
      seguem; a que falhou fica e é expurgada na próxima), retomada depois de início sem fim, duas execuções
      simultâneas → um `REPORT_SHREDDED` por denúncia
- [x] T014 [US1] `retention-lock.ts`, `retention-jobs.ts` e `retention-purge.service.ts` em `src/modules/retention/`
      (seleção keyset em lotes de 50, três passos, `REPORT_SHREDDED`, `RETENTION_RUN` em `runAsSystem`)
- [x] T015 [US1] Hash fictício para expurgada em `src/modules/public-tracking/tracking-access.service.ts`
- [x] T016 [P] [US1] Testes do agendador em `src/modules/retention/retention.scheduler.spec.ts` (dois agendamentos, `tz`,
      `off` remove, Redis fora só loga, bootstrap não espera)
- [x] T017 [US1] `retention.scheduler.ts`, `retention.processor.ts` (`concurrency: 1`, `systemJob`) e
      `retention.module.ts` (imports dos módulos donos)
- [x] T018 [US1] E2E da CLI em `test/cli/retention-run.e2e-spec.ts` e comando `src/cli/retention-run.command.ts`
      (enfileira com `attempts: 1`, espera, JSON, códigos 0/1) registrado em `src/cli/cli-commands.module.ts` com o
      `QueueModule`; `test/cli/cli-module.e2e-spec.ts` continua montando a CLI

**Checkpoint**: expurgo completo, idempotente, agendado e manual.

## Phase 4: User Story 2 — legal hold (P1)

- [x] T019 [P] [US2] Testes do schema em `src/modules/retention/retention.schemas.spec.ts` (corpo do hold: booleano,
      justificativa 1..2.000 não em branco, campo extra 400; `days` 1..365)
- [x] T020 [P] [US2] E2E em `test/retention/legal-hold.e2e-spec.ts`: DPO liga e desliga (evento cifrado com a AAD,
      `LEGAL_HOLD_CHANGED`), mesmo estado sem gravar, Gestora/Analista/Admin/Auditor 403, DPO bloqueado 404, expurgada
      410, expurgo iniciado 409 `REPORT_SHREDDING`, hold impede o expurgo e retirado volta a expurgar, histórico só do
      DPO com `LEGAL_HOLD_VIEWED`, `legalHold` na caixa e no detalhe
- [x] T021 [US2] `retention.schemas.ts`, `retention.responses.ts`, `legal-hold.service.ts` e `legal-hold.controller.ts`
      em `src/modules/retention/`
- [x] T022 [US2] `legalHold` em `src/modules/reports/reports-query.service.ts` e `reports.responses.ts`

**Checkpoint**: hold com permissões, histórico e selo.

## Phase 5: User Story 3 — próximos expurgos (P2)

- [x] T023 [P] [US3] E2E em `test/retention/upcoming.e2e-spec.ts`: janela de `days`, vencidas no topo, hold marcado,
      expurgada e bloqueada fora, ordem e cursor, 403 para outros perfis, 400 sem eco, sem trilha
- [x] T024 [US3] `upcoming-purges.controller.ts` (e consulta no serviço) em `src/modules/retention/`

## Phase 6: User Story 4 — limpeza auxiliar (P3)

- [x] T025 [P] [US4] E2E em `test/retention/cleanup.e2e-spec.ts`: sessão de 31 dias apagada e de 10 dias mantida,
      aprovado vencido vira `EXPIRED` e os outros não, `RETENTION_CLEANUP_RUN` com as quantidades
- [x] T026 [US4] `retention-cleanup.service.ts` em `src/modules/retention/` e job no processador

## Phase 7: Polish

- [x] T027 [P] E2E de não vazamento em `test/retention/no-leak.e2e-spec.ts`: logs capturados, erros, payloads da fila e
      metadata da trilha sem `XQZ` nem justificativa durante expurgo, hold e lista
- [x] T028 `npm run openapi:export` e commit só dos hunks desta feature em `openapi/`
- [x] T029 Regras no `AGENTS.md`, variáveis e operação no `README.md` (inclui o risco dos backups, D26, para o RIPD) e
      critérios marcados em `docs/tarefas/14-retention.md`
- [x] T030 Checagens separadas: lint, typecheck, test, test:e2e (trava), test:timing (isolado, trava), build,
      openapi:export

## Dependências

- Phase 2 bloqueia todas as histórias. US1 antes de US2 (o teste "hold impede o expurgo" usa o serviço de expurgo).
  US3 e US4 dependem só da Phase 2 (e do processador da US1 para a limpeza agendada).
- Paralelo: T002/T004/T006/T008; dentro de cada história, os testes `[P]`.

## Estratégia

MVP = Phases 1–3 (expurgo). Em seguida hold (antes de ligar em produção), lista e limpeza.

## Achados do analyze (2026-11-28)

| Id  | Severidade | Achado                                                                                                                                                                         | Correção                                                                                                                                                                                                                                                                                            |
| --- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Alta       | O CHECK "expurgada sem relato e sem DEK" quebraria ~20 suítes que simulam a expurgada só com `shredded_at`                                                                     | Primeiro retirado do plano sem consultar (erro de processo: achado ALTO pedia parada); o usuário decidiu manter: migration `RetentionShreddedCheck`, fábrica `markShredded` em `test/support/factories.ts`, ~20 suítes trocadas, teste em `test/retention/constraints.e2e-spec.ts`, D118 atualizada |
| F2  | Média      | O stack de dev roda a API em watch: os agendamentos entram no Redis de dev (prefixo `bull`) e o expurgo rodaria às 03:00 no banco de dev                                       | Documentar no README (T029); `RETENTION_*_CRON=off` desliga                                                                                                                                                                                                                                         |
| F3  | Baixa      | O acompanhamento muda para expurgada (hash fictício); o `test:timing` já cobre a recusa por expurgada                                                                          | Rodar o `test:timing` isolado (T030)                                                                                                                                                                                                                                                                |
| F4  | Baixa      | Cobertura: todos os FR têm tarefa (FR-001..006 → T011–T017; FR-007 → T018; FR-008..010 → T019–T022; FR-011 → T023–T024; FR-012 → T025–T026; FR-013 → T027; FR-014 → T006–T007) | —                                                                                                                                                                                                                                                                                                   |

Sem achado crítico. F1 foi decidido pelo usuário: manter o CHECK.
