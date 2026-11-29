# Implementation Plan: Indicadores agregados e exportação

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-29 | **Spec**:
[spec.md](spec.md)

**Input**: Feature specification from `specs/020-reporting-indicators/spec.md`

## Summary

REPT-01 a REPT-03 no módulo `reporting` (hoje vazio), sobre o que já existe: habilidade `dashboard.read` e
`DashboardPolicy.read` (007), ações `REPORTING_VIEWED`/`REPORTING_EXPORTED` e tipo `reporting` na trilha (003),
`REPORTS_CLOCK`, `toReporterDate`/`REPORTER_TIME_ZONE` (D69), colunas em claro de `reports` e
`report_status_history`, que sobrevivem ao expurgo (D113).

- **Resumo** (`GET /api/admin/v1/reporting/summary?from=&to=`): uma consulta com `GROUPING SETS` (total, status,
  categoria, tipo, desfecho, vencidas) e uma com as medianas (`percentile_cont`), numa transação `REPEATABLE READ`
  somente leitura; `REPORTING_VIEWED` `{ view: 'SUMMARY', from, to }`.
- **Série mensal** (`GET /api/admin/v1/reporting/monthly?months=12`): `generate_series` dos meses no fuso de São Paulo e
  contagem de recebidas e encerradas por mês; `REPORTING_VIEWED` `{ view: 'MONTHLY', months }`.
- **CSV** (`GET /api/admin/v1/reporting/export.csv?from=&to=`): contagens por dia com `GROUPING SETS`, montadas em CSV
  RFC 4180 com BOM e neutralização de fórmula; `REPORTING_EXPORTED` `{ from, to }`.
- **Supressão** em função pura única (`countCell`): 1 e 2 viram `"<3"`; mediana nula com amostra menor que 3.
- **Banco**: migration `ReportingIndexes` com índice em `reports.received_at` e índice parcial em `reports.closed_at`.
- **Decisões**: D125 (indicadores: público, período, base, métricas), D126 (supressão e riscos aceitos), D127 (CSV e
  trilha), no ADR antes do código.

## Technical Context

**Language/Version**: TypeScript em Node.js 26 (ESM), NestJS 12

**Primary Dependencies**: as existentes — TypeORM 1.x, zod 4, `@nestjs/swagger`, `@nestjs/authorization`.
**Nenhuma dependência nova** (CSV escrito à mão: são quatro colunas e uma regra de escape).

**Storage**: Postgres (migration nova só com 2 índices). Nada no Redis, no Vault ou no S3.

**Testing**: Vitest. Unitários: `countCell`, período (padrão, limites, dias e meses no fuso), CSV (escape, fórmula, BOM,
CRLF), schemas de entrada (400 sem eco) e de trilha. E2E com Postgres real e sessões reais (feature 006): resumo
(contagens, supressão, virada do dia, medianas, vencidas, expurgada, categorias), série (meses, virada do mês,
supressão), CSV (cabeçalhos HTTP, linhas, fórmula), permissões dos 5 perfis, trilha (uma entrada, metadata), não
vazamento (ids, protocolos, `XQZ`), plano de consulta com índice, contrato OpenAPI.

**Target Platform**: container Linux, on-premise.

**Project Type**: web-service (API NestJS).

**Performance Goals**: consultas por faixa de data com índice; nenhuma coluna `bytea` lida; milhares de denúncias
respondidas bem abaixo de 1 s.

**Constraints**:

- Nada de conteúdo, id ou protocolo nas respostas, logs e trilha.
- Nenhum acesso ao Vault.
- Stack de dev compartilhado com outro agente (feature 019: `docker-compose.dev.yml`, Dockerfile de dev,
  identity-worker, teste de anexos): travas de e2e e git, `git add` só dos caminhos desta feature, releitura antes de
  editar `AGENTS.md`, ADR, `entities.ts`, catálogos e `openapi/`; `CLAUDE.md` e `.specify/feature.json` ficam como estão
  enquanto a 019 estiver aberta.

**Scale/Scope**: 1 módulo preenchido (`reporting`), 3 rotas, 1 migration (2 índices), formatos de metadata para 2 ações
já existentes, 3 user stories.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] **I. Anonimato**: nenhuma rota pública; supressão de grupos de 1 e 2 denúncias (REPT-01) e mediana nula com
      amostra pequena; nada por denúncia.
- [x] **II. Minimização**: só contagens, medianas e nomes de categoria; trilha só com visão, datas do período e meses.
- [x] **III. Criptografia**: nada é decifrado; consultas só em colunas em claro; nenhuma chamada ao Vault.
- [x] **IV. Acesso mínimo**: as três rotas declaram `@Can(DashboardPolicy, 'read')` (`dashboard.read`, global, sem
      alcance por registro: D125); Analista e Administrador recebem 403 com `ACCESS_DENIED`.
- [x] **V. Auditoria**: `REPORTING_VIEWED` e `REPORTING_EXPORTED` pelo `AuditService.record()` antes da resposta, com
      metadata validada pelo schema da ação.
- [x] **VI. Banco**: migration revisada com `down()`, só índices, sem enum duplicado; entidade com os mesmos `@Index`
      (sem divergência no `migration:generate`).
- [x] **VII. Testes primeiro**: supressão, permissões, trilha, fórmula no CSV e não vazamento escritos antes e vistos
      falhando.
- [x] **VIII. Qualidade**: nenhuma dependência nova; lint, tipos, testes, e2e, timing, build e `openapi:export`.
- [x] **IX. Simplicidade**: sem cache, sem tabela materializada, sem cruzamentos, sem percentual de SLA; D125 a D127 no
      ADR antes do código.

Re-check depois do design: sem violações; nada em Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/020-reporting-indicators/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/relatorios-api.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/database/migrations/1796800000000-ReportingIndexes.ts
src/modules/reports/entities/report.entity.ts        # @Index received_at e closed_at (parcial)
src/modules/audit/audit-metadata.schemas.ts          # formatos de REPORTING_VIEWED e REPORTING_EXPORTED
src/modules/reporting/
├── reporting.module.ts
├── count-cell.ts                                    # supressão (função pura)
├── reporting-period.ts                              # período, dias e meses no fuso (funções puras)
├── csv.ts                                           # RFC 4180, BOM, neutralização de fórmula
├── reporting.schemas.ts                             # entradas (from/to, months)
├── reporting.responses.ts                           # respostas (fonte do OpenAPI)
├── reporting-query.service.ts                       # consultas, montagem e trilha
└── reporting.controller.ts                          # 3 rotas
vitest.config.coverage.ts                            # limiar de cobertura do módulo
test/reporting/                                      # e2e (support.ts, summary, monthly, export, no-leak)
test/openapi/reporting-contract.e2e-spec.ts
```

**Structure Decision**: tudo no módulo `reporting`, já importado pelo `AppModule`; ele importa `AuditModule`,
`AccessControlModule` (política) e `ReportsModule` (`REPORTS_CLOCK`). Ninguém importa o `ReportingModule`.

## Complexity Tracking

Nenhuma violação.
