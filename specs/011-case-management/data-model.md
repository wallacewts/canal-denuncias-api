# Data Model: Gestão do caso pela equipe

Nenhuma tabela nova. A migration `CaseManagement` (research R9) muda `report_assignments`, `report_access_blocks` e
`reports`; o resto é projeção de leitura.

## `reports` (existe) — colunas gravadas pela gestão do caso

| Coluna            | Quem grava                                               | Regra                                                                                         |
| ----------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `status`          | transição (CASE-01)                                      | só pela tabela de transições, `UPDATE … WHERE status = :de`                                   |
| `due_at`          | transição                                                | `computeDeadlines(to, now)`; nulo fora de RECEIVED/IN_TRIAGE/UNDER_INVESTIGATION (CHECK novo) |
| `reply_due_at`    | transição                                                | só em AWAITING_REPORTER (CHECK D78)                                                           |
| `outcome`         | transição para CONCLUDED                                 | obrigatório em CONCLUDED (CHECK D78), mantido em ARCHIVED                                     |
| `closed_at`       | transição para CONCLUDED/INVALID                         | presente se, e somente se, encerrada (CHECK novo); mantido ao arquivar                        |
| `retention_until` | transição para CONCLUDED/INVALID (RET-01)                | presente em toda encerrada (CHECK novo); nunca recalculado                                    |
| `priority`        | prioridade (CASE-04)                                     | só em denúncia aberta                                                                         |
| `assigned_to_id`  | atribuição (CASE-03) e bloqueio da responsável (CASE-05) | igual ao `user_id` da atribuição aberta (conferido em teste)                                  |

CHECKs novos:

- `CHK_reports_closed_at_when_closed`: `("status" IN ('CONCLUDED','INVALID','ARCHIVED')) = ("closed_at" IS NOT NULL)`
- `CHK_reports_retention_when_closed`: `"closed_at" IS NULL OR "retention_until" IS NOT NULL`
- `CHK_reports_due_at_open`: `"due_at" IS NULL OR "status" IN ('RECEIVED','IN_TRIAGE','UNDER_INVESTIGATION')`

Status abertos (para atribuição e prioridade): `RECEIVED`, `IN_TRIAGE`, `UNDER_INVESTIGATION`, `AWAITING_REPORTER`.

## `report_status_history` (existe) — sem mudança de schema

- Uma linha por transição: `from_status`, `to_status`, `outcome` (só em CONCLUDED), `actor_type` (`STAFF` com
  `actor_user_id`, ou `REPORTER` sem, CHECK existente), `justification_enc` (AAD
  `report_status_history.justification_enc:<id>`, id por `newRecordId()`), `created_at` = instante da transição.
- Fonte da linha do tempo da equipe (com justificativa) e do denunciante (feature 010, só status e data).

## `report_assignments` (existe) — muda

| Coluna           | Mudança | Regra                                                                                            |
| ---------------- | ------- | ------------------------------------------------------------------------------------------------ |
| `released_by_id` | nova    | FK `users`; `CHK_report_assignments_release`: `(released_at IS NULL) = (released_by_id IS NULL)` |
| índice           | novo    | `UQ_report_assignments_open`: único em `(report_id)` `WHERE released_at IS NULL`                 |

- Abertura: `user_id`, `assigned_by_id`, `assigned_at = now`. Encerramento (troca, retirada, bloqueio da responsável):
  `released_at = now`, `released_by_id` = quem age.

## `report_access_blocks` (existe) — muda

| Coluna / regra   | Mudança          | Regra                                                                                                   |
| ---------------- | ---------------- | ------------------------------------------------------------------------------------------------------- |
| `id`             | nova, PK         | UUID v7 gerado na aplicação antes de cifrar o motivo; PK composta antiga removida                       |
| `reason_enc`     | AAD muda         | `report_access_blocks.reason_enc:<id>` (um id; antes report.user); nulo só na autodeclaração sem motivo |
| `released_at`    | nova             | encerramento lógico (desbloqueio)                                                                       |
| `released_by_id` | nova, FK `users` | `CHK_report_access_blocks_release`: `(released_at IS NULL) = (released_by_id IS NULL)`                  |
| índice           | novo             | `UQ_report_access_blocks_active`: único em `(report_id, user_id)` `WHERE released_at IS NULL`           |

- Bloqueio ativo = `released_at IS NULL`. `FACTS_SQL` e `scopeReportsFor` (feature 007) passam a filtrar só os ativos.
- `created_by_id` = quem bloqueou (a própria pessoa na autodeclaração, `self = created_by_id = user_id`).

## `internal_notes` (existe) — sem mudança de schema

- `id` por `newRecordId()`, `author_id`, `body_enc` (AAD `internal_notes.body_enc:<id>`, texto 1–5.000), `created_at`.

## Projeções

- **`ReportCaseState`** e **`CaseTransition`**: ver `contracts/gestao-caso-api.md` e research R7.
- **`HistoryEvent`**: research R8; ordenado por `at` e, no empate, por tipo e id.
- **Elegíveis**: `{ id, name }` de `users` `ACTIVE` com `user_roles.role = 'ANALYST'`, sem bloqueio ativo na denúncia.

## Máquina de estados

Tabela de transições, habilidades e requisitos: research R1 (`report-state-machine.ts`). Efeito de cada transição
nas colunas da denúncia:

| Transição             | `due_at`            | `reply_due_at` | `closed_at` / `retention_until` | `outcome`   |
| --------------------- | ------------------- | -------------- | ------------------------------- | ----------- |
| → IN_TRIAGE           | now + triageHours   | nulo           | nulos                           | nulo        |
| → UNDER_INVESTIGATION | now + investigation | nulo           | nulos                           | nulo        |
| → AWAITING_REPORTER   | nulo (D23)          | now + reply    | nulos                           | nulo        |
| → INVALID             | nulo                | nulo           | now / now + invalidDays         | nulo        |
| → CONCLUDED           | nulo                | nulo           | now / now + dias do desfecho    | obrigatório |
| → ARCHIVED            | nulo                | nulo           | mantidos                        | mantido     |
