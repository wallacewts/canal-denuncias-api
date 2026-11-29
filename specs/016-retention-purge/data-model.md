# Data Model: Retenção, expurgo e legal hold (feature 016)

Migration nova `RetentionPurge` (com `down()`), entidades atualizadas em `src/database/entities.ts`.

## `reports` (existente)

| Coluna                       | Tipo          | Regra                                                     |
| ---------------------------- | ------------- | --------------------------------------------------------- |
| `legal_hold`                 | `boolean`     | `NOT NULL DEFAULT false`; só o DPO muda (R3)              |
| `shredding_started_at`       | `timestamptz` | nulo até o passo 1 do expurgo; nunca volta a nulo (R1)    |
| `access_key_hash`            | `varchar`     | argon2id, ou `SHREDDED` só em expurgada                   |
| `content_enc`, `wrapped_dek` | `bytea`       | nulos em expurgada                                        |
| `shredded_at`                | `timestamptz` | preenchido no passo 3, na transação com `REPORT_SHREDDED` |

CHECKs:

- `CHK_reports_access_key_hash_argon2id` (substituído): `"access_key_hash" LIKE '$argon2id$%' OR ("shredded_at" IS NOT
NULL AND "access_key_hash" = 'SHREDDED')`.
- `CHK_reports_shredded_no_content` (novo, migration `RetentionShreddedCheck`): `"shredded_at" IS NULL OR
("content_enc" IS NULL AND "wrapped_dek" IS NULL)`.
- `CHK_reports_shredding_not_held` (novo): `"shredding_started_at" IS NULL OR ("legal_hold" = false AND
"retention_until" IS NOT NULL)`.

Índice: `IDX_reports_retention_pending` em `(retention_until, id) WHERE shredded_at IS NULL`.

Estados de retenção de uma denúncia encerrada: **retida** (`retention_until` no futuro) → **vencida**
(`retention_until <= agora`) → **em expurgo** (`shredding_started_at`) → **expurgada** (`shredded_at`). `legal_hold`
impede passar de vencida para em expurgo; em expurgo não aceita hold.

## `report_legal_hold_events` (nova)

| Coluna              | Tipo          | Regra                                                              |
| ------------------- | ------------- | ------------------------------------------------------------------ |
| `id`                | `uuid` PK     | UUID v7 gerado na aplicação (`newRecordId`, AAD)                   |
| `report_id`         | `uuid`        | FK `reports` `ON DELETE CASCADE`; índice `(report_id, created_at)` |
| `legal_hold`        | `boolean`     | novo estado (ligou = true)                                         |
| `actor_user_id`     | `uuid`        | FK `users`, quem mudou                                             |
| `justification_enc` | `bytea`       | `NOT NULL`, AAD `report_legal_hold_events.justification_enc:<id>`  |
| `created_at`        | `timestamptz` | `NOT NULL DEFAULT now()`; gravado com o relógio das denúncias      |

Apagada no expurgo (R1). `app_runtime`: SELECT, INSERT, DELETE (privilégios padrão do `app_migrator`).

## Apagado ou zerado no expurgo (R1)

| Tabela                                            | Ação                                               |
| ------------------------------------------------- | -------------------------------------------------- |
| `attachments`                                     | DELETE (objetos antes, no storage)                 |
| `messages`                                        | DELETE                                             |
| `internal_notes`                                  | DELETE                                             |
| `report_access_blocks`                            | DELETE                                             |
| `report_legal_hold_events`                        | DELETE                                             |
| `identity_reveal_requests`, `reporter_identities` | DELETE (`IdentityVaultService.deleteAllForReport`) |
| `report_status_history`                           | `justification_enc = NULL`                         |
| `reports`                                         | relato e DEK nulos, marcador, `shredded_at`        |

Mantidos: `reports` (protocolo, categoria, tipo, status, desfecho, prioridade, responsável, datas, `has_identity`),
`report_assignments`, `report_status_history` (sem justificativa), trilha.

## Limpeza auxiliar (R5)

- `sessions`: DELETE com `expires_at` ou `last_active_at` anterior a agora − 30 dias.
- `identity_reveal_requests`: `APPROVED` com `expires_at <= agora` → `EXPIRED`.

## Trilha (formatos novos)

| Ação                    | Recurso  | Metadata                                                     |
| ----------------------- | -------- | ------------------------------------------------------------ |
| `REPORT_SHREDDED`       | `report` | `{ attachments, messages, notes, revealRequests, identity }` |
| `RETENTION_RUN`         | `system` | `{ shredded, failed }`                                       |
| `LEGAL_HOLD_CHANGED`    | `report` | `{ legalHold }`                                              |
| `LEGAL_HOLD_VIEWED`     | `report` | `{ count }` (nova)                                           |
| `RETENTION_CLEANUP_RUN` | `system` | `{ sessionsDeleted, revealRequestsExpired }` (nova)          |

## Jobs (fila `maintenance`)

| Job                 | Payload | Agendamento                                    |
| ------------------- | ------- | ---------------------------------------------- |
| `retention-purge`   | `{}`    | `RETENTION_PURGE_CRON` (padrão `0 3 * * *`)    |
| `retention-cleanup` | `{}`    | `RETENTION_CLEANUP_CRON` (padrão `30 3 * * *`) |
