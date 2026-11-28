# Data Model: Acompanhamento público da denúncia

Nenhuma tabela nova. Uma coluna e dois CHECKs em `reports`; o resto é estado efêmero no Redis ou projeção de leitura.

## `reports` (existe) — mudança da migration `ReporterTracking`

| Item                                | Regra                                                             |
| ----------------------------------- | ----------------------------------------------------------------- |
| coluna `reply_due_at` `timestamptz` | Nula, exceto em `AWAITING_REPORTER`                               |
| `CHK_reports_reply_due_at_awaiting` | `("status" = 'AWAITING_REPORTER') = ("reply_due_at" IS NOT NULL)` |
| `CHK_reports_concluded_has_outcome` | `"status" <> 'CONCLUDED' OR "outcome" IS NOT NULL`                |

- Entidade: `Report.replyDueAt: Date | null` e os dois `@Check` em `src/modules/reports/entities/report.entity.ts`.
- Gravação de `reply_due_at`: só pela transição de status (CASE-01, futura), com
  `computeDeadlines(...).reporterReplyDueAt`, no mesmo `UPDATE` do status; volta a nulo ao sair de `AWAITING_REPORTER`.
- `up()`: coluna; preenchimento defensivo de linhas em `AWAITING_REPORTER` (último histórico para o status, ou
  `received_at`, + `reporter.replyDeadlineDays` dias, lido de `settings` só nesta migration); os dois CHECKs. `down()`:
  remove os CHECKs e a coluna. Nenhum enum recriado.
- Colunas lidas: PUB-01 `id`, `protocol`, `access_key_hash` (`addSelect`), `shredded_at`; guarda `id`, `shredded_at`;
  PUB-03 `status`, `outcome`, `reply_due_at`, `received_at`, categoria (`code`, `name`). Nunca `content_enc` nem
  `wrapped_dek`.

## `report_status_history` (existe) — só leitura

- Linha do tempo: `to_status`, `created_at`, ordem `(created_at, id)`. Nunca justificativa, ator ou desfecho na resposta.

## Credencial do denunciante (Redis, efêmera)

| Item  | Valor                                                                                        |
| ----- | -------------------------------------------------------------------------------------------- |
| token | `randomBytes(32)` em base64url (43 caracteres), só na resposta e no cabeçalho do portal      |
| chave | `tracking:session:<HMAC-SHA-256 hex com a chave da finalidade reporter-session sobre token>` |
| valor | id da denúncia                                                                               |
| TTL   | 15 min (`REPORTER_SESSION_TTL_MS`), sem renovação; apagada no encerramento                   |

Contexto na requisição depois da guarda: `ReporterContext = { reportId: string; tokenKey: string }`.

## Contadores de tentativa (Redis, efêmeros)

- `throttle:tracking:protocol:<hmac>` (finalidade `throttle-protocol`, protocolo normalizado), `throttle:tracking:
protocol:none` e `throttle:tracking:global`, com `INCR` e expiração na primeira batida. Nada em claro.

## Andamento público (resposta de `GET /me/report`)

```text
PublicStatus = 'RECEIVED' | 'IN_REVIEW' | 'AWAITING_REPORTER' | 'CLOSED' | 'CONCLUDED'

TrackingReport = {
  status: PublicStatus,
  outcome: 'SUBSTANTIATED' | 'PARTIALLY_SUBSTANTIATED' | 'UNSUBSTANTIATED' | null,  // só em CONCLUDED
  replyDeadline: 'AAAA-MM-DD' | null,                                                // só em AWAITING_REPORTER
  category: { code: string, name: string },
  receivedOn: 'AAAA-MM-DD',
  timeline: Array<{ on: 'AAAA-MM-DD', status: PublicStatus }>,                       // ≥ 1 entrada
  canReply: boolean
}
```

### Mapeamento de status (D77)

| Interno               | Público                                     | `outcome`         | `replyDeadline`        | `canReply` |
| --------------------- | ------------------------------------------- | ----------------- | ---------------------- | ---------- |
| `RECEIVED`            | `RECEIVED`                                  | `null`            | `null`                 | `true`     |
| `IN_TRIAGE`           | `IN_REVIEW`                                 | `null`            | `null`                 | `true`     |
| `UNDER_INVESTIGATION` | `IN_REVIEW`                                 | `null`            | `null`                 | `true`     |
| `AWAITING_REPORTER`   | `AWAITING_REPORTER`                         | `null`            | data de `reply_due_at` | `true`     |
| `INVALID`             | `CLOSED`                                    | `null`            | `null`                 | `false`    |
| `CONCLUDED`           | `CONCLUDED`                                 | desfecho          | `null`                 | `false`    |
| `ARCHIVED`            | `CONCLUDED` (com desfecho) / `CLOSED` (sem) | desfecho / `null` | `null`                 | `false`    |

### Linha do tempo

Histórico ordenado → status público de cada `to_status` (`ARCHIVED` herda o anterior) → descarta repetições
consecutivas → `{ on: toReporterDate(created_at), status }`.

## Trilha (ações já no catálogo, sem metadata)

| Ação                      | Recurso      | Quando                                          |
| ------------------------- | ------------ | ----------------------------------------------- |
| `REPORTER_ACCESS_GRANTED` | `REPORT`, id | acesso concedido (mesma transação da decisão)   |
| `REPORTER_ACCESS_DENIED`  | `REPORT`, —  | toda recusa que passou no limite e na validação |
| `REPORTER_REPORT_VIEWED`  | `REPORT`, id | cada consulta do andamento, antes da resposta   |

Ator `REPORTER`, IP e user-agent nulos (D46). `audit-metadata.schemas.ts` não muda.
