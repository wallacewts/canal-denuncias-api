# Data Model: Denúncias — envio, listagem e detalhe

Nenhuma tabela nova. A feature passa a escrever e ler `reports` e a escrever o primeiro `report_status_history`, que
existem desde a migration inicial. Mudanças de schema só na migration `ReportsIntake` (research R8).

## `reports` (existente)

| Coluna            | Gravada no envio                                                   | Em claro? | Listagem              | Detalhe           |
| ----------------- | ------------------------------------------------------------------ | --------- | --------------------- | ----------------- |
| `id`              | `newRecordId()` (UUID v7) antes da cifragem                        | sim       | sim                   | sim               |
| `protocol`        | `DV-XXXXX-XXXXX` sorteado (R2); único; **CHECK de formato (novo)** | sim       | sim                   | sim               |
| `access_key_hash` | PHC argon2id da forma canônica (R1); **CHECK `$argon2id$` (novo)** | hash      | nunca                 | nunca             |
| `reporter_type`   | do corpo                                                           | sim       | sim                   | sim               |
| `category_id`     | categoria ativa do `categoryCode`                                  | sim       | sim (+ código e nome) | sim               |
| `status`          | `RECEIVED`                                                         | sim       | sim                   | sim               |
| `outcome`         | nulo                                                               | sim       | —                     | sim               |
| `priority`        | nulo (CASE-04 define)                                              | sim       | sim                   | sim               |
| `has_identity`    | `false` (identificação recusada até IDV-01)                        | sim       | —                     | sim               |
| `wrapped_dek`     | DEK embrulhada pela `report-kek` (texto do Vault em bytes)         | cifrada   | nunca                 | só para abrir     |
| `content_enc`     | `ReportContentV1` selado com AAD `reports.content_enc:<id>`        | cifrado   | nunca                 | decifrado         |
| `assigned_to_id`  | nulo (CASE-03 define)                                              | sim       | sim (+ nome)          | sim               |
| `received_at`     | instante do `REPORTS_CLOCK` (explícito, R3)                        | sim       | sim                   | sim               |
| `due_at`          | `computeDeadlines(RECEIVED, received_at, SLA vigente).dueAt`       | sim       | sim                   | sim               |
| `closed_at`       | nulo                                                               | sim       | —                     | sim               |
| `retention_until` | nulo (RET-01)                                                      | sim       | —                     | —                 |
| `shredded_at`     | nulo (RET-02)                                                      | sim       | —                     | (410 via resolve) |

**Novo nesta feature (migration `ReportsIntake`)**:

- `CHECK ("protocol" ~ '^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$')`
- `CHECK ("access_key_hash" LIKE '$argon2id$%')`
- índice `(due_at, id)` para a ordem padrão da caixa.

A entidade `Report` ganha os `@Check` correspondentes e o `@Index(['dueAt', 'id'])`; nada mais muda.

## `report_status_history` (existente)

Uma linha por envio: `report_id`, `from_status` nulo, `to_status` `RECEIVED`, `outcome` nulo, `actor_type` `REPORTER`,
`actor_user_id` nulo (o CHECK `status_history_actor_consistency` já garante), `justification_enc` nulo, `created_at` =
`received_at`.

## Relato — `ReportContentV1` (existente, `src/modules/reports/report-content.ts`)

Sem mudança no schema de armazenamento. O envio grava `{ v: 1, description, …opcionais presentes }`; `dataTypes`
vazio é omitido. O detalhe devolve o mesmo objeto sem `v`.

| Campo                                                      | Entrada (schema do envio, R5)                                     | Armazenamento (`ReportContentV1Schema`) |
| ---------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------- |
| `description`                                              | 100–10.000, não só espaços                                        | 1–10.000                                |
| `occurredOn`                                               | `AAAA-MM` ou `AAAA-MM-DD` de calendário real                      | regex                                   |
| `location`, `affectedSystems`, `howKnown`, `evidenceNotes` | 1–2.000, não só espaços                                           | até 2.000                               |
| `dataTypes`                                                | `PERSONAL`, `FINANCIAL`, `CREDENTIALS`, `OTHER`, sem repetição    | idem, até 4                             |
| `involved[]`                                               | até 20; `name`/`role` 1–200, não só espaços, ao menos um (Q1 = B) | até 20; até 200                         |

## Protocolo e chave (valores, não tabela)

| Valor          | Forma                                               | Onde existe                                                  |
| -------------- | --------------------------------------------------- | ------------------------------------------------------------ |
| Protocolo      | `DV-` + 2 × 5 Crockford (50 bits)                   | `reports.protocol`, resposta 201, comprovante do denunciante |
| Chave exibida  | 7 × 4 Crockford com hífen (28 caracteres, 140 bits) | só na resposta 201                                           |
| Forma canônica | maiúsculas, sem hífens e sem espaços                | só em memória, como entrada do argon2id (e da PUB-01)        |
| Hash           | `$argon2id$v=19$m=19456,t=2,p=1$<sal>$<hash>`       | `reports.access_key_hash`                                    |

## Trilha (`audit_logs`, existente)

| Ação                 | Recurso          | Ator                    | Metadata                                                                                        |
| -------------------- | ---------------- | ----------------------- | ----------------------------------------------------------------------------------------------- |
| `REPORT_CREATED`     | `REPORT`, id     | `REPORTER`, IP/UA nulos | nenhuma                                                                                         |
| `REPORT_LIST_VIEWED` | `REPORT`, sem id | `STAFF`                 | `filters: { status?, categoryId?, priority?, assignedToId?, assignedToMe?, overdue? }`, `count` |
| `REPORT_VIEWED`      | `REPORT`, id     | `STAFF`                 | nenhuma                                                                                         |
| `ACCESS_DENIED`      | `REPORT`, id     | `STAFF`                 | da feature 007 (`code`, `reason`)                                                               |

O schema de `REPORT_LIST_VIEWED` em `audit-metadata.schemas.ts` ganha `priority` (enum), `assignedToMe` (booleano) e
`overdue` (booleano).

## Estados

A feature só cria denúncias em `RECEIVED`. As transições seguintes são de CASE-02.
