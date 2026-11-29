# Quickstart: Indicadores agregados e exportação

Com o stack de dev de pé (`docker compose -f docker-compose.dev.yml up -d --wait`) e uma sessão de Gestora, DPO ou
Auditor no backoffice:

1. `GET /api/admin/v1/reporting/summary?from=2026-11-01&to=2026-11-29` → totais, grupos (`"<3"` para 1 e 2), vencidas e
   medianas.
2. `GET /api/admin/v1/reporting/monthly?months=12` → 12 meses com recebidas e encerradas.
3. `GET /api/admin/v1/reporting/export.csv?from=2026-11-01&to=2026-11-29` → arquivo `indicadores-...csv`.
4. Na trilha (`GET /api/admin/v1/audit-logs`, Auditor): `REPORTING_VIEWED` e `REPORTING_EXPORTED` com o período.

Testes: `docker compose -f docker-compose.dev.yml run --rm tools npm test` (unitários) e, com a trava,
`... run --rm tools npm run test:e2e` (suítes em `test/reporting/` e `test/openapi/reporting-contract.e2e-spec.ts`).
