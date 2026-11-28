# Implementation Plan: Denúncias — envio anônimo com protocolo e chave, listagem e detalhe para a equipe

**Branch**: `main` (sem branch: não há hook de git; decisão do usuário) | **Date**: 2026-11-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/009-reports-submission-reading/spec.md`

## Summary

REP-01 a REP-05 sobre o que já existe (`reports`, `report_status_history`, `ReportContentV1`, `CryptoModule`,
`AuditService`, `ReportAccessService`/`scopeReportsFor`/`ReportsPolicy`, `SettingsService`/`computeDeadlines`):

- **Envio público** `POST /api/public/v1/reports`: schema `strictObject` compatível com o `toSubmission` do portal
  (`involved` com 200 por texto, Q1 = B). A ordem é validar, gerar o id, pedir a DEK, cifrar, gerar protocolo, chave e
  hash, e só então abrir a transação. A transação grava juntos a denúncia `RECEIVED` com `due_at`, o histórico e o
  `REPORT_CREATED` sem IP. Colisão de protocolo tenta de novo até 3 vezes. A resposta é
  `{ protocol, accessKey, receivedOn }`, com a data em `America/Sao_Paulo` (Q3 = A).
- **Protocolo e chave**: protocolo Crockford `DV-XXXXX-XXXXX`; chave de 28 caracteres em 7 grupos de 4 (Q2 = A). No
  banco fica só o hash **argon2id nativo do Node** (`crypto.argon2`) da forma canônica, em formato PHC. Nenhuma
  dependência nova.
- **Caixa** `GET /api/admin/v1/reports`: escopo no `WHERE`, filtros, ordem `due_at ASC NULLS LAST, id` (vencidas
  primeiro) com cursor composto, só metadados e `REPORT_LIST_VIEWED`.
- **Detalhe** `GET /api/admin/v1/reports/:id`: `resolve` antes de tudo, relato decifrado e `REPORT_VIEWED` gravado
  antes da resposta.
- **Testes de não vazamento** com marcadores, inclusive curtos.
- **Banco**: CHECK do formato do protocolo e do hash argon2id. O limite do corpo JSON sobe para 256 kB.

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes (`@nestjs/authorization` 0.1.4, `@nestjs/swagger`, zod 4, TypeORM 1.x,
`nestjs-pino`). argon2id pelo `node:crypto` nativo (research R1). **Nenhuma dependência nova.**

**Storage**: PostgreSQL 18; migration `ReportsIntake` (2 CHECKs e 1 índice em `reports`; nenhuma tabela nova). Vault
Transit (`report-kek`) pelo `KEY_SERVICE` existente.

**Testing**: Vitest.

- Unitários: protocolo e chave, `AccessKeyHasher`, schema de entrada, data do denunciante, cursor composto e metadata
  da trilha.
- e2e com Postgres real, `createTestApp({ vault: 'api' })`, sessões reais por perfil (`test/users/support.ts`,
  `createStaff`), `LogCapture`, o `CryptoFixtureModule` para falhas do Vault e o validador de JSON Schema contra o
  OpenAPI publicado.
- `test:timing` existente (404 da feature 007).

**Target Platform**: container Linux (`node:26-alpine`), on-premise, atrás do nginx do portal (que remove
`X-Forwarded-For`, `X-Real-IP`, `Forwarded` e `Cookie`, D38).

**Project Type**: web-service (API NestJS).

**Performance Goals**: envio em até 2 s no p95 (um argon2id de ~115 ms, uma DEK do Vault, uma transação); primeira
página da caixa com 1.000 denúncias em até 1 s (índice `(due_at, id)`); detalhe com uma consulta de fatos, uma de
linha, uma abertura de DEK e um registro na trilha.

**Constraints**:

- Rota pública sem parâmetro, sem cookie e sem registro de IP, user-agent ou corpo.
- Vault nunca dentro de transação.
- Metadata da trilha só com ids, enums, booleanos e contagem.
- Nenhum ler-e-salvar.
- Catálogo de habilidades e `GET /me` inalterados (as políticas `list`/`readAny` já existem).
- `src/common/http` só muda se o teste de não vazamento (T037/T038) apontar algo, com teste antes; o filtro já
  responde 409 para violação de constraint (commit `2d66091`).

**Scale/Scope**: 1 rota pública, 2 administrativas, 1 migration pequena, 5 user stories; centenas a poucos milhares de
denúncias por ano.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

**Antes da pesquisa (Phase 0)**:

- [x] **I. Anonimato**
  - A rota pública não tem parâmetro de caminho nem query, não lê nem emite cookie e não registra IP, user-agent,
    cabeçalho ou corpo. A trilha sai com ator `REPORTER` e IP/UA nulos (D46), com teste usando `X-Forwarded-For`,
    `User-Agent` e `Cookie`.
  - Protocolo e chave só no corpo da resposta. A chave aparece uma única vez e o banco guarda só o hash argon2id (D05).
- [x] **II. Minimização**
  - Fica em claro só o que filtra, mede SLA ou faz estatística (tipo de denunciante, categoria, status, prazos,
    prioridade, responsável); o resto vai cifrado.
  - `involved` limitado a 200 por texto (Q1 = B).
  - Relato fora de logs, trilha e erros, com teste de marcadores (REP-05). Nenhuma telemetria.
- [x] **III. Criptografia**
  - Relato inteiro em envelope (DEK por denúncia, `report-kek`, AAD `reports.content_enc:<id>`) pelo `CryptoModule`.
  - DEK só em memória, Vault antes da transação.
  - argon2id do `node:crypto`, sem código caseiro. A API não usa a `identity-kek`.
- [x] **IV. Acesso**
  - A caixa declara `ReportsPolicy.list` e o detalhe `ReportsPolicy.readAny`.
  - Escopo por atribuição e conflito no `WHERE` (`scopeReportsFor`) e `resolve` antes de qualquer leitura (404 igual,
    410 só no escopo, D59).
  - Sem revelação de identidade nesta feature (só `hasIdentity`).
- [x] **V. Auditoria**
  - `REPORT_CREATED` vai na mesma transação do envio.
  - `REPORT_LIST_VIEWED` e `REPORT_VIEWED` são gravados pelo `AuditService` antes da resposta; o relato não sai sem o
    registro.
  - Nada altera `audit_logs`.
- [x] **VI. Banco**
  - CHECK do formato do protocolo e do prefixo `$argon2id$`; o UNIQUE do protocolo já existe; FK da categoria.
  - Inserções sem ler-e-salvar; migration à mão com `down()`; entidade já registrada.
  - Violação de unicidade do protocolo vira nova tentativa; esgotadas as 3, 409 `PROTOCOL_UNAVAILABLE` (nunca 500).
- [x] **VII. Testes**: cada regra de anonimato, cifragem, escopo e trilha tem teste escrito antes e falhando primeiro
      (FR-020, FR-021), inclusive com `XQZ`.
- [x] **VIII. Qualidade**: stack fixa, nenhuma dependência nova, lint, tipos, testes, build, `openapi:export` e
      conferência do contrato do front.
- [x] **IX. Simplicidade**
  - Só REP-01 a 05: sem triagem, sem acompanhamento, sem identificação, sem anexos, sem detecção de duplicata (D15).
  - Decisões novas (D67 em diante) registradas no `docs/adr/README.md` na primeira tarefa.

**Re-check após o design (Phase 1)**: todos os portões continuam ✅.

- **I**: a forma canônica da chave fica só em memória. O `AccessKeyHasher` nunca registra entrada nem saída e, com
  string malformada, devolve falso (R1). O teste de convenção de rotas públicas cobre a rota nova.
- **III**: argon2id nativo conferido no Node 26.13.1 e na imagem `node:26-alpine` (R1). O hash é irreversível e não é
  cifrado, conforme a D05.
- **IV**: o filtro `assignedTo` de outra pessoa não fura o escopo, porque o escopo entra primeiro na mesma consulta
  (R7). O detalhe não lê nada antes do `resolve` (R9).
- **V**: o `REPORT_VIEWED` é gravado explicitamente em vez do `@Audited`, para não duplicar o `ACCESS_DENIED` dos 404 e
  para garantir "sem registro, sem relato" (R9).
- **VI**: o CHECK `$argon2id$` impede, no banco, gravar a chave em claro (R8). As fábricas de teste são ajustadas na
  mesma tarefa.
- **Complexity Tracking**: uma exceção justificada abaixo (cursor composto em vez do `paginate()` por id).

## Decisões do usuário

- **Q1 = B** (FR-005): `involved[].name`/`role` até 200. O `ReportContentV1Schema` fica como está; o REP-02 do backlog
  já foi corrigido; o front ajusta wizard e simulador (dependência registrada na spec).
- **Q2 = A** (FR-002): chave de 28 caracteres Crockford (140 bits) em 7 grupos de 4. Hash sobre a forma canônica; a
  PUB-01 normaliza do mesmo jeito (critério acrescentado em `docs/tarefas/08-public-tracking.md`).
- **Q3 = A** (FR-009): `receivedOn` e as demais datas mostradas ao denunciante e nas exportações em `America/Sao_Paulo`.
- **Premissa aceita**: argon2id para a chave (princípio I, D05). O texto do REP-01 foi corrigido no backlog.

## Decisões novas (registrar no `docs/adr/README.md` na primeira tarefa, conferindo antes o último número; hoje D66)

| #   | Tema                         | Decisão (resumo)                                                                                                                                                                                                                                                   |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D67 | Hash da chave do denunciante | argon2id nativo do Node (`crypto.argon2`), m=19 MiB, t=2, p=1, sal de 16 bytes, saída de 32 bytes, formato PHC; sobre a forma canônica (maiúsculas, sem hífens/espaços); CHECK `$argon2id$` no banco; plano B `@node-rs/argon2` 2.2.2 com o mesmo formato (R1, R8) |
| D68 | Protocolo e chave            | Crockford base32 com `crypto.randomInt`: protocolo `DV-XXXXX-XXXXX` (50 bits, CHECK de formato) e chave de 28 caracteres (140 bits) em 7 grupos de 4; colisão de protocolo → até 3 tentativas (R2, R3)                                                             |
| D69 | Datas para o denunciante     | Datas mostradas ao denunciante e nas exportações em `America/Sao_Paulo` (`src/common/time/reporter-date.ts`); banco em `timestamptz` exato (R4)                                                                                                                    |
| D70 | Limite do corpo JSON         | 256 kB para comportar o maior envio válido com caracteres de vários bytes; textos continuam limitados pelo zod (R6)                                                                                                                                                |
| D71 | Ordem e cursor da caixa      | `due_at ASC NULLS LAST, id` (vencidas primeiro) com cursor composto opaco (`due_at` em microssegundos + id), exceção justificada ao `paginate()` por id (R7)                                                                                                       |

Também na primeira tarefa: linhas Q1 a Q3 na tabela "Decisões tomadas" de `docs/tarefas/README.md`.

## Project Structure

### Documentation (this feature)

```text
specs/009-reports-submission-reading/
├── plan.md
├── research.md               # R1–R11
├── data-model.md
├── quickstart.md
├── contracts/denuncias-api.md
├── checklists/requirements.md
└── tasks.md                  # (/speckit-tasks)
```

### Source Code (repository root)

```text
src/
├── app.setup.ts                                  # useBodyParser('json', { limit: '256kb' }) (R6)
├── common/
│   ├── time/reporter-date.ts                     # REPORTER_TIME_ZONE, toReporterDate (R4)
│   └── pagination/cursor-due.ts                  # paginateByDue: keyset (due_at NULLS LAST, id) (R7)
├── database/migrations/<ts>-ReportsIntake.ts     # CHECKs protocolo e hash, índice (due_at, id) (R8)
├── modules/crypto/
│   ├── access-key-hasher.ts                      # hash/verify argon2id PHC (R1), exportado pelo CryptoModule
│   └── crypto.module.ts                          # + AccessKeyHasher
├── modules/reports/
│   ├── protocol.ts                               # alfabeto, protocolo, chave, forma canônica (R2)
│   ├── report-submission.schema.ts               # entrada do envio (R5)
│   ├── report-list.schema.ts                     # query da caixa
│   ├── reports.responses.ts                      # 201, ReportSummary, ReportDetail (zod → OpenAPI)
│   ├── report-submission.service.ts              # envio (R3)
│   ├── reports-query.service.ts                  # caixa e detalhe (R7, R9)
│   ├── reports-clock.ts                          # REPORTS_CLOCK
│   ├── reports-public.controller.ts              # @PublicApi('reports') POST
│   ├── reports-admin.controller.ts               # @AdminApi('reports') GET, GET :id
│   ├── entities/report.entity.ts                 # + @Check, @Index
│   └── reports.module.ts                         # importa Crypto, Audit, AccessControl, Catalog
└── modules/audit/audit-metadata.schemas.ts       # REPORT_LIST_VIEWED: priority, assignedToMe, overdue

test/
├── reports/
│   ├── submission.e2e-spec.ts                    # US1, US2 (envio, recusas, colisão, Vault fora, fuso)
│   ├── constraints.e2e-spec.ts                   # CHECKs do banco
│   ├── inbox.e2e-spec.ts                         # US3 (perfis, filtros, ordem, cursor, trilha)
│   ├── detail.e2e-spec.ts                        # US4 (relato, 404/410/403, REPORT_VIEWED)
│   └── no-leak.e2e-spec.ts                       # US5 (REP-05)
├── openapi/reports-contract.e2e-spec.ts          # OpenAPI × respostas reais × toReceipt do portal
└── support/factories.ts, test/users/support.ts,
    test/contract/auth/authorization.e2e-spec.ts  # protocolo válido e hash PHC de teste (R8)
openapi/public.json, openapi/admin.json           # regerados
docs/adr/README.md, docs/tarefas/README.md        # D67–D71, decisões Q1–Q3
```

**Structure Decision**: projeto único. O domínio fica em `src/modules/reports/`; o hash da chave no `CryptoModule`
(reaproveitado pela PUB-01); a data do denunciante e o cursor composto em `src/common/` (reaproveitados por PUB e
exportações). `src/common/http/` só muda pela T038, se preciso.

## Complexity Tracking

| Violation                                                               | Why Needed                                                                              | Simpler Alternative Rejected Because                                                                                                                            |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Caixa sem `paginate()` (regra do AGENTS.md: listagens com `paginate()`) | O REP-03 exige "vencidas primeiro, depois por prazo"; o `paginate()` só ordena por `id` | Ordenar por id quebra o critério; ordenar em memória viola o princípio IV (filtro e ordem depois de carregar). O cursor composto mantém keyset sem OFFSET (D71) |
