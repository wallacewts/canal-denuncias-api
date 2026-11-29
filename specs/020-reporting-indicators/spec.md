# Feature Specification: Indicadores agregados e exportação

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Item 15 do backlog (`docs/tarefas/15-reporting.md`): REPT-01 resumo de indicadores,
REPT-02 série mensal e REPT-03 exportação CSV. Pontos de atenção: só agregados, nunca conteúdo de denúncia; supressão de
contagens pequenas (anonimato); escopo por perfil; fuso `America/Sao_Paulo` para agrupar por mês; desempenho com índices e
sem varrer conteúdo cifrado; auditoria das leituras e da exportação; CSV seguro contra injeção de fórmula; `no-store`;
contrato OpenAPI com schemas de resposta declarados. O front vai construir o painel (BRPT-01 a BRPT-04)."

## Escopo

A feature dá à Gestora de compliance, ao DPO e ao Auditor uma visão agregada do canal: quantas denúncias chegaram num
período e como estão (status, categoria, tipo de denunciante, desfecho, vencidas), quanto tempo levam até a triagem e até
o encerramento, a evolução mês a mês e um arquivo CSV com os mesmos números por dia. Nenhuma resposta traz uma linha por
denúncia, um protocolo ou qualquer conteúdo, e grupos com menos de 3 denúncias aparecem como `"<3"`.

**Tarefas do backlog cobertas**: REPT-01, REPT-02 e REPT-03.

**O que já existe e não é reespecificado**:

- **Habilidade** (feature 007, ACL-01): `dashboard.read` (global) para `COMPLIANCE_MANAGER`, `DPO` e `AUDITOR`, com a
  política `DashboardPolicy.read` e o tipo de recurso `reporting` na trilha. Sem a habilidade, 403 com `ACCESS_DENIED`.
- **Ações da trilha**: `REPORTING_VIEWED` e `REPORTING_EXPORTED` já estão no catálogo, sem formato de metadata (esta
  feature define).
- **Dados em claro da denúncia** (features 009, 011, 016): categoria, tipo de denunciante, status, desfecho, recebimento,
  prazo da equipe (`due_at`), encerramento (`closed_at`) e o histórico de status (`report_status_history`) ficam em claro e
  sobrevivem ao expurgo (D113): denúncias expurgadas continuam contando.
- **Fuso** (D69): `America/Sao_Paulo` para datas mostradas e exportadas.
- **`no-store`** (D64) em toda resposta administrativa.

**Fora do escopo**: percentual dentro do SLA (pedido pela BRPT-02 do front, sem dado gravado que o sustente; ver
Clarifications), cruzamentos entre dimensões (categoria × tipo × mês), indicadores por pessoa da equipe, indicadores de
identificação ou de revelação de identidade, agendamento ou envio de relatórios por e-mail e qualquer tela do front.

## Clarifications

### Session 2026-11-29

Pontos resolvidos sem perguntar ao usuário, a partir do backlog da API, do backlog do front (BRPT-01 a BRPT-04) e das
decisões registradas:

- Q: O backlog pede supressão de células pequenas? → A: Sim (REPT-01): grupos com menos de 3 denúncias saem como `"<3"`,
  nas três rotas. Grupo sem nenhuma denúncia sai como `0` (não há ninguém a identificar; o `"<3"` vale para 1 e 2).
- Q: A supressão vale também para as medianas de tempo? → A: Sim: mediana calculada sobre menos de 3 denúncias sai como
  nula (uma mediana de 1 ou 2 valores revela o tempo de uma denúncia), com a amostra suprimida como `"<3"`.
- Q: Quem vê o quê? → A: Os três perfis com `dashboard.read` veem os mesmos números, sobre todas as denúncias da empresa.
  A habilidade é global (catálogo da feature 007): o Auditor não tem alcance em denúncias, e o bloqueio por conflito de
  interesse protege o conteúdo de uma denúncia, que os agregados não mostram. Analista e Administrador recebem 403.
- Q: Quais denúncias entram num período? → A: As recebidas no período (data de recebimento no fuso de São Paulo, de
  `from` a `to`, inclusive). Status, desfecho e vencidas são o estado atual dessas denúncias. Na série mensal e no CSV, as
  encerradas contam no mês (ou dia) do encerramento.
- Q: O que é "tempo até a triagem"? → A: Do recebimento até a primeira entrada em triagem (`IN_TRIAGE`) no histórico; o
  prazo de triagem do SLA corre a partir do recebimento (CAT-04). "Até o encerramento": do recebimento até a data de
  encerramento (`CONCLUDED` ou `INVALID`; o arquivamento mantém a data).
- Q: O que é "vencida"? → A: Denúncia aberta com prazo da equipe já passado (a mesma regra do filtro `overdue` da caixa,
  REP-03). Aguardando o denunciante não vence (D23).
- Q: Período padrão e limites? → A: `from` e `to` são datas (`AAAA-MM-DD`); sem elas, os últimos 30 dias até hoje. O
  período tem no máximo 366 dias (um ano, inclusive bissexto). A série mensal aceita de 1 a 24 meses, padrão 12, contando
  o mês corrente.
- Q: O front pede "percentual dentro do SLA" (BRPT-02). Entra? → A: Não nesta feature. O prazo da equipe é recalculado a
  cada mudança de status e apagado no encerramento (CAT-04, D83), então não há registro de se cada etapa cumpriu o prazo;
  calcular com os parâmetros atuais daria número errado quando o parâmetro muda. A API entrega a quantidade de vencidas e
  as medianas; a divergência fica registrada no contrato para o front, e o indicador pede uma tarefa própria (gravar o
  cumprimento do prazo na transição).
- Q: Formato do CSV? → A: RFC 4180 (vírgula, aspas duplas, CRLF), UTF-8 com BOM (o Excel em português abre com
  acentos), uma linha por dia, indicador e grupo, só com valores por dia e a mesma supressão. Célula de texto que começa
  com `=`, `+`, `-`, `@`, tabulação ou retorno de carro ganha um apóstrofo na frente (injeção de fórmula).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Resumo de indicadores de um período (Priority: P1) 🎯 MVP

A Gestora de compliance, o DPO ou o Auditor escolhe um período e vê quantas denúncias chegaram, quantas estão em cada
status, em cada categoria, de cada tipo de denunciante e com cada desfecho, quantas estão vencidas e quanto tempo, na
mediana, levaram até a triagem e até o encerramento. Grupos pequenos aparecem como `"<3"`.

**Why this priority**: é o indicador que a gestão e a DPO usam para acompanhar o canal (REPT-01) e a base das outras duas
rotas.

**Independent Test**: preparar denúncias com recebimento, status, categoria, tipo, desfecho, prazo e histórico
conhecidos; pedir o resumo do período e conferir cada total, a supressão, as medianas e o registro na trilha.

**Acceptance Scenarios**:

1. **Given** 5 denúncias recebidas no período (3 de uma categoria, 2 de outra), **When** a Gestora pede o resumo,
   **Then** o total é 5, a primeira categoria mostra 3 e a segunda `"<3"`, e os status, tipos e desfechos sem denúncia
   mostram 0.
2. **Given** denúncias recebidas antes e depois do período (na virada do dia em São Paulo), **When** o resumo é pedido,
   **Then** só as recebidas entre 00:00 de `from` e 23:59:59 de `to` no fuso de São Paulo contam.
3. **Given** 4 denúncias triadas em 1, 2, 3 e 10 horas e 2 encerradas, **When** o resumo é pedido, **Then** a mediana até
   a triagem é de 2,5 horas (em segundos) com amostra 4, e a mediana até o encerramento é nula com amostra `"<3"`.
4. **Given** denúncias abertas com prazo vencido, uma aguardando o denunciante e uma encerrada, **When** o resumo é
   pedido, **Then** "vencidas" conta só as abertas com prazo passado, com a mesma supressão.
5. **Given** uma denúncia expurgada recebida no período, **When** o resumo é pedido, **Then** ela conta normalmente.
6. **Given** um Analista ou um Administrador, **When** pede o resumo, **Then** recebe 403 e a negação vai para a trilha;
   **Given** a Gestora, o DPO ou o Auditor, **When** pede, **Then** recebe 200 e a leitura grava `REPORTING_VIEWED` com o
   período.
7. **Given** só `from` ou só `to`, `from` depois de `to`, período acima de 366 dias, data inválida ou parâmetro desconhecido, **When** pede,
   **Then** 400 sem ecoar o valor recebido.

---

### User Story 2 - Série mensal (Priority: P2)

O mesmo público vê, para os últimos N meses (padrão 12, contando o atual), quantas denúncias foram recebidas e quantas
foram encerradas em cada mês, com a mesma supressão, para montar o gráfico e a tabela do painel.

**Why this priority**: mostra tendência (REPT-02); depende das mesmas regras do resumo.

**Independent Test**: preparar denúncias recebidas e encerradas em meses conhecidos (incluindo a virada do mês em São
Paulo) e conferir cada mês da série, a ordem, a supressão e a trilha.

**Acceptance Scenarios**:

1. **Given** `months=3`, **When** a série é pedida, **Then** vêm exatamente 3 meses, do mais antigo ao atual, no formato
   `AAAA-MM`, mesmo os meses sem denúncia (com 0).
2. **Given** uma denúncia recebida às 23h30 de 31/01 em São Paulo (02:30 de 01/02 em UTC), **When** a série é pedida,
   **Then** ela conta em janeiro.
3. **Given** um mês com 2 encerradas e 7 recebidas, **When** a série é pedida, **Then** o mês mostra `received: 7` e
   `closed: "<3"`.
4. **Given** `months` fora de 1 a 24, **When** pede, **Then** 400. A leitura grava `REPORTING_VIEWED` com a quantidade de
   meses; Analista e Administrador recebem 403.

---

### User Story 3 - Exportação CSV (Priority: P3)

O mesmo público baixa um CSV do período com os números por dia: recebidas (total, por categoria e por tipo de
denunciante) e encerradas (total e por desfecho), com a mesma supressão, pronto para abrir numa planilha sem risco de
fórmula embutida.

**Why this priority**: atende relatórios externos (REPT-03, marco Evolução); reaproveita as regras do resumo.

**Independent Test**: preparar denúncias em dias conhecidos, uma categoria com nome que começa com `=`, baixar o CSV e
conferir cabeçalho, linhas, supressão, neutralização da fórmula, cabeçalhos HTTP e a trilha.

**Acceptance Scenarios**:

1. **Given** um período de 3 dias, **When** a Gestora exporta, **Then** recebe `text/csv; charset=utf-8`, anexo com nome
   `indicadores-<from>-a-<to>.csv`, `no-store`, BOM, cabeçalho `date,metric,group,count` e, para cada dia, as linhas de
   total de recebidas e de encerradas (mesmo com 0) e as linhas por grupo só dos grupos com denúncia.
2. **Given** uma categoria chamada `=HYPERLINK("x")`, **When** exporta, **Then** a célula sai como `"'=HYPERLINK(""x"")"`
   e nenhuma célula começa com `=`, `+`, `-` ou `@`.
3. **Given** grupos com 1 ou 2 denúncias num dia, **When** exporta, **Then** a contagem sai como `<3`.
4. **Given** a exportação, **When** termina, **Then** grava `REPORTING_EXPORTED` com `from` e `to`; Analista e
   Administrador recebem 403; parâmetros inválidos dão 400 como no resumo.

---

### Edge Cases

- Período sem nenhuma denúncia: total 0, todos os grupos 0, medianas nulas com amostra 0.
- Categoria desativada com denúncias no período: aparece; categoria ativa sem denúncias: aparece com 0; desativada sem
  denúncias: não aparece.
- Denúncia arquivada: status `ARCHIVED` no resumo; continua encerrada na data do encerramento original.
- Denúncia em `INVALID` encerra sem desfecho: conta em "encerradas" e não em desfecho.
- Denúncia que nunca passou por triagem (ainda recebida): fora da amostra da mediana até a triagem.
- Virada de mês e de dia: sempre no fuso de São Paulo (sem horário de verão hoje, mas o cálculo usa o fuso do banco, não
  um deslocamento fixo).
- `to` no futuro: aceito; não há denúncias futuras.
- Muitas denúncias: as consultas usam só colunas em claro e índices por data; nada é decifrado.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: O sistema DEVE oferecer o resumo de um período com: total; contagem por status (todos os 7); por categoria;
  por tipo de denunciante (todos os 3); por desfecho (todos os 3); vencidas; mediana do tempo até a triagem e até o
  encerramento, com a amostra de cada mediana.
- **FR-002**: Toda contagem DEVE sair como número inteiro quando for 0 ou pelo menos 3, e como o texto `"<3"` quando for
  1 ou 2. Mediana com amostra menor que 3 DEVE sair nula.
- **FR-003**: O período DEVE ser dado por datas `from` e `to` (inclusive, as duas juntas) no fuso `America/Sao_Paulo`;
  sem elas, os últimos 30 dias até hoje; só uma delas, `from` depois de `to` ou período acima de 366 dias DEVE dar 400.
- **FR-004**: O sistema DEVE oferecer a série mensal dos últimos `months` meses (1 a 24, padrão 12, contando o atual), com
  recebidas e encerradas por mês, todos os meses presentes, em ordem crescente, agrupados no fuso de São Paulo.
- **FR-005**: O sistema DEVE oferecer o CSV do período com granularidade de dia: por dia, recebidas (total, por categoria,
  por tipo de denunciante) e encerradas (total, por desfecho), com a mesma supressão e o mesmo limite de período.
- **FR-006**: O CSV DEVE seguir a RFC 4180, em UTF-8 com BOM, e neutralizar com apóstrofo toda célula de texto que comece
  com `=`, `+`, `-`, `@`, tabulação ou retorno de carro.
- **FR-007**: As três rotas DEVEM exigir `dashboard.read`; sem ela, 403 com `ACCESS_DENIED` na trilha.
- **FR-008**: O resumo e a série DEVEM gravar `REPORTING_VIEWED` (com a visão e o período ou a quantidade de meses) e a
  exportação `REPORTING_EXPORTED` (com o período), antes da resposta.
- **FR-009**: Denúncias expurgadas DEVEM continuar contando em todos os indicadores.
- **FR-010**: O contrato OpenAPI DEVE declarar os parâmetros e o schema de cada resposta (o JSON do resumo e da série e o
  `text/csv` da exportação).

### Privacy & Security _(mandatory)_

- **PS-001**: Nenhuma resposta DEVE conter id, protocolo, conteúdo, data exata ou qualquer linha que corresponda a uma
  denúncia; só contagens, medianas e nomes de categoria.
- **PS-002**: As consultas DEVEM usar só colunas em claro; nada é decifrado e nenhuma chave é pedida ao Vault.
- **PS-003**: A trilha DEVE guardar só a visão, as datas do período e a quantidade de meses (nunca contagens por grupo).
- **PS-004**: Toda resposta DEVE ser `no-store`.
- **PS-005**: O CSV NÃO DEVE permitir execução de fórmula ao ser aberto numa planilha.
- **PS-006**: Nenhuma célula de 1 ou 2 denúncias DEVE sair com a contagem exata em nenhuma rota (a diferenciação entre
  períodos é risco aceito, D126).

### Key Entities _(include if feature involves data)_

- **Célula de contagem**: inteiro (0 ou ≥ 3) ou o texto `"<3"`.
- **Resumo**: período, instante de geração, total, grupos por status, categoria, tipo e desfecho, vencidas e medianas.
- **Série mensal**: lista de meses `AAAA-MM` com recebidas e encerradas.
- **Exportação**: arquivo CSV com `date,metric,group,count`.

Nenhuma tabela nova. Índices por data de recebimento e de encerramento em `reports`.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Em teste, nenhum valor 1 ou 2 aparece como número em nenhuma das três rotas, para qualquer dimensão.
- **SC-002**: Em teste, as contagens batem com os dados preparados, inclusive na virada de dia e de mês em São Paulo.
- **SC-003**: Em teste, nenhuma resposta contém id, protocolo ou trecho de relato das denúncias preparadas.
- **SC-004**: Em teste, nenhuma célula do CSV começa com `=`, `+`, `-` ou `@`.
- **SC-005**: As consultas de período usam índice por data (plano conferido no Postgres) e não leem colunas cifradas.
- **SC-006**: Cada leitura e exportação gera exatamente um registro na trilha, com metadata dentro do schema.

## Assumptions

- Uma empresa só (D02): não há recorte por unidade.
- O volume é de milhares de denúncias, não milhões: as agregações rodam na hora, sem tabela materializada nem cache.
- Os nomes de categoria não são dado pessoal e podem sair nos indicadores e no CSV.
- O risco de diferenciação (comparar períodos que diferem em um dia, ou o total com a soma dos grupos visíveis, para
  deduzir um grupo suprimido) é residual: quem consulta (Gestora e DPO) já lê as denúncias na caixa, e o Auditor só vê
  metadados na trilha. A supressão segue a regra do backlog (células, não supressão complementar); risco aceito pelo
  usuário (D126): só o Auditor ganha informação, cada consulta grava o período na trilha e o risco consta no RIPD.
