# 06 · catalog

**Objetivo:** categorias de denúncia e parâmetros do sistema (SLA, retenção, prazos), com o cálculo do prazo de SLA
usado pela tratativa.

**Depende de:** AUDIT-02. As rotas administrativas dependem de ACL-01. A migration `SeedCatalog` já cria as 3
categorias e os valores padrão.

> **Feito na feature 008 (D64 a D66, `specs/008-catalog-settings/`).** Como os outros módulos usam (contrato em
> `specs/008-catalog-settings/contracts/catalog-api.md`):
>
> - **Parâmetros**: injete o `SettingsService` (exportado pelo `CatalogModule`) e leia com `get('sla.triageHours')` ou
>   `snapshot()`; nunca SQL direto em `settings`. Valores já validados pelo catálogo, com cache de 30 s.
> - **Prazos** (reports, case-management): `computeDeadlines({ status, since, settings: slaSettings(snapshot) })`
>   devolve `dueAt` e `reporterReplyDueAt`. Grave o `due_at` calculado na transição de status; ele não é recalculado
>   quando o parâmetro muda (FR-015). Ao sair de `AWAITING_REPORTER`, chame de novo com `since` = momento da retomada.
> - **Categoria da denúncia** (REP-02): só categoria ativa é aceita no envio; a lista pública é a do CAT-01.

---

### CAT-01 · Categorias para o formulário público

**Estimativa:** P · **Marco:** MVP

- **Entidades:** `Category`.
- **Endpoints:** `GET /api/public/v1/categories` (público).
- **Auditoria:** nenhuma.

**Critérios de aceite**

- [x] Só categorias ativas, ordenadas por `sort_order`, com `code`, `name` e `description`.
- [x] `Cache-Control` público de curta duração (é o único dado público que pode ir para cache).

### CAT-02 · Gestão de categorias

**Estimativa:** P · **Marco:** Produção · **Depende de:** ACL-01

- **Endpoints:** `GET`, `POST /api/admin/v1/categories` e `PATCH /api/admin/v1/categories/:id` (perfil `ADMIN`).
- **Auditoria:** `CATEGORY_CREATED`, `CATEGORY_UPDATED`.

**Critérios de aceite**

- [x] Sem exclusão: categoria em uso só é desativada (`active = false`), porque `reports` tem FK para ela.
- [x] `code` imutável depois de criado.

### CAT-03 · Serviço de configurações

**Estimativa:** M · **Marco:** MVP

- **Entidades:** `Setting`.
- **Endpoints:** `GET /api/admin/v1/settings` e `PUT /api/admin/v1/settings/:key` (`ADMIN` para SLA e prazos; `DPO`
  para `retention.*`).
- **Auditoria:** `SETTING_UPDATED` (metadata: chave, valor anterior e novo, só números).

**Critérios de aceite**

- [x] Schema por chave (ex.: `sla.triageHours` inteiro entre 1 e 720). Chave desconhecida é recusada.
- [x] Leitura tipada para os outros módulos (`settings.get('sla.triageHours')`), com cache em memória invalidado na
      alteração.
- [x] Mudança de prazo de retenção vale para encerramentos futuros, não recalcula os já encerrados (decidido em
      28/11/2026, feature 008; prazos de retenção entre 30 e 3.650 dias).

### CAT-04 · Cálculo do prazo de SLA

**Estimativa:** P · **Marco:** MVP · **Depende de:** CAT-03

Função pura usada por reports e case-management.

- **Arquivos:** `src/modules/catalog/sla.ts`.

**Critérios de aceite**

- [x] `RECEIVED` e `IN_TRIAGE`: `due_at = início + sla.triageHours`.
- [x] `UNDER_INVESTIGATION`: `due_at = início + sla.investigationDays`.
- [x] `AWAITING_REPORTER`: o SLA da equipe fica suspenso (`due_at` nulo) e o prazo de resposta do denunciante
      (`reporter.replyDeadlineDays`) passa a valer. Decidido em 27/11/2026.
- [x] Ao sair de `AWAITING_REPORTER`, o prazo da equipe é recalculado a partir da retomada.
- [x] Status finais: `due_at` nulo.
- [x] Testes unitários para cada status.

### CAT-05 · Categorias para os filtros da equipe

**Estimativa:** P · **Marco:** MVP · **Depende de:** CAT-02, ACL-01

Pedido do front (feature 007 do backoffice, 28/11/2026): a caixa de denúncias precisa de um filtro por categoria, mas
a lista administrativa de categorias exige `categories.manage` (só a Administradora, que não vê a caixa) e a lista
pública não traz o `id` que o filtro `categoryId` usa.

- **Arquivos:** `src/modules/catalog/` (rota de leitura), política com a habilidade `reports.list`.

> **Feito em 28/11/2026 (D92).** `GET /api/admin/v1/report-categories` (`CatalogPolicy.listForReports`), contrato em
> `specs/008-catalog-settings/contracts/catalog-api.md`.

**Critérios de aceite**

- [x] Rota administrativa de leitura (`GET /api/admin/v1/report-categories` ou equivalente) liberada para quem tem
      `reports.list`, com `{ id, code, name, active }`, incluindo as desativadas (denúncias antigas ainda as usam).
- [x] Sem campos de gestão (ordem, datas de alteração, autor). OpenAPI exportado.
- [x] O front adiciona o filtro por categoria quando a rota existir (entregue na feature 012 do front).
