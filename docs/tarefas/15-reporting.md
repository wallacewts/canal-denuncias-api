# 15 · reporting

**Objetivo:** indicadores agregados para gestão, DPO e auditoria, sem nenhum dado pessoal nem linha por denúncia.

**Depende de:** REP-03, CASE-01, ACL-01.

> **REPT-01 a REPT-03 feitas na feature 020 (D125 a D127)**; contrato em
> `specs/020-reporting-indicators/contracts/relatorios-api.md`. Os três perfis veem os mesmos números, sobre todas as
> denúncias, sem escopo por registro (`dashboard.read` é global). Risco aceito (D126): com o período livre, comparar
> períodos pode derrubar a supressão; só o Auditor ganha informação, cada consulta grava o período na trilha e o risco
> consta em `docs/lgpd/ripd-riscos-aceitos.md`.

---

### REPT-01 · Resumo de indicadores

**Estimativa:** M · **Marco:** Produção

- **Endpoints:** `GET /api/admin/v1/reporting/summary?from=&to=` (perfis `COMPLIANCE_MANAGER`, `DPO`, `AUDITOR`).
- **Auditoria:** `REPORTING_VIEWED`.

**Critérios de aceite**

- [x] Totais por status, categoria, tipo de denunciante e desfecho; quantidade vencida; mediana de tempo até a
      triagem e até o encerramento (a partir de `report_status_history`). Até a triagem = primeira entrada em
      `IN_TRIAGE`; até o encerramento = `closed_at`; vencida = aberta com `due_at` passado (D125).
- [x] Supressão de células pequenas: grupos com menos de 3 denúncias saem como `"<3"`. Numa empresa só, cruzar tipo
      de denunciante com categoria e mês pode identificar alguém. Zero sai como 0; mediana com amostra menor que 3 sai
      nula (D126).
- [x] Só consultas sobre colunas em claro. Nada é decifrado.

### REPT-02 · Série mensal

**Estimativa:** P · **Marco:** Produção · **Depende de:** REPT-01

- **Endpoints:** `GET /api/admin/v1/reporting/monthly?months=12`.

**Critérios de aceite**

- [x] Recebidas e encerradas por mês, com a mesma regra de supressão (1 a 24 meses, fuso `America/Sao_Paulo`).

### REPT-03 · Exportação CSV

**Estimativa:** P · **Marco:** Evolução · **Depende de:** REPT-01

- **Endpoints:** `GET /api/admin/v1/reporting/export.csv?from=&to=`.
- **Auditoria:** `REPORTING_EXPORTED` (metadata: período).

**Critérios de aceite**

- [x] Só agregados, granularidade de dia no máximo, mesma supressão (RFC 4180 com BOM e neutralização de fórmula,
      D127).

### REPT-04 · Cumprimento do prazo por etapa

**Estimativa:** M · **Marco:** Evolução · **Depende de:** CASE-01, REPT-01

Pedido pelo front (BRPT-02, "percentual dentro do SLA") e deixado fora da feature 020 por decisão do usuário (D125): o
`due_at` é recalculado a cada mudança de status e apagado no encerramento, então hoje não há registro de se cada etapa
cumpriu o prazo. Enquanto isso, o painel usa vencidas e medianas.

**Critérios de aceite**

- [ ] A transição de status grava, na mesma transação, se a etapa que termina cumpriu o prazo vigente (`due_at`
      anterior), sem recalcular prazos já gravados.
- [ ] O resumo ganha o percentual dentro do SLA do período, com a mesma supressão sobre as contagens que o compõem.
