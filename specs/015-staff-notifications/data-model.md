# Data Model: Notificações da equipe por e-mail

Sem tabela nova e sem migration. A feature só lê o banco e grava jobs no Redis.

## Lido do Postgres

| Tabela                 | Campos                                    | Uso                                                  |
| ---------------------- | ----------------------------------------- | ---------------------------------------------------- |
| `users`                | `id`, `email`, `status`                   | destinatários; endereço e situação lidos no envio    |
| `user_roles`           | `user_id`, `role`                         | Gestoras, Analistas, DPOs                            |
| `reports`              | `id`, `assigned_to_id`, `due_at`          | responsável da mensagem; contagem do resumo          |
| `report_access_blocks` | `report_id`, `user_id`, `released_at`     | exclusão por bloqueio ativo (destinatários e resumo) |
| `report_assignments`   | `id` (via `RETURNING` no `INSERT` da 011) | id do evento de atribuição (idempotência)            |

## Job `send` (fila `notifications`)

`jobPayloadSchema({ kind, userId, overdue?, dueSoon? })`:

| Campo     | Tipo                    | Observação      |
| --------- | ----------------------- | --------------- |
| `kind`    | enum `NotificationKind` | tipo do aviso   |
| `userId`  | UUID                    | destinatário    |
| `overdue` | número inteiro ≥ 0      | só `SLA_DIGEST` |
| `dueSoon` | número inteiro ≥ 0      | só `SLA_DIGEST` |

`jobId = notify.<kind>.<idDoEvento>.<userId>` (resumo: `notify.SLA_DIGEST.<AAAA-MM-DD>.<userId>`). Opções padrão da fila
(5 tentativas, intervalo exponencial a partir de 5 s, histórico limitado).

## Job `sla-digest` (fila `notifications`)

Payload vazio (`jobPayloadSchema({})`), criado pelo agendamento `notifications-sla-digest`.

## Estados do job `send`

`ativo → concluído (enviado | ignorado: pessoa não ativa ou inexistente)` ou `→ nova tentativa (falha de SMTP, erro
genérico com o código) → falho` após as tentativas.
