# Data Model: Catálogo

Nenhuma tabela nova. Uma migration de restrições (`CatalogConstraints`, research R6).

## `categories` (existente)

| Coluna        | Tipo         | Regras                                                                     |
| ------------- | ------------ | -------------------------------------------------------------------------- |
| `id`          | uuid v7      | PK                                                                         |
| `code`        | varchar(40)  | único; **novo** CHECK `^[A-Z][A-Z0-9_]{1,39}$`; **novo** gatilho: imutável |
| `name`        | varchar(80)  | obrigatório                                                                |
| `description` | varchar(500) | opcional                                                                   |
| `active`      | boolean      | padrão `true`; desativar tira da lista pública                             |
| `sort_order`  | int          | padrão 0; **novo** CHECK `>= 0`; ordem pública com desempate pelo código   |

Nunca excluída (`reports.category_id` é FK). Estados: ativa ⇄ inativa.

## `settings` (existente)

| Coluna          | Tipo        | Regras                                                              |
| --------------- | ----------- | ------------------------------------------------------------------- |
| `key`           | varchar(80) | PK; só chaves do catálogo de parâmetros (a API nunca cria chave)    |
| `value`         | jsonb       | **novo** CHECK número; **novo** CHECK `retention.*` entre 30 e 3650 |
| `updated_by_id` | uuid        | quem alterou por último                                             |
| `updated_at`    | timestamptz | quando                                                              |

## Catálogo de parâmetros (em código)

`SETTINGS_CATALOG[key] = { unit: 'HOURS' | 'DAYS' | 'MINUTES', min, max, edit: 'sla' | 'retention' }` (valores na
research R2). `edit` é o método da `SettingsPolicy` (código `settings.sla` ou `retention.manage`).

## Snapshot e prazos (em código)

- `SettingsSnapshot`: todas as chaves com o valor validado; `SlaSettings` é o recorte usado pelo cálculo
  (`triageHours`, `investigationDays`, `replyDeadlineDays`).
- `Deadlines = { dueAt: Date | null, reporterReplyDueAt: Date | null }`, derivado de `status`, `since` e
  `SlaSettings` (research R8).

## Trilha (metadata por ação)

| Ação               | `resourceType` | `resourceId` | Metadata                                                               |
| ------------------ | -------------- | ------------ | ---------------------------------------------------------------------- |
| `CATEGORY_CREATED` | `category`     | id           | nenhuma                                                                |
| `CATEGORY_UPDATED` | `category`     | id           | `{ fields: ('name'\|'description'\|'sortOrder'\|'active')[], active }` |
| `SETTING_UPDATED`  | `setting`      | a chave      | `{ key: <chave do catálogo>, before: int, after: int }`                |
| `ACCESS_DENIED`    | (da política)  | —            | ganha `codes` (lista do catálogo) para método com mais de um código    |
