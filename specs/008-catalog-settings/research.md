# Research: Catálogo — categorias, configurações e cálculo do SLA

Decisões técnicas da feature 008, conferidas no código das features 001 a 007 (interceptor de `no-store`, convenções
de rota, mapa de políticas, auditoria), no schema inicial (`categories`, `settings`), na migration `SeedCatalog` e no
contrato do front (`canal-denuncias-web/specs/002-report-submission-wizard/contracts/mock-api.md`, `toCategories` do
portal e a tela BADM-06), em 2026-11-28. As decisões novas viram linhas no `docs/adr/README.md` a partir do próximo
número livre (hoje D64), conferido na primeira tarefa. Nenhum ponto depende do usuário.

## R1. Cache público só na lista de categorias

O `NoStoreInterceptor` (TRV-07) força `Cache-Control: no-store` e `Pragma: no-cache` em toda resposta das duas áreas.
O CAT-01 e o simulador do front pedem `Cache-Control: public, max-age=60`.

**Decision**: decorador `PublicCache(seconds)` em `src/common/http/route-decorators.ts`, que grava um metadado lido
pelo `NoStoreInterceptor`: só numa rota `@PublicApi` e só em `GET`, o interceptor escreve `public, max-age=<s>` e não
escreve `Pragma`; em qualquer outra combinação (área administrativa, outro método), ignora o metadado e mantém
`no-store`. O descarte de `Set-Cookie` da área pública continua igual. Teste de convenção: a lista de rotas com cache
público é explícita (hoje só `GET /api/public/v1/categories`), e nenhuma rota administrativa responde com cache.

**Rationale**: a exceção fica num lugar só, visível no handler e conferida por teste; a resposta é igual para todos e
não depende de quem pede (sem cookie, sem identidade), então o cache não vaza nada.

**Alternatives considered**: `@Header('Cache-Control', …)` no handler (deixaria o `Pragma: no-cache` contraditório e
não teria trava contra uso na área administrativa); cache só no nginx (o simulador e o front esperam o cabeçalho da
API).

## R2. Catálogo de parâmetros

**Decision**: `src/modules/catalog/settings-catalog.ts`, catálogo fechado e tipado: para cada chave, unidade
(`HOURS`, `DAYS`, `MINUTES`), mínimo, máximo e a política/método que permite editar. Valores inteiros.

| Chave                           | Unidade | Mín. | Máx. | Edição                                          |
| ------------------------------- | ------- | ---- | ---- | ----------------------------------------------- |
| `sla.triageHours`               | HOURS   | 1    | 720  | `SettingsPolicy.sla` (`settings.sla`)           |
| `sla.investigationDays`         | DAYS    | 1    | 365  | idem                                            |
| `reporter.replyDeadlineDays`    | DAYS    | 1    | 180  | idem                                            |
| `identityReveal.windowMinutes`  | MINUTES | 5    | 1440 | idem                                            |
| `retention.invalidDays`         | DAYS    | 30   | 3650 | `SettingsPolicy.retention` (`retention.manage`) |
| `retention.unsubstantiatedDays` | DAYS    | 30   | 3650 | idem                                            |
| `retention.substantiatedDays`   | DAYS    | 30   | 3650 | idem                                            |

O tipo `SettingKey` e o schema zod de cada valor saem do catálogo; os padrões da `SeedCatalog` cabem nos limites
(teste).

**Rationale**: um lugar só para limites, unidade e permissão, usado pela validação da rota, pela leitura interna e
pela resposta da lista (a tela BADM-06 mostra unidade e limites).

## R3. Leitura tipada com cache (FR-012, FR-013)

**Decision**: `SettingsService` (`src/modules/catalog/settings.service.ts`), exportado pelo `CatalogModule`:

- `get<K extends SettingKey>(key): Promise<number>` e `snapshot(): Promise<SettingsSnapshot>` (todas as chaves, para o
  cálculo do SLA receber de uma vez).
- Cache em memória de todas as chaves, carregado numa consulta, com validade de 30 s; a alteração feita nesta
  instância invalida o cache na hora. Em outra instância, o valor novo aparece em no máximo 30 s (FR-013 pede ≤ 60 s).
- Cada valor carregado é validado pelo schema do catálogo; chave ausente ou valor inválido no banco lança erro com
  código (`SETTING_INVALID`), nunca um padrão inventado. A carga roda também na inicialização do módulo (falha cedo).
- Relógio injetável para o teste da validade (o mesmo padrão do `AUTH_CLOCK`, sem acoplar ao de sessão).

**Alternatives considered**: invalidação entre instâncias por Redis pub/sub (infraestrutura e código a mais para um
dado que muda raramente; a validade curta atende o requisito); sem cache (uma consulta a cada cálculo de SLA).

## R4. Rotas de parâmetros e permissão por chave

**Decision**:

- `GET /api/admin/v1/settings`: `@Can(SettingsPolicy, 'view')`, novo método = tem `settings.sla` **ou**
  `retention.manage`. Resposta: lista com `key`, `value`, `unit`, `min`, `max`, `editable` (pela habilidade da chave),
  `updatedAt`.
- `PUT /api/admin/v1/settings/:key` com corpo `{ value }`: `@Can(SettingsPolicy, 'view')` na rota; no serviço, chave
  fora do catálogo → 404 (o parâmetro de caminho é validado só no formato, para responder 404 e não 400); depois
  `authorize(SettingsPolicy, catalog[key].ability, user)` → 403 com `ACCESS_DENIED` (`SettingsPolicy`, `sla` ou
  `retention`, código da chave); só então o valor é validado pelo schema da chave (400 sem eco).
- Mapa de políticas (D61): o método `view` não tem um código único. O `policy-abilities.ts` passa a aceitar uma lista
  de códigos por método (`view: ['settings.sla', 'retention.manage']`); numa negação de método com mais de um código, o
  assinante grava `codes` (lista, enum do catálogo) em vez de `code`. Schema de `ACCESS_DENIED` ganha `codes`
  (opcional, até 12 códigos do catálogo).

**Rationale**: nenhuma habilidade nova no catálogo (o `GET /me` e o front não mudam); a negação na trilha continua
dizendo quais habilidades bastariam.

**Alternatives considered**: habilidade nova `settings.read` (aditiva pela D55, mas muda o enum do `GET /me` que o
front gerou e exige linha nova na matriz do ACL-01); registrar `view` como `settings.sla` (impreciso para o DPO).

## R5. Alteração atômica, com o valor anterior

**Decision**: uma instrução, dentro da transação da auditoria:
`UPDATE settings SET value = $2, updated_by_id = $3, updated_at = now() WHERE key = $1 AND value <> $2 RETURNING
old.value AS before` — o `RETURNING OLD` é do PostgreSQL 18. `affected = 0` com a chave existente = mesmo valor (sem
escrita e sem trilha, FR-014). `SETTING_UPDATED` com `{ key, before, after }` na mesma transação; o cache local é
invalidado depois do commit. Duas alterações simultâneas: cada uma vê o `before` que de fato substituiu.

**Rationale**: sem ler-e-depois-salvar (princípio VI) e sem corrida no valor anterior da trilha.

## R6. Restrições no banco (princípio VI)

**Decision**: migration à mão `CatalogConstraints`, com `down()`:

- `categories`: `CHECK (code ~ '^[A-Z][A-Z0-9_]{1,39}$')`, `CHECK (sort_order >= 0)` e um gatilho que recusa `UPDATE`
  de `code` (imutável também contra SQL direto); as 3 categorias da `SeedCatalog` passam.
- `settings`: um CHECK de tipo (`jsonb_typeof(value) = 'number'`) e um de retenção que só converte o valor depois de
  confirmar que é número — `key NOT LIKE 'retention.%'` ou (`jsonb_typeof(value) = 'number'` e o valor entre 30 e 3650) —, para que um texto numa chave de retenção seja violação de CHECK (409), nunca erro de conversão (500). É o
  limite que protege contra expurgo quase imediato também no banco (M1 do analyze).
- Violação de unicidade do código vira 409 `CATEGORY_CODE_TAKEN`; violação de CHECK vira 409 genérico (nunca 500).

**Alternatives considered**: só validação na aplicação (contra o princípio VI para a regra que decide expurgo).

## R7. Categorias

**Decision**:

- Pública: `CategoriesPublicController` (`@PublicApi('categories')`, `GET`, `@PublicCache(60)`): `SELECT code, name,
description FROM categories WHERE active ORDER BY sort_order, code`. Resposta: lista simples, `description` sempre
  presente (`null` quando vazia) — o formato do `toCategories` do portal.
- Administrativa: `CategoriesAdminController` (`@AdminApi('categories')`, `@Can(CatalogPolicy, 'manageCategories')`):
  `GET` (todas, mesma ordem; lista pequena, sem paginação — dezenas no máximo), `POST` (`{ code, name, description?,
sortOrder }`, criada ativa), `PATCH /:id` (`{ name?, description?, sortOrder?, active? }`, ao menos um campo; `code`
  recusado pelo `strictObject`). Edição por `update()` com `WHERE id` e `affected` conferido.
- Trilha: `CATEGORY_CREATED` (`resourceId` = id, sem metadata) e `CATEGORY_UPDATED` (`{ fields: [...], active }`, só
  nomes de campo do enum `name | description | sortOrder | active` e o novo `active`); edição sem mudança real = 200
  sem escrita nem trilha.

**Rationale**: a lista administrativa sem paginação foge do `paginate()`, mas é um catálogo fechado e pequeno; a
regra "listagens com `paginate()`" do AGENTS.md é para dados que crescem (registrado como exceção justificada no plano).

## R8. Cálculo do SLA

**Decision**: função pura `computeDeadlines(input)` em `src/modules/catalog/sla.ts` (caminho do backlog):

- Entrada: `status`, `since` (início do status atual, ou o momento da retomada) e um `SlaSettings` com
  `triageHours`, `investigationDays`, `replyDeadlineDays`.
- Saída: `{ dueAt: Date | null, reporterReplyDueAt: Date | null }`.
- `RECEIVED`/`IN_TRIAGE` → `since + triageHours h`; `UNDER_INVESTIGATION` → `since + investigationDays × 24 h`;
  `AWAITING_REPORTER` → `dueAt` nulo e `reporterReplyDueAt = since + replyDeadlineDays × 24 h`; `CONCLUDED`,
  `INVALID`, `ARCHIVED` → ambos nulos. A retomada é o mesmo cálculo com `since` = momento da saída de
  `AWAITING_REPORTER` (a função não guarda estado). Intervalos fixos em milissegundos (UTC, tempo corrido).
- Teste em tabela por status, com borda de fim de mês e de horário de verão (prova que não há aritmética de
  calendário local).

## R9. Contrato e OpenAPI

**Decision**: schemas zod de resposta em `src/modules/catalog/catalog.responses.ts`, publicados com
`toOpenApiSchema` e erros com `@ApiErrors` (como as rotas de users). E2e confere as respostas reais contra o
`openapi/admin.json` e o `openapi/public.json` com o validador de `test/openapi/json-schema-check.ts`, e a lista
pública também contra o formato do simulador do front (lido só para leitura, pulado sem o repositório ao lado).
