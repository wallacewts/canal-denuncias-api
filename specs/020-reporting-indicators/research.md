# Research: Indicadores agregados e exportação

## R1 · Quem vê e com que alcance

- **Decisão**: as três rotas com `@Can(DashboardPolicy, 'read')` (`dashboard.read`: Gestora, DPO, Auditor), sobre todas
  as denúncias, sem `scopeReportsFor` nem bloqueio por conflito.
- **Motivo**: a habilidade já é `global` no catálogo (ACL-01, feature 007). O Auditor não tem alcance em denúncias, então
  um escopo por registro deixaria o painel dele vazio; o bloqueio por conflito protege o conteúdo e o acesso a uma
  denúncia, e os agregados não mostram nenhuma denúncia (com a supressão). Gestora e DPO já veem todas na caixa.
- **Alternativas**: escopo pelo `scopePredicateSql` de `reports.list` (excluiria o Auditor e daria números diferentes por
  pessoa, sem ganho de privacidade); habilidade nova (desnecessária, o catálogo já tem a linha do ACL-01).

## R2 · Período e fuso

- **Decisão**: `from`/`to` como datas `AAAA-MM-DD` (inclusive), os dois juntos ou nenhum; sem eles, os últimos 30 dias
  até hoje (hoje = `toReporterDate(REPORTS_CLOCK.now())`). Limite de 366 dias. Fronteiras calculadas no banco:
  `($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'` até `(($2::date + 1)::timestamp AT TIME ZONE ...)`
  exclusivo, o que usa o índice em `received_at` e respeita qualquer mudança de fuso.
- **Motivo**: o front escolhe datas, não instantes (BRPT-02); granularidade de dia é o máximo permitido (REPT-03); um ano
  cobre o relatório anual. Exigir os dois juntos evita um padrão que dependa do relógio dentro do schema.
- **Alternativas**: instantes ISO (granularidade abaixo de dia, contra a REPT-03); sem limite (consultas sem teto).

## R3 · Base das contagens

- **Decisão**: resumo e linhas de recebidas do CSV contam as denúncias **recebidas** no período, com o estado atual
  (status, desfecho, vencida). Encerradas (série e CSV) contam pela data de `closed_at`. Vencida = aberta (`due_at`
  preenchido só nos status com prazo, CHECK da 011) com `due_at < agora`, como o filtro `overdue` da caixa.
- **Motivo**: uma única base explica todos os números do resumo; a série precisa do fluxo de entrada e de saída por mês.

## R4 · Medianas

- **Decisão**: até a triagem = `min(created_at)` das entradas `to_status = 'IN_TRIAGE'` do histórico menos
  `received_at`; até o encerramento = `closed_at - received_at`. `percentile_cont(0.5)` em segundos, arredondado para
  inteiro; amostra = quantidade de valores não nulos. Amostra menor que 3 → mediana nula e amostra suprimida.
- **Motivo**: o prazo de triagem corre do recebimento (CAT-04); o encerramento já tem coluna própria (D83), mantida no
  arquivamento. O histórico tem índice `(report_id, created_at)`, usado pelo `LATERAL`.

## R5 · Supressão

- **Decisão**: `countCell(n)`: `n` se `n === 0 || n >= 3`, senão `"<3"`. Aplicada a toda contagem (total, grupos,
  vencidas, amostras, meses, células do CSV). Sem supressão complementar.
- **Motivo**: regra literal da REPT-01. O zero não identifica ninguém. A diferenciação (total menos grupos visíveis, ou
  períodos sobrepostos) é risco residual aceito: Gestora e DPO já leem as denúncias e o Auditor só vê metadados (D126).
- **Alternativas**: supressão complementar ou arredondamento aleatório (mudariam a regra do backlog e confundiriam o
  painel; ficam para decisão futura se o RIPD pedir).

## R6 · CSV

- **Decisão**: `text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="indicadores-<from>-a-<to>.csv"`,
  BOM, CRLF, vírgula, aspas duplas quando a célula tem vírgula, aspas, quebra de linha ou espaço nas pontas. Célula de
  texto que começa com `=`, `+`, `-`, `@`, `\t` ou `\r` recebe `'` na frente (OWASP CSV Injection). Colunas
  `date,metric,group,count`; métricas `received`, `received_by_category`, `received_by_reporter_type`, `closed`,
  `closed_by_outcome`; grupo `total` nas linhas de total; categoria pelo nome; enums pelo código. Total de recebidas e de
  encerradas em todo dia (mesmo 0); grupos só quando têm denúncia.
- **Motivo**: o formato longo serve a qualquer planilha e não cresce em colunas com categorias novas; o BOM faz o Excel
  em português ler os acentos. Gerado em memória (até 366 dias × poucas linhas) e devolvido como `StreamableFile`, como o
  download de anexos.
- **Alternativas**: biblioteca de CSV (dependência a mais para 4 colunas); ponto e vírgula (fora da RFC 4180).

## R7 · Índices e consultas

- **Decisão**: `IDX_reports_received_at (received_at)` e `IDX_reports_closed_at (closed_at) WHERE closed_at IS NOT
NULL`. Resumo: `GROUPING SETS ((status), (category_id), (reporter_type), (outcome), ())` numa varredura da faixa;
  medianas numa segunda consulta; as duas numa transação `REPEATABLE READ READ ONLY`. Série: `generate_series` dos meses
  com subconsultas por faixa. CSV: `GROUPING SETS` por dia (data local `(received_at AT TIME ZONE tz)::date`).
- **Motivo**: nenhuma coluna `bytea` no `SELECT`; faixas de data indexadas; poucas idas ao banco.

## R8 · Trilha

- **Decisão**: `REPORTING_VIEWED` = `{ view: 'SUMMARY', from, to }` ou `{ view: 'MONTHLY', months }`;
  `REPORTING_EXPORTED` = `{ from, to }` (datas `AAAA-MM-DD`). Tipo `reporting`, sem `resourceId`. Gravado antes da
  resposta, fora de transação (leitura).
- **Motivo**: a REPT-03 pede o período; o resumo e a série seguem o mesmo padrão. Contagens não vão para a trilha
  (permanente).

## R9 · Divergências com o front (BRPT-01 a BRPT-04)

- **Percentual dentro do SLA** (BRPT-02): não entregue; não há dado gravado de cumprimento do prazo por etapa (o
  `due_at` é recalculado e apagado). Entregues: vencidas e medianas. Proposta: tarefa futura que grave o cumprimento na
  transição.
- **BRPT-01** (painel por perfil com dados da caixa) não depende desta feature: usa a caixa (`GET /reports` com
  filtros).
- **Valores `"<3"`**: o cliente gerado recebe `number | "<3"` em cada contagem; o gráfico da BRPT-03 precisa tratar o
  texto (ex.: barra vazia com rótulo).
- **`from`/`to`**: os dois juntos ou nenhum; datas, não instantes.
