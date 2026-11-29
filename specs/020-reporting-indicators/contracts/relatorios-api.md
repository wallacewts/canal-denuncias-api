# Contrato: indicadores agregados (REPT-01 a REPT-03)

Área administrativa, sessão por cookie, `Cache-Control: no-store`. As três rotas exigem `dashboard.read`
(`COMPLIANCE_MANAGER`, `DPO`, `AUDITOR`); sem ela, 403 (e `ACCESS_DENIED` na trilha). Sem sessão, 401. Parâmetro
inválido ou desconhecido: 400 de validação, sem eco do valor. A fonte do schema publicado é
`src/modules/reporting/reporting.responses.ts`.

## Célula de contagem

`CountCell = integer (0 ou ≥ 3) | "<3"`. Toda contagem de 1 ou 2 denúncias sai como `"<3"`.

## `GET /api/admin/v1/reporting/summary?from=AAAA-MM-DD&to=AAAA-MM-DD`

`from` e `to` juntos ou nenhum (padrão: os últimos 30 dias até hoje em São Paulo); `from <= to`; no máximo 366 dias.
Base: denúncias recebidas no período (fuso `America/Sao_Paulo`), com o estado atual.

```json
{
  "period": { "from": "2026-11-01", "to": "2026-11-29", "timeZone": "America/Sao_Paulo" },
  "generatedAt": "2026-11-29T15:00:00.000Z",
  "total": 42,
  "overdue": "<3",
  "byStatus": [{ "status": "RECEIVED", "count": 5 }, "... os 7 status, na ordem do enum"],
  "byCategory": [
    { "category": { "id": "uuid", "code": "DATA_LEAK", "name": "Vazamento", "active": true }, "count": 30 }
  ],
  "byReporterType": [{ "reporterType": "EMPLOYEE", "count": 20 }, "... os 3 tipos"],
  "byOutcome": [{ "outcome": "SUBSTANTIATED", "count": 0 }, "... os 3 desfechos"],
  "timeToTriage": { "medianSeconds": 9000, "sample": 40 },
  "timeToClose": { "medianSeconds": null, "sample": "<3" }
}
```

- `byCategory`: categorias com denúncia no período e as ativas sem denúncia (0), por `sortOrder` e nome.
- `overdue`: abertas com prazo da equipe vencido (aguardando o denunciante não vence).
- `timeToTriage`: do recebimento à primeira entrada em `IN_TRIAGE`; `timeToClose`: do recebimento ao encerramento.
  `medianSeconds` nulo quando a amostra tem menos de 3.
- Trilha: `REPORTING_VIEWED` `{ view: "SUMMARY", from, to }`.

## `GET /api/admin/v1/reporting/monthly?months=12`

`months` de 1 a 24 (padrão 12), contando o mês corrente em São Paulo.

```json
{
  "months": 3,
  "timeZone": "America/Sao_Paulo",
  "generatedAt": "2026-11-29T15:00:00.000Z",
  "items": [
    { "month": "2026-09", "received": 0, "closed": 0 },
    { "month": "2026-10", "received": 7, "closed": "<3" },
    { "month": "2026-11", "received": 12, "closed": 4 }
  ]
}
```

Recebidas pelo mês do recebimento; encerradas pelo mês do encerramento. Todos os meses presentes, em ordem crescente.
Trilha: `REPORTING_VIEWED` `{ view: "MONTHLY", months }`.

## `GET /api/admin/v1/reporting/export.csv?from=AAAA-MM-DD&to=AAAA-MM-DD`

Mesmas regras de período do resumo. Resposta `200 text/csv; charset=utf-8`, `Content-Disposition: attachment;
filename="indicadores-<from>-a-<to>.csv"`, `X-Content-Type-Options: nosniff`, `no-store`. Corpo em UTF-8 com BOM, CRLF,
RFC 4180:

```text
date,metric,group,count
2026-11-01,received,total,5
2026-11-01,received_by_category,Vazamento,3
2026-11-01,received_by_category,Outros,<3
2026-11-01,received_by_reporter_type,EMPLOYEE,<3
2026-11-01,closed,total,0
2026-11-02,received,total,0
...
```

- Por dia: `received` (total, sempre), `received_by_category` (nome), `received_by_reporter_type` (código), `closed`
  (total, sempre), `closed_by_outcome` (código; `INVALID` sem desfecho não aparece aqui).
- Grupos só quando têm denúncia no dia.
- Célula que começa com `=`, `+`, `-`, `@`, tabulação ou retorno de carro sai com `'` na frente.
- Trilha: `REPORTING_EXPORTED` `{ from, to }`.

## Divergências com o backlog do front

- BRPT-02 pede "percentual dentro do SLA": não entregue (não há registro do cumprimento do prazo por etapa). Use
  `overdue` e as medianas; o percentual precisa de tarefa própria na API.
- Toda contagem pode ser `"<3"`: gráficos e tabelas precisam tratar o texto.
- `from`/`to` são datas e vêm juntos.
