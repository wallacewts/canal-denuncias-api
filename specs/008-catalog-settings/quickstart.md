# Quickstart: validar o catálogo

## Pré-requisitos

- Node 26.13.1, `npm ci`, `docker compose up -d` e `npm run migration:run` (inclui `CatalogConstraints`).

## Cenários

1. **Lista pública (US1)**: `curl -i http://localhost:3000/api/public/v1/categories` → 200, cache público de 60 s,
   as 3 categorias com `code`, `name`, `description`. E2e: ordem, `description: null`, desativada some,
   lista vazia, nenhum registro com IP mesmo com `X-Forwarded-For`, validador do portal aceita (SC-001, SC-002).
2. **Gestão de categorias (US2)**: e2e com sessão de ADMIN: criar (201, `CATEGORY_CREATED`), código repetido (409
   `CATEGORY_CODE_TAKEN`), editar (`CATEGORY_UPDATED` só com nomes de campo), `code` no PATCH (400), desativar; outros
   perfis 403 (SC-003).
3. **Parâmetros (US3)**: e2e com ADMIN e DPO: lista com unidade, limites e `editable`; ADMIN altera `sla.triageHours`
   (`SETTING_UPDATED` com antes e depois), ADMIN em `retention.*` 403, DPO em `sla.*` 403, chave inexistente 404,
   fora do limite 400 sem eco, mesmo valor sem trilha; leitura interna atualizada na hora e, com o relógio de teste, a
   validade de 30 s (SC-004, SC-005).
4. **Banco**: CHECK de retenção (29 recusado), CHECK do código e gatilho de imutabilidade por SQL direto.
5. **SLA (US4)**: `npm test -- sla` — tabela por status, retomada, fim de mês e horário de verão (SC-006).
6. **Contrato**: e2e das respostas reais × `openapi/admin.json` e `openapi/public.json`; `npm run openapi:export` com
   as rotas novas.
7. **Qualidade**: lint, typecheck, format, unitários, e2e, `test:timing`, build e cobertura ≥ 80% em
   `src/modules/catalog`.

Contrato: [contracts/catalog-api.md](contracts/catalog-api.md). Modelo: [data-model.md](data-model.md).
