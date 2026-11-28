# Implementation Plan: Catálogo — categorias, configurações e cálculo do SLA

**Branch**: `main` (sem branch: não há hook de git; decisão do usuário) | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/008-catalog-settings/spec.md`

## Summary

CAT-01 a CAT-04 sobre o que já existe (`SeedCatalog`, `Category`, `Setting`, `CatalogPolicy`, `SettingsPolicy`):
lista pública de categorias com cache curto (única exceção ao `no-store`, por decorador conferido em teste), gestão
das categorias pelo ADMIN (código imutável, sem exclusão), catálogo fechado de parâmetros com unidade, limites e
permissão por chave (retenção entre 30 e 3.650 dias, Q2 = A), alteração atômica com o valor anterior na trilha
(`RETURNING OLD` do PostgreSQL 18), leitura tipada com cache de 30 s para os outros módulos e o cálculo puro dos prazos
de SLA por status (D23). Restrições críticas também no banco. Contrato público compatível com o portal.

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes (`@nestjs/authorization` 0.1.4, `@nestjs/swagger`, zod 4, TypeORM 1.x).
Nenhuma dependência nova.

**Storage**: PostgreSQL 18; migration `CatalogConstraints` (CHECKs e gatilho; nenhuma tabela nova).

**Testing**: Vitest; unitários (catálogo de parâmetros, cálculo do SLA, interceptor de cache, mapa de políticas); e2e
com Postgres real, sessão real (`createUsersApp`/`staffWithSession`), `createTestApp({ vault: 'api' })`, captura de log
para "sem IP", validador de JSON Schema de `test/openapi/json-schema-check.ts` contra o OpenAPI publicado.

**Target Platform**: container Linux, on-premise, atrás do nginx de referência.

**Project Type**: web-service (API NestJS).

**Performance Goals**: lista pública com uma consulta (e cache de 60 s nos intermediários); leitura de parâmetros
sem consulta enquanto o cache vale (30 s).

**Constraints**: rota pública sem parâmetro, sem cookie e sem registro de IP; metadata da trilha só com chaves,
nomes de campo e números; nenhum ler-e-salvar; catálogo de habilidades e `GET /me` inalterados.

**Scale/Scope**: 1 rota pública, 5 administrativas, 1 migration pequena, 4 user stories; dezenas de categorias no
máximo, 7 parâmetros.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

**Antes da pesquisa (Phase 0)**:

- [x] I. Anonimato: a única rota pública (`GET /api/public/v1/categories`) não tem parâmetro nem query, não lê cookie
      nem identidade e não registra IP, user-agent ou cabeçalho (teste com `X-Forwarded-For`); o cache público é seguro
      porque a resposta é igual para todos.
- [x] II. Minimização: só configuração da empresa; a trilha guarda ids, chaves, nomes de campo e números, nunca nome ou
      descrição de categoria; nenhuma telemetria.
- [x] III. Criptografia: N/A — nenhum dado sensível; a API não usa a `identity-kek`.
- [x] IV. Acesso: todas as rotas administrativas declaram política (`CatalogPolicy.manageCategories`,
      `SettingsPolicy.view` e, por chave, `sla`/`retention` no serviço); negação por padrão e `ACCESS_DENIED`; sem
      escopo por registro (não há denúncia).
- [x] V. Auditoria: `CATEGORY_CREATED`, `CATEGORY_UPDATED` e `SETTING_UPDATED` pelo `AuditService` na mesma transação;
      nada altera `audit_logs`.
- [x] VI. Banco: CHECK do código, da ordem, do tipo do valor e dos limites de retenção, gatilho de código imutável,
      `UPDATE … WHERE` com `affected` e `RETURNING OLD`, unicidade → 409; migration à mão com `down()`.
- [x] VII. Testes: lista pública (formato, ordem, cache, sem IP), permissões por perfil, imutabilidade, catálogo e
      limites, trilha sem texto (com `XQZ`), cache e cada status do SLA, escritos antes e falhando primeiro.
- [x] VIII. Qualidade: stack fixa, nenhuma dependência nova, lint, tipos, testes, build e `openapi:export`.
- [x] IX. Simplicidade: só CAT-01 a 04; cache por validade em vez de pub/sub; decisões novas (D64 em diante)
      registradas no `docs/adr/README.md` na primeira tarefa.

**Re-check após o design (Phase 1)**: todos os portões continuam ✅.

- I: o `PublicCache` só tem efeito em `@PublicApi` + `GET`; teste de convenção com a lista explícita de rotas com cache
  público e nenhuma administrativa (R1).
- IV: o método `view` aceita duas habilidades e a trilha registra as duas em `codes` (R4), sem habilidade nova.
- VI: o limite de retenção está no catálogo, na validação da rota e no CHECK do banco (R2, R6).
- Exceção justificada abaixo: listagem administrativa de categorias sem `paginate()`.

## Decisões do usuário

- **Q1 = A** (FR-016): mudança de retenção vale só para encerramentos futuros; ponto em aberto nº 4 do backlog
  decidido (registrado em `docs/tarefas/README.md`).
- **Q2 = A** (FR-017): `retention.*` entre 30 e 3.650 dias.
- Premissas aceitas: ADMIN e DPO veem todos os parâmetros e editam só os seus; limites operacionais de FR-008; SLA novo
  só nos próximos cálculos; mesmo valor sem escrita; tempo corrido em UTC.

## Decisões novas (registrar no `docs/adr/README.md` na primeira tarefa, conferindo antes o último número; hoje D63)

| #   | Tema                            | Decisão (resumo)                                                                                                                                                                                      |
| --- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D64 | Cache público                   | Só por `PublicCache(s)`, só em `@PublicApi` + `GET`; hoje só a lista de categorias (60 s); teste de convenção (R1)                                                                                    |
| D65 | Parâmetros do sistema           | Catálogo fechado com unidade, limites e permissão por chave; retenção 30–3.650 dias também em CHECK; mudança de retenção só para encerramentos futuros; leitura tipada com cache de 30 s (R2, R3, R6) |
| D66 | Negação de método com 2 códigos | `policy-abilities` aceita lista de códigos; `ACCESS_DENIED` ganha `codes` (R4)                                                                                                                        |

## Project Structure

### Documentation (this feature)

```text
specs/008-catalog-settings/
├── plan.md
├── research.md               # R1–R9
├── data-model.md
├── quickstart.md
├── contracts/catalog-api.md
├── checklists/requirements.md
└── tasks.md                  # (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── common/http/
│   ├── route-decorators.ts            # + PublicCache(seconds)
│   └── no-store.interceptor.ts        # respeita PublicCache só em @PublicApi + GET
├── database/migrations/<ts>-CatalogConstraints.ts
├── modules/catalog/
│   ├── settings-catalog.ts            # chaves, unidade, limites, edição (R2)
│   ├── settings.service.ts            # leitura tipada, cache 30 s, alteração atômica (R3, R5)
│   ├── categories.service.ts          # lista pública, gestão (R7)
│   ├── categories-public.controller.ts
│   ├── categories-admin.controller.ts
│   ├── settings.controller.ts
│   ├── catalog.schemas.ts             # entrada (zod strictObject)
│   ├── catalog.responses.ts           # respostas (zod → OpenAPI)
│   ├── sla.ts                         # computeDeadlines (R8)
│   └── catalog.module.ts              # controllers, serviços; exporta SettingsService
├── modules/access-control/
│   ├── policies/settings.policy.ts    # + view
│   └── policy-abilities.ts            # método com lista de códigos (R4)
├── modules/audit/audit-metadata.schemas.ts  # CATEGORY_UPDATED, SETTING_UPDATED, ACCESS_DENIED.codes
└── infra/auth/auth-audit.subscriber.ts      # code ou codes

test/
├── catalog/                           # e2e das US1 a US3 e restrições do banco
├── openapi/catalog-contract.e2e-spec.ts
└── conventions/public-routes.e2e-spec.ts    # lista de rotas com cache público
```

**Structure Decision**: projeto único; tudo do domínio no `src/modules/catalog/`, a exceção de cache no
`src/common/http/`, a permissão por chave no access-control.

## Complexity Tracking

| Violação                                               | Por que é necessária                             | Alternativa mais simples rejeitada porque                                        |
| ------------------------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------- |
| Listagem administrativa de categorias sem `paginate()` | Catálogo fechado e pequeno (dezenas), tela única | Cursor numa lista que o front exibe inteira e reordena só adicionaria idas à API |
| Exceção ao `no-store` na área pública                  | CAT-01 e o contrato do front pedem cache curto   | Cabeçalho direto no handler, sem trava contra uso em outra rota ou na área admin |
