# Feature Specification: Catálogo — categorias, configurações e cálculo do SLA

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado; decisão do usuário)

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Próxima tarefa da ordem do backlog, início do domínio: `docs/tarefas/06-catalog.md`
(CAT-01 a CAT-04). Os IDs, os critérios de aceite e as decisões relevantes do `docs/adr/README.md` (entre elas D14
retenção, D23 SLA suspenso aguardando denunciante, D49 prazo de 5 anos da trilha, D55 catálogo de habilidades, D56
erros com código, D59 a D62 controle de acesso) valem como requisitos. O que já existe (migration `SeedCatalog`,
entidades `Category` e `Setting`, `CatalogPolicy` e `SettingsPolicy`, catálogo de habilidades, auditoria por contexto,
convenções de rota) só é referenciado. O contrato público de categorias precisa ser compatível com o que o front já
implementou contra o simulador (`canal-denuncias-web/specs/002-report-submission-wizard/contracts/mock-api.md`);
divergências viram perguntas."

## Escopo

A feature entrega o catálogo do sistema: a lista pública de categorias usada pelo formulário de denúncia, a gestão
das categorias pelo Administrador, os parâmetros do sistema (prazos de SLA, prazo de resposta do denunciante, janela
de revelação e prazos de retenção) com edição por perfil e leitura tipada para os outros módulos, e o cálculo do
prazo de SLA de uma denúncia conforme o status.

**Tarefas do backlog cobertas**: CAT-01, CAT-02, CAT-03 e CAT-04.

**O que já existe e não é reespecificado**:

- **Dados iniciais (migration `SeedCatalog`)**: as 3 categorias (`DATA_LEAK`, `BAD_SECURITY_PRACTICE`,
  `SUSPICIOUS_ACTIVITY`, com nome, descrição e ordem) e os 7 parâmetros com valores padrão (`sla.triageHours` 72,
  `sla.investigationDays` 30, `reporter.replyDeadlineDays` 30, `identityReveal.windowMinutes` 30,
  `retention.invalidDays` 180, `retention.unsubstantiatedDays` 365, `retention.substantiatedDays` 1825).
- **Tabelas e entidades**: `categories` (código único, nome, descrição opcional, ativa, ordem; `reports` tem chave
  estrangeira para ela) e `settings` (chave, valor, quem alterou e quando).
- **Controle de acesso (feature 007, D59 a D62)**: `CatalogPolicy.manageCategories` (`categories.manage`, ADMIN),
  `SettingsPolicy.sla` (`settings.sla`, ADMIN) e `SettingsPolicy.retention` (`retention.manage`, DPO), negação por
  padrão, teste de convenção das rotas administrativas e negações gravadas como `ACCESS_DENIED`.
- **Auditoria (feature 003)**: ator por contexto (D46), catálogo fechado de ações com `CATEGORY_CREATED`,
  `CATEGORY_UPDATED` e `SETTING_UPDATED` já previstas, metadata sem texto livre (D45).
- **Convenções de rota**: área pública sem cookie, sem identidade e sem parâmetro de caminho; área administrativa com
  sessão e MFA; respostas sem cache por padrão; erros de regra com código estável (D56).

**Fora do escopo**: o uso do cálculo de SLA pelas rotas de denúncia (reports, case-management), o cálculo da data de
expurgo (RET-01) e a tela do front (BADM-06, BADM-07).

## Clarifications

### Session 2026-11-28

- Q: Mudar um prazo de retenção afeta denúncias já encerradas? → A: não; vale só para encerramentos futuros, e as
  datas de expurgo já calculadas não mudam (Q1 = A, FR-016; ponto em aberto nº 4 do backlog decidido).
- Q: Quais limites para os prazos `retention.*`? → A: de 30 a 3.650 dias, para as três chaves (Q2 = A, FR-017).
- As premissas da spec foram aceitas (Administrador e DPO veem todos os parâmetros e editam só os seus; limites dos
  prazos operacionais de FR-008; SLA novo só para os próximos cálculos; mesmo valor sem escrita; tempo corrido em UTC).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Categorias no formulário público (Priority: P1)

Quem vai denunciar abre o formulário e escolhe a categoria entre as ativas, na ordem definida, com nome e descrição.
A lista é igual para todos e pode ficar em cache por pouco tempo.

**Why this priority**: o formulário público (já implementado no front contra o simulador) depende desta lista; é o
primeiro passo do marco MVP.

**Independent Test**: chamar a rota pública sem cookie e conferir o conteúdo, a ordem, o formato e o cabeçalho de
cache; desativar uma categoria e conferir que ela some.

**Acceptance Scenarios**:

1. **Given** as 3 categorias iniciais ativas, **When** alguém pede a lista pública, **Then** recebe uma lista com
   `code`, `name` e `description` de cada uma, na ordem de `sort_order`, sem nenhum outro campo.
2. **Given** uma categoria sem descrição, **When** a lista é pedida, **Then** ela vem com `description: null` (o campo
   está sempre presente).
3. **Given** uma categoria desativada, **When** a lista é pedida, **Then** ela não aparece.
4. **Given** nenhuma categoria ativa, **When** a lista é pedida, **Then** a resposta é uma lista vazia (200).
5. **Given** qualquer pedido à lista, **When** a resposta sai, **Then** traz cache público de curta duração
   (`Cache-Control: public, max-age=60`) e nenhum registro de IP, user-agent ou cabeçalho.

---

### User Story 2 - Gestão das categorias pelo Administrador (Priority: P2)

O Administrador lista todas as categorias (ativas e inativas), cria novas, edita nome, descrição e ordem, e ativa ou
desativa. O código nunca muda depois de criado e nenhuma categoria é excluída, porque denúncias antigas apontam para
ela.

**Why this priority**: marco Produção no backlog; o MVP funciona com as 3 categorias iniciais.

**Independent Test**: com sessão de Administrador, criar, editar, desativar e reativar uma categoria; conferir a trilha
e a lista pública; com outros perfis, conferir a negação.

**Acceptance Scenarios**:

1. **Given** um Administrador, **When** ele cria uma categoria com código, nome, descrição e ordem, **Then** ela é
   criada ativa e a trilha registra `CATEGORY_CREATED`.
2. **Given** um código já usado, **When** o Administrador tenta criar outra categoria com ele, **Then** recebe 409 com
   código estável e nada é criado.
3. **Given** uma categoria existente, **When** o Administrador muda nome, descrição, ordem ou status ativo, **Then** a
   mudança vale e a trilha registra `CATEGORY_UPDATED` com os campos alterados (nomes, nunca valores de texto).
4. **Given** uma categoria, **When** alguém tenta mudar o código, **Then** recebe 400 (campo não aceito) e nada muda.
5. **Given** uma categoria usada por denúncias, **When** o Administrador a desativa, **Then** ela some da lista
   pública e continua ligada às denúncias antigas; não existe operação de exclusão.
6. **Given** um perfil sem `categories.manage` (Gestora, Analista, DPO, Auditor), **When** chama qualquer rota de
   gestão, **Then** recebe 403 e a negação vai para a trilha.

---

### User Story 3 - Parâmetros do sistema por perfil (Priority: P1)

O Administrador ajusta os prazos de SLA, o prazo de resposta do denunciante e a janela de revelação; o DPO ajusta os
prazos de retenção por desfecho. Cada valor tem limites e unidade conhecidos. Os outros módulos leem os valores
tipados, sempre atualizados depois de uma alteração.

**Why this priority**: o cálculo do SLA (US4) e a retenção dependem destes valores; leitura tipada é MVP.

**Independent Test**: com sessão de Administrador e de DPO, ler e alterar parâmetros; conferir recusas de chave
desconhecida, de valor fora do limite e de chave de outro perfil; conferir a trilha e que a leitura interna reflete a
alteração.

**Acceptance Scenarios**:

1. **Given** um Administrador ou um DPO, **When** pede a lista de parâmetros, **Then** recebe todas as chaves com valor,
   unidade, limites e se a pessoa pode editá-la.
2. **Given** um Administrador, **When** altera `sla.triageHours` para um inteiro dentro do limite, **Then** o valor
   muda, a trilha registra `SETTING_UPDATED` com a chave e os valores anterior e novo, e a próxima leitura interna já
   devolve o novo valor.
3. **Given** um valor fora do limite, não inteiro ou de outro tipo, **When** a alteração é enviada, **Then** recebe 400
   sem ecoar o valor e nada muda.
4. **Given** uma chave que não existe no catálogo de parâmetros, **When** a alteração é enviada, **Then** é recusada
   (404) e nada é criado.
5. **Given** um Administrador, **When** tenta alterar `retention.*`, **Then** recebe 403 (e um DPO tentando alterar
   `sla.*`, `reporter.*` ou `identityReveal.*` também); a negação vai para a trilha.
6. **Given** a Gestora, o Analista ou o Auditor, **When** pede a lista ou tenta alterar, **Then** recebe 403.
7. **Given** um DPO, **When** altera um prazo de retenção, **Then** o efeito sobre denúncias já encerradas segue
   FR-016.

---

### User Story 4 - Cálculo do prazo de SLA (Priority: P1)

A tratativa calcula o prazo da equipe conforme o status da denúncia: triagem em horas, investigação em dias,
suspenso enquanto se espera o denunciante (D23) e sem prazo nos status finais.

**Why this priority**: usado por reports e case-management desde o primeiro envio (MVP).

**Independent Test**: testes unitários do cálculo para cada status, com os parâmetros informados.

**Acceptance Scenarios**:

1. **Given** status `RECEIVED` ou `IN_TRIAGE` e início `t`, **When** o prazo é calculado, **Then** é `t` mais
   `sla.triageHours` horas.
2. **Given** status `UNDER_INVESTIGATION` e início `t`, **Then** o prazo é `t` mais `sla.investigationDays` dias.
3. **Given** status `AWAITING_REPORTER` desde `t`, **Then** o prazo da equipe é nulo (suspenso) e o prazo de resposta
   do denunciante é `t` mais `reporter.replyDeadlineDays` dias.
4. **Given** a saída de `AWAITING_REPORTER` em `r` para um status com prazo, **Then** o prazo da equipe é recalculado a
   partir de `r` com o SLA do novo status.
5. **Given** `CONCLUDED`, `INVALID` ou `ARCHIVED`, **Then** o prazo da equipe e o do denunciante são nulos.

---

### Edge Cases

- Duas categorias com a mesma ordem: desempate estável pelo código, para a lista pública não mudar de uma chamada para
  outra.
- Código de categoria fora do formato (minúsculas, espaços, mais de 40 caracteres): 400 sem ecoar o valor.
- Nome ou descrição acima do limite das colunas (80 e 500): 400.
- Edição de categoria inexistente (id bem formado): 404; id malformado: 400.
- Duas alterações simultâneas do mesmo parâmetro: a última vence, e cada uma gera seu registro na trilha com o valor
  anterior que de fato substituiu.
- Leitura interna de um parâmetro ausente do banco (por exemplo, apagado à mão): erro claro na inicialização ou na
  leitura, nunca um valor inventado.
- Alteração de parâmetro com o mesmo valor atual: aceita sem gravar nada nem registrar na trilha.
- Cálculo do SLA com valor fora do limite vindo do banco: recusado (o parâmetro é validado na leitura também).
- Horário de verão e fuso: prazos em horas e dias corridos, em UTC (sem dias úteis).

## Requirements _(mandatory)_

### Functional Requirements

**Categorias públicas (CAT-01)**

- **FR-001**: A rota pública de categorias DEVE devolver só as ativas, ordenadas por `sort_order` (desempate pelo
  código), como uma lista de objetos com exatamente `code`, `name` e `description` (esta sempre presente, `null` quando
  vazia), compatível com o que o portal já consome.
- **FR-002**: A resposta DEVE ter cache público de curta duração (`Cache-Control: public, max-age=60`) — é a única
  resposta pública que pode ir para cache — e NÃO DEVE registrar IP, user-agent nem cabeçalhos; sem auditoria.

**Gestão das categorias (CAT-02)**

- **FR-003**: Só quem tem `categories.manage` (ADMIN) DEVE poder listar todas (ativas e inativas), criar e editar
  categorias; os demais recebem 403 com `ACCESS_DENIED`.
- **FR-004**: Criar DEVE exigir código (maiúsculas, dígitos e sublinhado, até 40), nome (até 80) e ordem; descrição
  opcional (até 500). Código repetido DEVE dar 409 com código estável (D56), também quando a corrida chega ao banco.
- **FR-005**: Editar DEVE aceitar só nome, descrição, ordem e ativo; o código é imutável (campo recusado com 400).
- **FR-006**: NÃO DEVE existir exclusão de categoria; desativar a tira da lista pública e não afeta denúncias antigas.
- **FR-007**: Criação e edição DEVEM registrar `CATEGORY_CREATED` e `CATEGORY_UPDATED` na mesma transação, com o id da
  categoria e, na edição, só os nomes dos campos alterados e o novo estado de `active` (sem texto).

**Parâmetros (CAT-03)**

- **FR-008**: DEVE existir um catálogo fechado de parâmetros, com tipo, unidade, limites e habilidade de edição por
  chave: `sla.triageHours` (horas, 1 a 720), `sla.investigationDays` (dias, 1 a 365), `reporter.replyDeadlineDays`
  (dias, 1 a 180), `identityReveal.windowMinutes` (minutos, 5 a 1440) editáveis com `settings.sla`; e
  `retention.invalidDays`, `retention.unsubstantiatedDays`, `retention.substantiatedDays` editáveis com
  `retention.manage`, nos limites de FR-017.
- **FR-009**: Chave fora do catálogo DEVE ser recusada (404) e nunca criada; valor fora do tipo ou do limite DEVE dar
  400 sem ecoar o valor.
- **FR-010**: Ler a lista DEVE exigir `settings.sla` ou `retention.manage`; a resposta traz cada chave com valor,
  unidade, limites, data da última alteração (`updatedAt`) e se quem pede pode editá-la (L1 do analyze). Alterar DEVE
  exigir a habilidade da chave; sem ela, 403 com
  `ACCESS_DENIED`.
- **FR-011**: A alteração DEVE gravar quem alterou e quando, e registrar `SETTING_UPDATED` na mesma transação com a
  chave e os valores anterior e novo (só números).
- **FR-012**: Os outros módulos DEVEM ler os parâmetros por uma leitura tipada por chave (o tipo do valor vem do
  catálogo), validada também na leitura, com cache em memória invalidado na alteração.
- **FR-013**: Em mais de uma instância da API, a alteração DEVE passar a valer nas outras em no máximo 60 segundos
  (o cache não pode servir valor velho indefinidamente).
- **FR-014**: Alteração com o mesmo valor atual DEVE ser aceita sem escrita nem registro na trilha.
- **FR-015**: Mudança de prazo de SLA DEVE valer para os próximos cálculos de prazo; prazos já calculados não são
  recalculados.
- **FR-016**: Mudança de prazo de retenção DEVE valer só para encerramentos futuros: a data de expurgo
  (`retention_until`) já calculada para denúncias encerradas não muda (Q1 = A; ponto em aberto nº 4 do backlog,
  decidido).
- **FR-017**: Os prazos de retenção (`retention.invalidDays`, `retention.unsubstantiatedDays`,
  `retention.substantiatedDays`) DEVEM ficar entre 30 e 3.650 dias, inteiros (Q2 = A).

**Cálculo do SLA (CAT-04)**

- **FR-018**: DEVE existir um cálculo puro (sem banco, sem relógio próprio) que, dado o status, o momento de início e os
  parâmetros, devolve o prazo da equipe e o prazo de resposta do denunciante, conforme os cenários da US4.
- **FR-019**: `AWAITING_REPORTER` DEVE suspender o prazo da equipe (nulo) e ativar o prazo do denunciante (D23); ao
  sair dele, o prazo da equipe é recalculado a partir do momento da retomada com o SLA do novo status.
- **FR-020**: Status finais (`CONCLUDED`, `INVALID`, `ARCHIVED`) DEVEM ter os dois prazos nulos.
- **FR-021**: Prazos em tempo corrido e UTC; horas e dias somados como intervalos fixos.

**Testes**

- **FR-022**: Testes escritos antes e falhando primeiro (princípio VII) para: lista pública (conteúdo, ordem, formato,
  cache, sem registro de IP), permissões de cada rota administrativa por perfil, imutabilidade do código, catálogo e
  limites de parâmetros, trilha sem texto (inclusive com entradas curtas como `XQZ`), invalidação do cache e cada
  status do cálculo de SLA.

### Privacy & Security _(mandatory)_

- **Personal or sensitive data handled**: nenhum dado pessoal nem conteúdo de denúncia. Categorias e parâmetros são
  configuração da empresa; a gestão grava só o id de quem alterou e quando.
- **Anonymity impact**: uma rota pública (`GET /api/public/v1/categories`), sem parâmetro de caminho nem query, sem
  cookie e sem registro de IP, user-agent ou cabeçalho (princípio I); o cache público é seguro porque a resposta é
  igual para todos e não depende de quem pede.
- **Encryption**: N/A: nenhum campo sensível (nomes e descrições de categoria e números de prazo são públicos ou de
  configuração).
- **Access**: categorias só com `categories.manage` (ADMIN); parâmetros com a habilidade da chave (`settings.sla` para
  ADMIN, `retention.manage` para DPO); leitura da lista de parâmetros com uma das duas; negação por padrão e
  `ACCESS_DENIED` na trilha (D59 a D62). Sem escopo por registro (não há denúncia envolvida).
- **Audit events**: `CATEGORY_CREATED` (id), `CATEGORY_UPDATED` (id, nomes dos campos alterados, novo `active`),
  `SETTING_UPDATED` (chave, valor anterior e novo, só números), todos na mesma transação; nenhum texto de nome ou
  descrição na metadata.
- **Retention**: os parâmetros `retention.*` definem o prazo de expurgo das denúncias (D14); esta feature só os guarda
  e valida — o cálculo da data de expurgo é da RET-01 e o efeito de uma mudança segue FR-016. Os registros da trilha
  seguem a guarda de 5 anos (D49).

### Key Entities

- **Categoria**: código imutável, nome, descrição opcional, ativa e ordem de exibição. Já existe; nunca é excluída.
- **Parâmetro**: chave do catálogo fechado, valor numérico, quem alterou e quando. Já existe com os valores padrão.
- **Catálogo de parâmetros**: para cada chave, tipo, unidade, limites e habilidade que permite editar (novo, em código).
- **Prazos de uma denúncia**: prazo da equipe (`due_at`) e prazo de resposta do denunciante, derivados do status, do
  início e dos parâmetros.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: A lista pública é aceita sem mudança pelo validador do portal (formato do simulador): 100% dos itens com
  `code` e `name` preenchidos e `description` texto ou `null`, na ordem de `sort_order`.
- **SC-002**: Nenhuma resposta da rota pública gera registro com IP, user-agent ou cabeçalho, em 100% dos pedidos
  testados, inclusive com `X-Forwarded-For`.
- **SC-003**: Para os 5 perfis, cada rota administrativa de categorias e parâmetros responde exatamente conforme a
  matriz (permitido ou 403 com `ACCESS_DENIED`) em 100% das combinações testadas.
- **SC-004**: 100% das alterações aceitas geram exatamente um registro na trilha, sem nenhum texto de nome, descrição
  ou valor recebido; 100% das recusas não alteram nada.
- **SC-005**: Depois de uma alteração, a leitura interna na mesma instância devolve o novo valor na chamada seguinte;
  em outra instância, em até 60 segundos.
- **SC-006**: O cálculo de SLA acerta 100% dos casos de teste, com pelo menos um caso por status e o caso de retomada
  depois de `AWAITING_REPORTER`.

## Assumptions

- O formato da lista pública segue o simulador do front: lista simples (sem envelope), `description` presente e `null`
  quando vazia, `Cache-Control: public, max-age=60`. Os códigos reais (`DATA_LEAK` etc.) substituem os do simulador
  (`SIMULADA_*`), que não são contrato.
- A edição de categorias inclui reordenar (`sort_order`) e ativar/desativar, como pede a tela BADM-07 do front.
- Limites de SLA e prazos operacionais (FR-008) são padrões razoáveis, configuráveis só por código; `sla.triageHours`
  de 1 a 720 vem do backlog.
- Administrador e DPO veem todos os parâmetros, cada um editando só os seus (a tela BADM-06 mostra os dois grupos).
- Chave desconhecida responde 404 (o recurso `settings/:key` não existe); o backlog fala em "recusada".
- Prazos em tempo corrido (sem calendário de dias úteis nem feriados).
- O cache entre instâncias é resolvido com expiração curta (FR-013), sem infraestrutura nova; o mecanismo exato é do
  plano.
- Nenhuma tabela nova: as colunas existentes bastam; se o plano precisar de restrição nova no banco (por exemplo, CHECK
  do formato do código), entra por migration revisada.
