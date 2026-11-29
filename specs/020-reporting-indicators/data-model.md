# Data Model: Indicadores agregados e exportação

Nenhuma tabela nova. A feature só lê colunas em claro e adiciona dois índices.

## Leituras

| Tabela                  | Colunas lidas                                                                             | Observação                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `reports`               | `received_at`, `closed_at`, `status`, `outcome`, `reporter_type`, `category_id`, `due_at` | nunca `content_enc`, `wrapped_dek`, `protocol`, `id` na resposta |
| `report_status_history` | `report_id`, `to_status`, `created_at`                                                    | nunca `justification_enc`                                        |
| `categories`            | `id`, `code`, `name`, `active`, `sort_order`                                              | nomes podem sair no resumo e no CSV                              |

Denúncias expurgadas (D113) mantêm todas essas colunas e o histórico: continuam contando.

## Índices novos (migration `ReportingIndexes`)

| Índice                    | Definição                                         | Uso                                   |
| ------------------------- | ------------------------------------------------- | ------------------------------------- |
| `IDX_reports_received_at` | `reports (received_at)`                           | faixa do período (resumo, CSV, série) |
| `IDX_reports_closed_at`   | `reports (closed_at) WHERE closed_at IS NOT NULL` | encerradas por mês e por dia          |

Os dois entram também como `@Index` na entidade `Report` (o `migration:generate` não pode acusar divergência).

## Valores derivados

- **Célula de contagem** (`CountCell`): `number` (0 ou ≥ 3) ou `"<3"`.
- **Mediana** (`{ medianSeconds: number | null, sample: CountCell }`): segundos inteiros; nula quando a amostra < 3.
- **Período** (`{ from, to, timeZone }`): datas `AAAA-MM-DD`, `timeZone` fixo `America/Sao_Paulo`.
- **Mês** (`AAAA-MM`) e **dia** (`AAAA-MM-DD`) sempre no fuso de São Paulo.

## Metadata da trilha

| Ação                 | Formato                                                                 |
| -------------------- | ----------------------------------------------------------------------- |
| `REPORTING_VIEWED`   | `{ view: 'SUMMARY', from, to }` ou `{ view: 'MONTHLY', months: 1..24 }` |
| `REPORTING_EXPORTED` | `{ from, to }`                                                          |

Tipo de recurso `reporting`, sem `resourceId`.
