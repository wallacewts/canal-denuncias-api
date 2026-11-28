# Contrato: catálogo (CAT-01 a CAT-03 e CAT-05)

Erros no formato `ApiError` (D56), sem ecoar valores recebidos. Área administrativa: sessão com MFA verificado (401
sem ela); sem a habilidade, 403 com `ACCESS_DENIED`.

## Pública

### `GET /api/public/v1/categories`

- 200, `Cache-Control: public, max-age=60` (a única resposta pública com cache), sem cookie, sem query nem parâmetro.
- Corpo: lista simples, só categorias ativas, na ordem de `sort_order` (desempate pelo código):

```json
[{ "code": "DATA_LEAK", "name": "Vazamento de dados", "description": "Dados da empresa…" }]
```

- `description` sempre presente, `null` quando vazia. Nenhum outro campo. Lista vazia = `[]`.
- Compatível com o simulador e o `toCategories` do portal (`canal-denuncias-web`, feature 002); os códigos reais
  substituem os `SIMULADA_*`.

## Administrativa — categorias (`categories.manage`, ADMIN)

```text
Category = { id: uuid, code: string, name: string, description: string | null, active: boolean, sortOrder: int }
```

| Método e caminho        | Corpo                                                                                 | Sucesso          | Erros                                    |
| ----------------------- | ------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------- |
| `GET /categories`       | —                                                                                     | 200 `Category[]` | 401, 403                                 |
| `POST /categories`      | `{ code (^[A-Z][A-Z0-9_]{1,39}$), name (1–80), description? (≤500), sortOrder (≥0) }` | 201 `Category`   | 400, 401, 403, 409 `CATEGORY_CODE_TAKEN` |
| `PATCH /categories/:id` | `{ name?, description? (texto ou null), sortOrder?, active? }`, ao menos um           | 200 `Category`   | 400 (inclusive `code`), 401, 403, 404    |

## Administrativa — categorias para os filtros da equipe (`reports.list`; CAT-05, D92)

`GET /api/admin/v1/report-categories` — `@Can(CatalogPolicy, 'listForReports')`: Gestora, Analista e DPO.

```text
ReportCategory = { id: uuid, code: string, name: string, active: boolean }
```

- 200 `ReportCategory[]`: todas as categorias, inclusive as desativadas (denúncias antigas ainda as usam), na ordem de
  `sort_order` (desempate pelo código). Sem descrição, ordem nem outros campos de gestão. Sem paginação e sem trilha.
- 401 sem sessão; 403 sem `reports.list` (Administrador, Auditor), com `ACCESS_DENIED` (`code: reports.list`, tipo
  `category`).
- O `id` é o valor do filtro `categoryId` da caixa (`GET /api/admin/v1/reports`).

## Administrativa — parâmetros (`settings.sla` ou `retention.manage`)

```text
Setting = { key: SettingKey, value: int, unit: 'HOURS' | 'DAYS' | 'MINUTES', min: int, max: int,
            editable: boolean, updatedAt: string }
```

| Método e caminho     | Corpo            | Sucesso         | Erros                                                                                           |
| -------------------- | ---------------- | --------------- | ----------------------------------------------------------------------------------------------- |
| `GET /settings`      | —                | 200 `Setting[]` | 401, 403 (sem nenhuma das duas habilidades)                                                     |
| `PUT /settings/:key` | `{ value: int }` | 200 `Setting`   | 400 (valor fora do tipo/limite), 401, 403 (chave de outro perfil), 404 (chave fora do catálogo) |

- `editable`: a pessoa tem a habilidade da chave (`sla.*`, `reporter.*`, `identityReveal.*` → `settings.sla`;
  `retention.*` → `retention.manage`).
- Mesmo valor: 200 sem escrita e sem trilha. Mudança de retenção só vale para encerramentos futuros (FR-016).

## Interno (para reports, case-management e retention)

```ts
SettingsService.get(key: SettingKey): Promise<number>
SettingsService.snapshot(): Promise<SettingsSnapshot>
computeDeadlines({ status, since, settings: SlaSettings }): { dueAt: Date | null; reporterReplyDueAt: Date | null }
```
