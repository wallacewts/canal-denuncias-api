# Implementation Plan: Retenção, expurgo e legal hold

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-28 | **Spec**:
[spec.md](spec.md)

**Input**: Feature specification from `specs/016-retention-purge/spec.md`

## Summary

RET-02 a RET-05 sobre o que já existe: `retention_until` (011, D83), `AttachmentsService.deleteAllForReport` (013,
D100), `IdentityVaultService.deleteAllForReport` (014, D107), `CaseTextCipher`, `ReportAccessService.resolve`,
`RetentionPolicy`, fila `maintenance` e job schedulers do BullMQ (D30, D112), `REPORTS_CLOCK`.

- **Expurgo** (`RetentionPurgeService`): seleção em lotes por keyset, três passos por denúncia (marcar início, storage,
  transação que apaga e zera, D113), trava consultiva por execução, `REPORT_SHREDDED` e `RETENTION_RUN`.
- **Legal hold** (`LegalHoldService`, `LegalHoldController`): `PUT`/`GET /reports/:id/legal-hold`, coluna e histórico com
  justificativa cifrada (D115); `legalHold` na caixa e no detalhe.
- **Próximos expurgos** (`UpcomingPurgesController`): `GET /retention/upcoming` (D116).
- **Limpeza** (`RetentionCleanupService`): sessões vencidas e pedidos expirados (D117).
- **Agendamento e CLI**: `RetentionScheduler` (dois job schedulers), `RetentionProcessor` (`concurrency: 1`) e comando
  `retention-run` pela fila (D114).
- **Banco**: migration `RetentionPurge` (colunas, tabela, CHECKs, índice; D118); acompanhamento com hash fictício para
  expurgada.

## Technical Context

**Language/Version**: TypeScript em Node.js 26 (ESM), NestJS 12

**Primary Dependencies**: as existentes — TypeORM 1.x, zod 4, `@nestjs/bullmq`/`bullmq` 6, `ioredis`, `nest-commander`,
`@aws-sdk/client-s3` (pelo `StorageService`), `@nestjs/authorization`. **Nenhuma dependência nova.**

**Storage**: Postgres (migration nova: 2 colunas, 1 tabela, 3 CHECKs, 1 índice parcial); S3 (remoção pelos objetos já
existentes); Redis (jobs e agendamentos da fila `maintenance`).

**Testing**: Vitest. Unitários: seleção e passos do expurgo com dublês (ordem storage → transação, falha conta e segue),
agendador (cron, `off`, Redis fora), schemas (corpo do hold, `days`), formatos da trilha, paginação generalizada. E2E com
Postgres, Redis, Vault (AppRole da API) e S3 reais, sessões reais: expurgo completo (nada decifrável, objetos sumidos,
estatística mantida, cadeia íntegra, 401 no acompanhamento, 410 no detalhe), repetição depois de falha no meio,
concorrência (duas execuções), hold (permissões, 404/410/409, idempotência, histórico, trilha), lista (filtro, escopo,
ordem, cursor, 400), limpeza, CLI pela fila, não vazamento (`XQZ`).

**Target Platform**: container Linux, on-premise.

**Project Type**: web-service (API NestJS).

**Performance Goals**: o expurgo processa lotes de 50 sem carregar tudo; nenhuma latência a mais nas rotas existentes
além de uma coluna na caixa e no detalhe.

**Constraints**:

- Nada de conteúdo, justificativa ou chave em log, erro, fila ou trilha.
- Vault só fora de transação (justificativa do hold cifrada antes; o expurgo não chama o Vault).
- Stack de dev compartilhado com outro agente (TRV-13 em `case-management`, `auth`, `catalog`, `openapi/`, backlog 00):
  travas de e2e e git, commits com caminhos explícitos, releitura antes de editar `AGENTS.md`, `README.md`, ADR, backlog
  14, `app.module.ts`, `env.schema.ts`, `test-env.ts`, `queue.module.ts`, `entities.ts`; nenhuma edição em
  `case-management` (só importa o `CaseTextCipher`); no `openapi:export`, só os hunks desta feature.

**Scale/Scope**: 1 módulo preenchido (`retention`), 3 rotas novas, 1 campo novo na caixa/detalhe, 1 comando, 2 jobs,
1 migration, 2 ações de trilha novas, 4 user stories.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] **I. Anonimato**: o expurgo apaga a identificação e o hash da chave; o acompanhamento responde o mesmo 401 com o
      mesmo custo (hash fictício); nenhuma rota pública nova.
- [x] **II. Minimização**: restam só dados estatísticos; limpeza de sessões vencidas; logs, fila e trilha só com ids,
      contagens, códigos e datas; a lista não traz conteúdo.
- [x] **III. Criptografia**: destruição da DEK protegida da denúncia e da identificação (crypto-shredding); justificativa
      do hold com a DEK da denúncia e AAD pelo id, cifrada antes da transação; campo novo em `ENCRYPTED_FIELDS`.
- [x] **IV. Acesso mínimo**: só o DPO (`retention.manage`); `resolve` antes de tudo nas rotas por id; lista com
      `scopePredicateSql` no `WHERE`; bloqueio por conflito nega.
- [x] **V. Auditoria**: `REPORT_SHREDDED` e `LEGAL_HOLD_CHANGED` na transação; `RETENTION_RUN`/`RETENTION_CLEANUP_RUN`
      por execução; `LEGAL_HOLD_VIEWED` antes da resposta; a trilha nunca é alterada (cadeia verificada no teste).
- [x] **VI. Banco**: CHECKs para expurgada sem conteúdo, expurgo sem hold e marcador só em expurgada; atualizações
      condicionadas com conferência de linhas; migration com `down()` e sem enums duplicados.
- [x] **VII. Testes primeiro**: não decifrável, hold impede, permissões, idempotência, concorrência, não vazamento e
      acompanhamento escritos antes e vistos falhando.
- [x] **VIII. Qualidade**: nenhuma dependência nova (`@nestjs/schedule`/`@nestjs/locks` descartados pela D30); lint,
      tipos, testes, e2e, timing, build e `openapi:export`.
- [x] **IX. Simplicidade**: sem expurgo antecipado, sem e-mail de expurgo, sem tela; D113 a D118 no ADR antes do código.

Re-check depois do design: sem violações; nada em Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/016-retention-purge/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/retencao-api.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/database/migrations/<ts>-RetentionPurge.ts
src/database/entities.ts                          # ReportLegalHoldEvent
src/config/env.schema.ts                          # RETENTION_PURGE_CRON, RETENTION_CLEANUP_CRON
src/common/pagination/cursor-due.ts               # paginateByDue com a coluna como parâmetro
src/modules/reports/entities/report.entity.ts     # legalHold, shreddingStartedAt, CHECKs, índice
src/modules/reports/reports-query.service.ts      # legalHold na caixa e no detalhe
src/modules/reports/reports.responses.ts          # legalHold no schema
src/modules/crypto/encryption-context.ts          # report_legal_hold_events.justification_enc
src/modules/audit/audit-action.enum.ts            # LEGAL_HOLD_VIEWED, RETENTION_CLEANUP_RUN
src/modules/audit/audit-metadata.schemas.ts       # formatos das 5 ações
src/modules/public-tracking/tracking-access.service.ts  # hash fictício para expurgada
src/modules/retention/
├── retention.module.ts
├── retention-policy.ts                           # (existente)
├── entities/report-legal-hold-event.entity.ts
├── retention-jobs.ts                             # nomes dos jobs e ids dos agendamentos
├── retention-lock.ts                             # trava consultiva por rotina
├── retention-purge.service.ts
├── retention-cleanup.service.ts
├── retention.processor.ts
├── retention.scheduler.ts
├── legal-hold.service.ts
├── legal-hold.controller.ts
├── upcoming-purges.controller.ts
├── retention.schemas.ts
└── retention.responses.ts
src/cli/retention-run.command.ts                  # + cli-commands.module.ts (QueueModule)
test/support/test-env.ts                          # crons off (FORCED)
test/retention/                                   # e2e
```

**Structure Decision**: tudo no módulo `retention`, já importado pelo `AppModule` e vazio; ele importa `AttachmentsModule`,
`IdentityVaultModule`, `CaseManagementModule` (só o `CaseTextCipher`), `AccessControlModule`, `AuditModule`,
`ReportsModule` e `QueueModule`. Ninguém importa o `RetentionModule` (sem ciclo).

## Complexity Tracking

Nenhuma violação.
