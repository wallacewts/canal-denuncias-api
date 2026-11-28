# Quickstart: validar as denúncias (envio, caixa e detalhe)

## Pré-requisitos

- Node 26.13.1, `npm ci` (nenhuma dependência nova), `docker compose up -d` (Postgres, Vault, Redis) e
  `npm run migration:run` (inclui `ReportsIntake`).
- Categorias e parâmetros de SLA da `SeedCatalog` (feature 008).

## Cenários

1. **Envio (US1)**: `POST /api/public/v1/reports` com o corpo do `toSubmission` do portal (ex.: `reporterType`
   `EMPLOYEE`, `categoryCode` `DATA_LEAK`, descrição de 120 caracteres) → 201 com `protocol`, `accessKey`,
   `receivedOn`, `Cache-Control: no-store`, sem `Set-Cookie`. No banco: `RECEIVED`, `due_at` = recebimento + 72 h,
   `content_enc` e `wrapped_dek` preenchidos, `access_key_hash` começando por `$argon2id$`, uma linha em
   `report_status_history` (`REPORTER`) e um `REPORT_CREATED` com `ip`/`user_agent` nulos mesmo com
   `X-Forwarded-For`, `User-Agent` e `Cookie` na requisição (SC-001, SC-002). E2e: cada recusa do schema (400 sem eco,
   nada gravado), categoria inativa, nome de envolvido com 201 caracteres, maior corpo válido em caracteres de 3 bytes
   aceito, Vault fora (503, nada gravado) e colisão de protocolo forçada (nova tentativa; três colisões → 409
   `PROTOCOL_UNAVAILABLE`, nada gravado) (SC-007).
2. **Fuso**: com o `REPORTS_CLOCK` em `2026-11-29T01:30:00Z`, `receivedOn` = `2026-11-28`.
3. **Protocolo e chave (US2)**: `npm test -- protocol access-key-hasher` — formato, alfabeto e distribuição em 10.000
   amostras, forma canônica (hífens, espaços, minúsculas), hash PHC que confirma a chave certa e recusa outra, string
   malformada → falso (SC-003).
4. **Banco**: `INSERT` direto com protocolo fora do formato ou `access_key_hash` sem `$argon2id$` → recusado pelo CHECK.
5. **Caixa (US3)**: e2e com sessões reais (Gestor, DPO, Analista, ADMIN, AUDITOR): conjunto por perfil, bloqueio por
   conflito, cada filtro, `assignedTo=me`, `overdue`, ordem (vencidas, a vencer, sem prazo), percorrer com `after` sem
   repetir nem pular, filtro inválido 400, `REPORT_LIST_VIEWED` com filtros e `count`, nenhuma coluna cifrada na
   resposta (SC-005, SC-006 com 1.000 denúncias).
6. **Detalhe (US4)**: e2e — relato igual ao enviado, `hasIdentity`, sem `v`/hash/DEK; dois acessos = dois
   `REPORT_VIEWED`; outro analista, bloqueada e inexistente → mesmo 404 com `ACCESS_DENIED`; expurgada no escopo → 410;
   ADMIN/AUDITOR → 403; id malformado → 400; conteúdo adulterado → 500 sem `REPORT_VIEWED`; falha forçada da trilha →
   sem relato. `npm run test:timing` continua verde (404 de tempo igual, da feature 007).
7. **Não vazamento (US5)**: `npm run test:e2e -- reports/no-leak` — marcadores longos e curtos (`XQZ`) ausentes de
   logs, `audit_logs`, respostas de erro forçado e de todas as tabelas em claro; chave em claro ausente de tudo
   (SC-004).
8. **Contrato**: `npm run openapi:export`; e2e das respostas reais × `openapi/public.json` e `openapi/admin.json` e das
   regras do `toReceipt` do portal; teste de convenção de rotas públicas e administrativas verde.
9. **Qualidade**: `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm test`, `npm run test:e2e`,
   `npm run test:timing`, `npm run build` e cobertura ≥ 80% em `src/modules/reports`.

Contrato: [contracts/denuncias-api.md](contracts/denuncias-api.md). Modelo: [data-model.md](data-model.md). Decisões:
[research.md](research.md).
