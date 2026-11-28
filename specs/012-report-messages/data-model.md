# Data Model: Mensagens entre denunciante e equipe

Nenhuma migration: tudo abaixo já existe no esquema inicial (`1795818449118-InitialSchema.ts`). O
`migration:generate` deve continuar sem diferença.

## `messages` (existe) — sem mudança de schema

| Coluna           | Tipo                    | Regra                                                                                          |
| ---------------- | ----------------------- | ---------------------------------------------------------------------------------------------- |
| `id`             | uuid (PK)               | `newRecordId()` antes da cifragem (a AAD `messages.body_enc:<id>` precisa dele)                |
| `report_id`      | uuid FK → `reports`     | `ON DELETE CASCADE`; índice `(report_id, created_at)`                                          |
| `author_type`    | `actor_type`            | CHECK `message_author_type`: só `REPORTER` ou `STAFF`                                          |
| `author_user_id` | uuid FK → `users`, nulo | CHECK `message_author_consistency`: presente se, e somente se, `STAFF`                         |
| `body_enc`       | bytea                   | `RecordCipher.sealText` com a DEK da denúncia; nunca texto em claro                            |
| `read_at`        | timestamptz, nulo       | primeira leitura pelo outro lado (equipe lê `REPORTER`; denunciante lê `STAFF`); nunca exposto |
| `created_at`     | timestamptz             | gravado pelo `REPORTS_CLOCK` (instante exato; o denunciante só vê a data)                      |

Regras da aplicação (com a denúncia travada, `lockReport`):

- denunciante só escreve se `reporterCanReply(toPublicStatus(status, outcome))` (aberta); equipe só se `isOpen(status)`;
  senão 409 `REPORT_CLOSED`;
- no máximo `REPORTER_MESSAGE_CAP` (500) mensagens `REPORTER` por denúncia; senão 409 `MESSAGE_LIMIT_REACHED`;
- mensagens não são editadas nem apagadas (somem com a denúncia no expurgo).

## `reports` (existe) — sem mudança de schema

A volta de `AWAITING_REPORTER → UNDER_INVESTIGATION` pelo denunciante grava, pelo `CaseTransitions.apply` (feature 011):
`status`, `due_at` recalculado do instante da resposta, `reply_due_at = NULL` (CHECK da D78), linha de histórico com
`actor_type = REPORTER` e `actor_user_id = NULL`.

## `report_status_history` (existe) — sem mudança de schema

Fonte da "última entrada em `UNDER_INVESTIGATION`" para a exigência da MSG-03 (`max(created_at)` com
`to_status = 'UNDER_INVESTIGATION'`, índice `(report_id, created_at)`).

## Redis (contadores do limite, sem schema)

| Chave                                                  | Valor            | TTL                 |
| ------------------------------------------------------ | ---------------- | ------------------- |
| `throttle:<prefixo>:report:<HMAC throttle-report(id)>` | contador inteiro | janela por denúncia |
| `throttle:<prefixo>:global`                            | contador inteiro | janela global       |

Prefixo `reporter-messages` em produção; aleatório nos testes. Nunca id da denúncia, protocolo, IP ou texto em claro.

## Projeções

- **`PublicMessage`**: `{ id: messagePublicId(id), author: REPORTER|TEAM, body, sentOn: toReporterDate(created_at) }`.
- **`StaffMessage`**: `{ id, author: { type: 'STAFF', user: { id, name } } | { type: 'REPORTER' }, body, createdAt (ISO
exato), read: read_at IS NOT NULL }`.
- **`CaseRow`/`ReportCaseState`** (feature 011, muda): `CaseRow.reporter_message: boolean` (fragmento SQL único);
  `CaseTransition.unmet` aceita `'REPORTER_MESSAGE'`.

## Máquina de estados (muda)

`UNDER_INVESTIGATION → AWAITING_REPORTER`: `preconditions: ['REPORTER_MESSAGE']` (antes: nenhuma). Demais regras sem
mudança; `AWAITING_REPORTER → UNDER_INVESTIGATION` continua `reporterAllowed`.
