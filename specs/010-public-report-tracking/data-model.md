# Data Model: Acompanhamento público da denúncia

Nenhuma tabela nova. Uma coluna nova em `reports`; o resto é estado efêmero no Redis ou projeção de leitura.

## `reports` (existe) — mudança da migration `ReporterTracking`

| Coluna         | Tipo          | Regra                                                                                                                                             |
| -------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reply_due_at` | `timestamptz` | Nulo, exceto em `AWAITING_REPORTER`. CHECK `CHK_reports_reply_due_at_awaiting`: `("status" = 'AWAITING_REPORTER') = ("reply_due_at" IS NOT NULL)` |

- Entidade: `Report.replyDueAt: Date | null` (`@Column({ type: 'timestamptz', nullable: true })`) e o `@Check`
  correspondente em `src/modules/reports/entities/report.entity.ts`.
- Gravação: só pela transição de status (CASE-01, feature futura), com `computeDeadlines(...).reporterReplyDueAt` no
  mesmo `UPDATE` do status; ao sair de `AWAITING_REPORTER`, volta a nulo. Nesta feature, só testes preparam o valor.
- `up()`: adiciona a coluna; preenche linhas já em `AWAITING_REPORTER` (último histórico para esse status, ou
  `received_at`, + `reporter.replyDeadlineDays` dias); cria o CHECK. `down()`: remove o CHECK e a coluna. Nenhum enum
  recriado.
- Colunas lidas pela PUB-01: `id`, `protocol` (UNIQUE, CHECK de formato), `access_key_hash` (fora das leituras padrão;
  `addSelect`), `shredded_at`. Pela guarda: `id`, `shredded_at`. Pela PUB-03: `status`, `outcome`, `reply_due_at`,
  `received_at`, `category_id` (join em `categories.code`, `categories.name`). Nunca `content_enc` nem `wrapped_dek`.

## `report_status_history` (existe) — só leitura

- Linha do tempo: `to_status`, `created_at`, ordenadas por `(created_at, id)` (índice `(report_id, created_at)` já
  existe). Nunca `justification_enc`, `actor_type`, `actor_user_id` ou `outcome` na resposta pública.

## Credencial do denunciante (não persistida)

JWT HS256 (D74):

| Claim / cabeçalho | Valor                                       |
| ----------------- | ------------------------------------------- |
| `typ`             | `reporter+jwt`                              |
| `alg`             | `HS256` (único aceito)                      |
| `iss`             | `canal-denuncias-api`                       |
| `aud`             | `reporter`                                  |
| `sub`             | id da denúncia (UUID)                       |
| `iat`, `exp`      | emissão e emissão + 900 s (`REPORTS_CLOCK`) |
| `jti`             | aleatório, gerado pelo `JwtSigner`          |

Contexto na requisição depois da guarda: `ReporterContext = { reportId: string; jti: string; exp: number }`.

## Marca de revogação (Redis, efêmera)

- Chave `tracking:revoked:<jti>`, valor `1`, expiração = `exp` − agora (no máximo 15 min). Nada além do `jti`.

## Contadores de tentativa (Redis, efêmeros)

- `throttle:tracking:protocol:<hmac>` e `throttle:tracking:global` (prefixo do `RedisThrottlerStorage`), com `INCR` e
  expiração na primeira batida (janela fixa). `<hmac>` = HMAC-SHA-256 hex com a chave da finalidade `throttle-protocol`
  sobre o protocolo normalizado. Nenhum IP, protocolo ou chave em claro.

## Andamento público (projeção, resposta de `GET /me/report`)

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

Histórico ordenado → status público de cada `to_status` (`ARCHIVED` herda o anterior) → descarta entradas consecutivas
com o mesmo status público → `{ on: toReporterDate(created_at), status }`.

## Trilha (ações já no catálogo, sem metadata)

| Ação                      | Recurso      | Quando                                          |
| ------------------------- | ------------ | ----------------------------------------------- |
| `REPORTER_ACCESS_GRANTED` | `REPORT`, id | acesso concedido (mesma transação da decisão)   |
| `REPORTER_ACCESS_DENIED`  | nenhum       | toda recusa que passou na validação e no limite |
| `REPORTER_REPORT_VIEWED`  | `REPORT`, id | cada consulta do andamento, antes da resposta   |

Ator `REPORTER`, IP e user-agent nulos (D46). Nenhuma ação nova; `audit-metadata.schemas.ts` não muda.
