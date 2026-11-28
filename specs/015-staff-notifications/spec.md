# Feature Specification: Notificações da equipe por e-mail

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-28

**Status**: Approved (decisões do usuário em 2026-11-28: `nodemailer`, `@nestjs/event-emitter`, enfileirar depois do
commit sem outbox, Gestoras para mensagem sem responsável, tipos e modelos da revelação nesta feature)

**Input**: User description: "Próximo item do backlog: `docs/tarefas/13-notifications.md` (NOT-01 a NOT-03), mais a
MSG-05 (`docs/tarefas/10-messages.md`, aviso de nova mensagem, que dependia do NOT-02) e o aviso ao atribuir citado na
feature 011. Regra do backlog: nenhum e-mail contém protocolo, trecho do relato, categoria ou nome de envolvido; usuário
bloqueado ou desativado não recebe. O job diário (NOT-03) roda numa instância só, no fuso `America/Sao_Paulo`.
Eventos: atribuição (011), mensagem nova (012), prazos/SLA (008, `computeDeadlines`, `SettingsService`). Reaproveitar o
padrão de fila da feature 013 (primeiro processador BullMQ, no processo da API)."

## Escopo

A feature avisa a equipe interna, por e-mail, de que há trabalho esperando no backoffice, sem levar nenhum dado da
denúncia. O e-mail diz só o tipo do aviso e traz um link genérico para o backoffice; quem recebe entra, faz login e vê o
que precisa pelas telas que já existem. O denunciante nunca recebe e-mail (D06).

**Tarefas do backlog cobertas**: NOT-01, NOT-02 (nova denúncia, atribuição, mensagem do denunciante), NOT-03 e MSG-05.
Os avisos de pedido e de decisão de revelação de identidade (NOT-02, IDV-02) entram com os tipos de evento, os modelos e
os destinatários (DPOs ativos; quem pediu); quem terminar por último entre a 014 e a 015 liga o serviço da revelação aos
eventos (decisão do usuário).

**O que já existe e não é reespecificado**:

- **Fila** (feature 001, D30, TRV-05): fila `notifications` já registrada, padrões de tentativas e intervalo crescente,
  payload só com UUID, enum e número (`jobPayloadSchema`/`addValidatedJob`), jobs agendados pelo próprio BullMQ (uma
  execução por disparo em qualquer número de instâncias, sem `@nestjs/locks`), handler com ator sistema (`systemJob`).
- **Processador no processo da API** (feature 013, D100): o primeiro consumidor de fila roda no próprio processo da API,
  em toda instância, com prefixo de filas por ambiente (`QUEUE_PREFIX`).
- **Equipe** (feature 005): pessoa com nome, e-mail único, perfis e situação (`ACTIVE`, `BLOCKED`, `DISABLED`).
- **Atribuição** (feature 011, D84): uma atribuição aberta por denúncia, só para Analistas ativas sem bloqueio.
- **Mensagens** (feature 012, D88): envio do denunciante numa transação com a denúncia travada.
- **Prazos** (feature 008, D65; feature 011, D83): `due_at` gravado só em status com prazo correndo (`RECEIVED`,
  `IN_TRIAGE`, `UNDER_INVESTIGATION`), suspenso em `AWAITING_REPORTER` (D23).
- **Escopo por registro** (feature 007, D60, D81): Gestora com todas as denúncias, Analista com as atribuídas, bloqueio
  por conflito nega sempre.
- **Mailpit no ambiente de desenvolvimento** e variáveis `SMTP_*` já validadas no ambiente.

**Fora do escopo**: e-mail ao denunciante (D06), preferências de notificação por pessoa, notificações dentro do
backoffice (sino, contador), avisos de outras transições de status, de anexos ou de prazo de resposta do denunciante
vencido (CASE-08), HTML nos e-mails, e qualquer tela do front.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - A Gestora sabe que chegou denúncia nova (Priority: P1) 🎯 MVP

Quando uma denúncia é enviada pelo portal, todas as Gestoras de compliance ativas recebem um e-mail dizendo só que há uma
nova denúncia no canal, com o link do backoffice.

**Why this priority**: sem o aviso, a triagem depende de alguém abrir a caixa por conta própria e o prazo de triagem
corre sem ninguém ver. É o aviso que inaugura a infraestrutura de envio (NOT-01).

**Independent Test**: enviar uma denúncia pelo portal num ambiente com duas Gestoras ativas, uma bloqueada e uma
Analista; conferir que só as duas Gestoras ativas recebem um e-mail cada, e que o e-mail não contém protocolo,
categoria nem nenhum trecho do relato.

**Acceptance Scenarios**:

1. **Given** duas Gestoras ativas, **When** uma denúncia é enviada, **Then** cada uma recebe um único e-mail "nova
   denúncia" com o link genérico do backoffice.
2. **Given** uma Gestora bloqueada e outra desativada, **When** uma denúncia é enviada, **Then** nenhuma das duas recebe.
3. **Given** o envio da denúncia, **When** a fila está fora do ar, **Then** a denúncia é gravada e o denunciante recebe o
   comprovante normalmente; a falha do aviso fica registrada no log sem dado da denúncia.
4. **Given** o mesmo aviso enfileirado duas vezes (repetição), **When** a fila processa, **Then** cada Gestora recebe um
   só e-mail.

---

### User Story 2 - A Analista sabe que recebeu uma denúncia (Priority: P1) 🎯 MVP

Quando a Gestora atribui uma denúncia a uma Analista, a Analista recebe um e-mail dizendo só que uma denúncia foi
atribuída a ela.

**Why this priority**: a atribuição sem aviso deixa a denúncia parada até a Analista abrir a caixa; o aviso foi deixado
para esta feature pela 011.

**Independent Test**: atribuir uma denúncia a uma Analista e conferir um e-mail para ela, sem dado da denúncia;
reatribuir para outra Analista e conferir um e-mail para a nova.

**Acceptance Scenarios**:

1. **Given** uma denúncia em triagem, **When** a Gestora a atribui a uma Analista, **Then** a Analista recebe o e-mail
   "denúncia atribuída".
2. **Given** a Analista foi bloqueada ou desativada entre a atribuição e o envio, **When** o job roda, **Then** nada é
   enviado.
3. **Given** quem atribui é a própria pessoa atribuída, **When** a atribuição é gravada, **Then** ela não recebe aviso da
   própria ação.
4. **Given** a remoção da atribuição, **When** gravada, **Then** nenhum e-mail é enviado.

---

### User Story 3 - A responsável sabe que o denunciante escreveu (Priority: P1) 🎯 MVP

Quando o denunciante envia uma mensagem pelo acompanhamento, a responsável pela denúncia recebe um e-mail dizendo só que
há mensagem nova do denunciante (MSG-05). O texto da mensagem nunca vai no e-mail nem na fila.

**Why this priority**: a resposta do denunciante devolve a denúncia à investigação e volta a contar o prazo; sem aviso,
a resposta pode ficar dias sem leitura.

**Independent Test**: com uma denúncia atribuída, enviar uma mensagem como denunciante contendo um marcador (`XQZ`) e
conferir um e-mail para a responsável, sem o marcador nem nenhum dado da denúncia.

**Acceptance Scenarios**:

1. **Given** uma denúncia atribuída a uma Analista ativa, **When** o denunciante envia uma mensagem, **Then** a Analista
   recebe o e-mail "nova mensagem do denunciante".
2. **Given** uma denúncia sem responsável, **When** o denunciante envia uma mensagem, **Then** as
   Gestoras ativas sem bloqueio ativo naquela denúncia recebem o aviso (decisão do usuário).
3. **Given** mensagens da equipe, **When** enviadas, **Then** nenhum e-mail é gerado.
4. **Given** a fila fora do ar, **When** o denunciante envia, **Then** a mensagem é gravada e a resposta dele não muda.

---

### User Story 4 - Resumo diário de prazos (Priority: P2)

Uma vez por dia, de manhã no horário de Brasília, cada Analista com denúncias atribuídas e cada Gestora recebem um
e-mail com só dois números: quantas denúncias do seu alcance estão vencidas e quantas vencem nas próximas 24 horas.

**Why this priority**: complementa os avisos imediatos e cobre o que eles perdem (um aviso que falhou, uma denúncia
esquecida); é do marco Produção.

**Independent Test**: com relógio controlado, criar denúncias vencidas, a vencer em 24 h, a vencer depois e aguardando o
denunciante, atribuídas a Analistas diferentes, e disparar o resumo; conferir os números de cada pessoa e que quem tem
zero nos dois não recebe.

**Acceptance Scenarios**:

1. **Given** uma Analista com 2 denúncias vencidas e 1 a vencer em 24 h, **When** o resumo roda, **Then** ela recebe um
   e-mail com "2" e "1" e nada mais da denúncia.
2. **Given** uma Gestora bloqueada por conflito numa denúncia vencida, **When** o resumo roda, **Then** essa denúncia não
   entra na conta dela.
3. **Given** uma denúncia aguardando o denunciante, **When** o resumo roda, **Then** ela não conta (prazo suspenso, D23).
4. **Given** duas instâncias da API, **When** chega o horário, **Then** cada pessoa recebe um só resumo naquele dia.
5. **Given** uma pessoa com zero vencidas e zero a vencer, **When** o resumo roda, **Then** ela não recebe e-mail.

---

### Edge Cases

- Pessoa com mais de um perfil (ex.: Gestora e Analista): recebe um só resumo, com a contagem do seu alcance (o da
  Gestora inclui as atribuídas).
- Pessoa promovida, rebaixada, bloqueada ou desativada entre o evento e o envio: vale a situação e os perfis no momento
  do envio.
- Servidor de e-mail fora do ar: o job tenta de novo com intervalo crescente e, esgotadas as tentativas, fica como falho
  na fila; nada do conteúdo do e-mail nem o endereço vão para o log.
- Denúncia expurgada ou encerrada entre o evento e o envio: o aviso ainda vale (não carrega nada da denúncia); o resumo
  só conta denúncias com prazo correndo.
- Horário de verão: o Brasil não adota hoje, mas o agendamento usa o fuso `America/Sao_Paulo`, não um deslocamento fixo.
- Reinício da API no horário do resumo: o agendamento fica no Redis e não se perde; o resumo do dia não é enviado duas
  vezes à mesma pessoa.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: Todo e-mail DEVE sair por job na fila `notifications`, com tentativas, intervalo crescente e id de job
  derivado do evento e da pessoa (o mesmo aviso enfileirado de novo não gera segundo e-mail).
- **FR-002**: O payload do job DEVE ter só identificadores, códigos e números (nunca endereço de e-mail, nome ou texto);
  o endereço é lido do banco no momento do envio.
- **FR-003**: Os modelos DEVEM ser em português, texto puro, com assunto fixo por tipo de aviso e um link genérico para
  o backoffice (sem id de denúncia, protocolo ou parâmetro).
- **FR-004**: Nenhum e-mail DEVE conter protocolo, trecho de relato ou de mensagem, categoria, nome de envolvido,
  prioridade, status, id da denúncia nem nome de quem agiu. Teste que renderiza cada modelo procura esses dados.
- **FR-005**: Só pessoa com situação `ACTIVE` no momento do envio DEVE receber; bloqueada ou desativada é ignorada sem
  erro.
- **FR-006**: Os módulos de denúncias, gestão do caso e mensagens DEVEM publicar eventos de domínio depois de gravar; um
  ouvinte do módulo de notificações transforma o evento em jobs. O ouvinte NÃO DEVE engolir erro em silêncio: a falha
  ao enfileirar é registrada no log (só o tipo do evento, sem dado da denúncia) e NÃO DEVE desfazer nem recusar a
  operação já gravada.
- **FR-007**: Nova denúncia DEVE avisar todas as Gestoras de compliance ativas.
- **FR-008**: Atribuição DEVE avisar a Analista atribuída, salvo quando ela mesma fez a atribuição; remoção da
  atribuição não avisa.
- **FR-009**: Mensagem do denunciante DEVE avisar a responsável pela denúncia; sem responsável, as Gestoras ativas sem
  bloqueio ativo na denúncia; mensagem da equipe não avisa.
- **FR-014**: Pedido de revelação de identidade DEVE avisar os DPOs ativos sem bloqueio na denúncia, menos quem pediu;
  decisão sobre o pedido DEVE avisar quem pediu, sem dizer se foi aprovado ou recusado. A ligação ao serviço da
  revelação é feita por quem terminar por último entre a 014 e a 015.
- **FR-010**: Um resumo diário DEVE rodar uma vez por dia no fuso `America/Sao_Paulo` (horário padrão 08:00,
  configurável pelo ambiente), uma única vez mesmo com várias instâncias, e enviar a cada Analista e Gestora ativa as
  quantidades de denúncias vencidas e a vencer em 24 h dentro do seu alcance (atribuição e bloqueio por conflito); quem
  tem zero nas duas não recebe.
- **FR-011**: Em desenvolvimento, os e-mails DEVEM chegar no Mailpit; nos testes, num transporte de teste em memória,
  sem depender do Mailpit compartilhado.
- **FR-012**: Nenhum e-mail, endereço ou corpo DEVE ir para log, trilha ou mensagem de erro; erros de envio só com o tipo
  do aviso e o código do erro.
- **FR-013**: O envio de e-mail não gera registro na trilha de auditoria (NOT-01: o e-mail não contém dado de denúncia).

### Privacy & Security _(mandatory)_

- **Anonimato (princípio I)**: o aviso de nova denúncia e de mensagem do denunciante não registra nada da requisição
  pública; o job não carrega nada do denunciante.
- **Minimização (princípio II)**: e-mail sem conteúdo nem metadado da denúncia; fila só com ids; nenhum endereço no
  Redis; nada sai para serviço externo além do servidor SMTP configurado pela empresa.
- **Risco aceito herdado (D87)**: o horário do e-mail revela ao servidor de e-mail e a quem lê a caixa o instante
  aproximado do envio da denúncia ou da mensagem; a equipe já vê esse instante no backoffice.
- **Acesso mínimo (princípio IV)**: o resumo conta só denúncias do alcance de cada pessoa, pela mesma regra de escopo do
  `WHERE` das listagens.

### Key Entities

- **Aviso (job)**: tipo do aviso, pessoa destinatária e o id do evento de origem (denúncia, atribuição ou mensagem) só
  para a idempotência; no resumo, as duas quantidades.
- **Evento de domínio**: nova denúncia, denúncia atribuída, mensagem do denunciante, pedido e decisão de revelação, com
  ids apenas.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: 100% dos modelos passam no teste de não vazamento (protocolo, categoria, trecho de relato e de mensagem,
  nomes, inclusive marcadores curtos como `XQZ`).
- **SC-002**: Cada evento gera exatamente um e-mail por destinatário elegível, mesmo com o job repetido.
- **SC-003**: Nenhuma pessoa bloqueada ou desativada recebe e-mail nos testes de cada tipo de aviso.
- **SC-004**: Com a fila fora do ar, envio de denúncia, atribuição e mensagem respondem igual a hoje.
- **SC-005**: O resumo diário é enviado uma vez por pessoa por dia com duas ou mais instâncias.

## Assumptions

- Link do backoffice por variável de ambiente nova (URL base, sem caminho de denúncia).
- Horário padrão do resumo às 08:00 de Brasília; dia do resumo pelo calendário de `America/Sao_Paulo` (id de job por
  dia e pessoa).
- "A vencer em 24 h": `agora ≤ prazo < agora + 24 h`; "vencida": `prazo < agora`; só status com prazo correndo.
- O DPO não recebe o resumo (backlog: responsáveis e gestores).
- Envio pelo `nodemailer` 10.6.1 e eventos pelo `@nestjs/event-emitter` 12.0.3, em versões exatas (decisão do usuário;
  detalhes no plano). Sem outbox: um aviso pode se perder se a fila cair no instante do evento (risco aceito, o resumo
  diário cobre os prazos).
