# Contrato: retenção, expurgo e legal hold (feature 016)

Todas as rotas são administrativas (sessão por cookie com MFA, `no-store`). Erros no formato padrão (`code` estável,
sem eco de valor). Só o DPO tem `retention.manage`.

## `PUT /api/admin/v1/reports/:id/legal-hold` (RET-03, BCASE-08)

Liga ou desliga o legal hold.

```jsonc
// corpo (strictObject)
{ "legalHold": true, "justification": "Processo judicial nº ... em andamento" } // 1..2.000, não em branco
// 200
{ "legalHold": true }
```

| Situação                                                   | Resposta                                                        |
| ---------------------------------------------------------- | --------------------------------------------------------------- |
| sem sessão                                                 | 401                                                             |
| sem `retention.manage` (Gestora, Analista, Admin, Auditor) | 403 (`ACCESS_DENIED` na trilha)                                 |
| `:id` não UUID, corpo inválido, campo extra                | 400                                                             |
| inexistente, ou DPO bloqueado por conflito                 | 404 (mesmo corpo, `ACCESS_DENIED` com `reason`)                 |
| denúncia expurgada                                         | 410 `REPORT_SHREDDED`                                           |
| expurgo da denúncia já iniciado                            | 409 `REPORT_SHREDDING`                                          |
| estado já é o pedido                                       | 200 com o estado; nada gravado, sem trilha                      |
| mudou                                                      | 200; evento no histórico e `LEGAL_HOLD_CHANGED` `{ legalHold }` |

## `GET /api/admin/v1/reports/:id/legal-hold`

Histórico do hold, só para o DPO. Mesmos 401/403/400/404/410 do `PUT`.

```jsonc
// 200 (até 200 eventos, mais recentes primeiro; sem paginação)
{
  "legalHold": true,
  "events": [
    {
      "id": "0193…",
      "legalHold": true,
      "createdAt": "2026-11-28T15:04:05.123Z",
      "actor": { "id": "0193…", "name": "Dora DPO" },
      "justification": "Processo judicial nº ... em andamento",
    },
  ],
}
```

Grava `LEGAL_HOLD_VIEWED` `{ count }` antes de responder.

## Caixa e detalhe (`GET /api/admin/v1/reports`, `GET /api/admin/v1/reports/:id`)

Campo novo em cada item e no detalhe: `"legalHold": boolean` (selo; aditivo).

## `GET /api/admin/v1/retention/upcoming?days=30&limit=20&after=` (RET-04, BADM-08)

| Parâmetro | Regra                                  |
| --------- | -------------------------------------- |
| `days`    | inteiro 1..365, padrão 30              |
| `limit`   | inteiro 1..100, padrão 20              |
| `after`   | cursor opaco devolvido em `nextCursor` |

```jsonc
// 200
{
  "items": [
    {
      "id": "0193…",
      "protocol": "DV-ABCDE-12345",
      "category": { "id": "0193…", "code": "DATA_LEAK", "name": "Vazamento de dados" },
      "status": "CONCLUDED",
      "outcome": "UNSUBSTANTIATED", // null em INVALID
      "retentionUntil": "2026-12-10T03:00:00.000Z",
      "legalHold": false,
    },
  ],
  "nextCursor": null,
}
```

Denúncias não expurgadas com `retentionUntil <= agora + days` (inclui as já vencidas), ordem `retentionUntil`, `id`, no
escopo do DPO (bloqueio por conflito exclui). 401 sem sessão, 403 sem `retention.manage`, 400 com `days`, `limit` ou
cursor inválidos. Sem registro na trilha.

## Comando `retention-run` (CLI)

```text
node dist/cli.js retention-run              # expurgo
node dist/cli.js retention-run --cleanup    # limpeza auxiliar
node dist/cli.js retention-run --timeout 900
```

Enfileira um job avulso na fila `maintenance` (executado por uma instância da API) e espera o resultado. Saída: uma
linha JSON, `{"shredded":N,"failed":N}`, `{"sessionsDeleted":N,"revealRequestsExpired":N}` ou `{"skipped":true}`
(outra execução em andamento). Código 0 em sucesso; 1 em falha ou tempo esgotado, com mensagem fixa.

## Variáveis de ambiente

| Variável                 | Padrão       | Regra                                 |
| ------------------------ | ------------ | ------------------------------------- |
| `RETENTION_PURGE_CRON`   | `0 3 * * *`  | cron de 5 campos (São Paulo) ou `off` |
| `RETENTION_CLEANUP_CRON` | `30 3 * * *` | cron de 5 campos (São Paulo) ou `off` |
