# Quickstart: retenção, expurgo e legal hold (feature 016)

Pré-requisito: stack de dev no ar (`npm run dev:up`) e migration aplicada (`npm run dev:migrate`).

1. **Testes**: `npm run dev:test` (unitários) e, com a trava de e2e, `npm run test:e2e -- test/retention` (expurgo,
   legal hold, próximos expurgos, limpeza, CLI, não vazamento).
2. **Expurgo manual no dev**: encerre uma denúncia pelo backoffice, ajuste `retention_until` para o passado direto no
   banco de dev e rode `npm run dev:cli -- retention-run` (precisa da API no ar). Esperado: `{"shredded":1,"failed":0}`,
   o detalhe responde 410, o acompanhamento com o protocolo antigo responde 401 e `verify-audit` passa.
3. **Legal hold**: como DPO, `PUT /api/admin/v1/reports/:id/legal-hold` com `{ "legalHold": true, "justification":
"..." }`; rode o expurgo de novo: a denúncia não muda. `GET` no mesmo caminho mostra o histórico.
4. **Próximos expurgos**: como DPO, `GET /api/admin/v1/retention/upcoming?days=30`.
5. **Limpeza**: `npm run dev:cli -- retention-run --cleanup`.

Contratos: [contracts/retencao-api.md](contracts/retencao-api.md). Modelo: [data-model.md](data-model.md).
