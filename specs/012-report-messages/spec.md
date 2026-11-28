# Feature Specification: Mensagens entre denunciante e equipe

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-28

**Status**: Approved (decisões do usuário em 2026-11-28)

**Input**: User description: "Próximo item do backlog: `docs/tarefas/10-messages.md` (MSG-01 a MSG-05). Os critérios
de aceite e as decisões do `docs/adr/README.md` valem como requisitos — em especial D15, D25, D45, D46, D56, D59 a
D62, D69, D74 a D79, D80 a D82 e D86. O que as features 007 a 011 entregaram (`ReportAccessService.resolve`,
`ReporterSessionGuard`/`ReporterRoute`, `reporterCanReply`, `CaseTransitions.apply` com ator denunciante,
`allowedTransitions` com `unmet`, `CaseTextCipher`, `toReporterDate`, o limite de tentativas do acompanhamento) só é
referenciado. O contrato deve servir à tela de mensagens do acompanhamento do portal (PTRK-02, já feita contra o
simulador: `tracking-messages.types.ts`, `tools/mock-api`, T045 da feature 003 do web) e ao detalhe do backoffice
(BREP-04); divergências entram no relatório. Pontos de atenção: conteúdo cifrado com a chave da denúncia, nunca em log
ou trilha; anonimato (nada de IP, user-agent ou cookie; mensagens do denunciante sem hora para ele); limite de tamanho e
de frequência do denunciante sem identificá-lo; escopo por registro na área administrativa; concorrência com as
transições; o denunciante vê da equipe só o código do autor."

## Escopo

A feature abre a conversa anônima entre o denunciante e a equipe de apuração: o denunciante escreve e lê pelo
acompanhamento (com a credencial da feature 010), a equipe escreve e lê pelo detalhe da denúncia. A resposta do
denunciante a um pedido de informação devolve a denúncia à investigação; a equipe passa a precisar escrever ao
denunciante antes de colocar a denúncia em "aguardando o denunciante" (D82).

**Tarefas do backlog cobertas**: MSG-01 a MSG-04. **MSG-05 fica fora** (marco Produção, depende de NOT-02, que não
existe; ver Assumptions).

**O que já existe e não é reespecificado**:

- **Acompanhamento (feature 010, D74 a D79)**: credencial opaca de 15 min no cabeçalho `Authorization`, guarda das rotas
  do denunciante (401 único, 503 sem Redis), id da denúncia só do servidor, `reporterCanReply` (a mesma regra recusa a
  mensagem em denúncia encerrada), erros com `no-store`.
- **Gestão do caso (feature 011, D80 a D86)**: tabela de transições com `AWAITING_REPORTER → UNDER_INVESTIGATION`
  permitida ao denunciante; `CaseTransitions.apply` (gravação condicionada, histórico, prazos e trilha na unidade de
  trabalho de quem chama); `allowedTransitions` com `requires`/`unmet`; `REPORT_CLOSED`, `REPORT_CHANGED`; trava da
  denúncia antes de escritas em mais de uma tabela; textos do caso cifrados com a chave da denúncia.
- **Acesso por registro (feature 007)**: `reports.treat` (Gestora: todas; Analista: só as atribuídas), `reports.read`
  (inclui o DPO, só leitura, D20); 404 igual para inexistente e fora do escopo; 410 para expurgada; bloqueio por conflito
  nega sempre.
- **Tabela `messages` (esquema inicial)**: autor (`REPORTER`/`STAFF`), pessoa da equipe (obrigatória só para `STAFF`,
  CHECK `message_author_consistency`), texto cifrado, lida em, criada em; ações `MESSAGE_SENT` e `MESSAGES_VIEWED` já no
  catálogo da trilha (sem formato de metadata).

**Fora do escopo**: anexos em mensagens (ATT-02, PTRK-03), notificação de nova mensagem (MSG-05, NOT-02), contagem de
não lidas na caixa, edição ou exclusão de mensagem, marcação diária de prazo de resposta vencido (CASE-08) e qualquer
tela do front.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - O denunciante responde à equipe (Priority: P1) 🎯 MVP

Com o acesso aberto pelo protocolo e pela chave, o denunciante escreve uma mensagem à equipe de apuração. Se a equipe
estava aguardando a resposta dele, a denúncia volta para investigação na hora. Denúncia encerrada não aceita mensagem.

**Why this priority**: sem a resposta do denunciante, o pedido de informação não tem retorno e o prazo de resposta só
vence; é o passo 5 do marco do MVP.

**Independent Test**: abrir o acesso de denúncias em cada status, enviar mensagens válidas e inválidas, conferir a
mensagem gravada (só texto cifrado), o status, o histórico, a trilha (ator denunciante, sem IP nem user-agent) e as
recusas; disparar o envio junto com uma transição da equipe.

**Acceptance Scenarios**:

1. **Given** uma denúncia aberta (`RECEIVED`, `IN_TRIAGE`, `UNDER_INVESTIGATION`), **When** o denunciante envia um texto
   de 1 a 5.000 caracteres (não só espaços), **Then** 201 com a mensagem no formato da leitura (autor `REPORTER`, só a
   data); no banco só o texto cifrado com a chave da denúncia, sem pessoa da equipe; a trilha ganha `MESSAGE_SENT` com
   ator denunciante, sem IP, user-agent nem texto; o status não muda.
2. **Given** uma denúncia em `AWAITING_REPORTER`, **When** o denunciante envia uma mensagem, **Then** na mesma unidade de
   trabalho a mensagem é gravada e a denúncia volta para `UNDER_INVESTIGATION` pela máquina de estados (histórico com ator
   denunciante e sem pessoa, prazo da equipe recomeçando do instante da resposta, prazo de resposta limpo,
   `REPORT_STATUS_CHANGED` com ator denunciante); o andamento público passa a "Em análise" e `canReply` continua
   verdadeiro.
3. **Given** uma denúncia `CONCLUDED`, `INVALID` ou `ARCHIVED`, **When** o denunciante envia, **Then** 409
   `REPORT_CLOSED`, nada é gravado e a trilha não ganha `MESSAGE_SENT`.
4. **Given** um corpo vazio, só com espaços, acima de 5.000 caracteres, sem o campo, com campo a mais ou de outro tipo,
   **Then** 400 sem repetir o texto.
5. **Given** credencial ausente, expirada, encerrada ou de denúncia expurgada, **Then** o mesmo 401 da feature 010; sem
   Redis, 503; com o cofre de chaves indisponível, 503 e nada gravado.
6. **Given** a resposta do denunciante e uma transição da equipe (por exemplo, `AWAITING_REPORTER → CONCLUDED`) ao mesmo
   tempo, **When** ambas terminam, **Then** o resultado é coerente: ou a mensagem entrou e a denúncia voltou a
   investigação (e a transição da equipe recebe 409 `REPORT_CHANGED`), ou a denúncia foi concluída antes (e a mensagem
   recebe 409 `REPORT_CLOSED`, sem gravar); nunca mensagem do denunciante gravada numa denúncia que já estava encerrada,
   nem transição aplicada duas vezes.
7. **Given** duas mensagens do denunciante ao mesmo tempo em `AWAITING_REPORTER`, **Then** as duas são gravadas e só uma
   mudança de status (uma linha de histórico, um `REPORT_STATUS_CHANGED`).
8. **Given** texto com marcadores (inclusive curtos, como `XQZ`), **When** o envio é aceito ou recusado, **Then** o
   texto não aparece em logs, na trilha, em respostas de erro nem em coluna em claro.

---

### User Story 2 - O denunciante lê a conversa (Priority: P1) 🎯 MVP

O denunciante vê todas as mensagens da conversa, em ordem, sabendo só se cada uma é dele ou da equipe de apuração e em
que dia foi escrita. Ao ler, as mensagens da equipe ficam marcadas como lidas.

**Why this priority**: o pedido de informação da equipe só chega ao denunciante por aqui (não há e-mail, D06).

**Independent Test**: preparar uma conversa com mensagens das duas partes (inclusive de pessoas da equipe com nomes
marcadores), ler pela rota pública e conferir ordem, autor, data, ausência de qualquer horário, nome ou id interno,
marcação de lidas e trilha.

**Acceptance Scenarios**:

1. **Given** uma conversa, **When** o denunciante a lê, **Then** recebe a lista inteira em ordem cronológica, cada item
   só com um identificador opaco, o autor em código (`REPORTER` ou `TEAM`), o texto e a data (`AAAA-MM-DD`, fuso de
   America/Sao_Paulo); sem nome, id ou qualquer dado da pessoa da equipe.
2. **Given** a resposta da leitura (e a do envio), **When** é examinada, **Then** não contém nenhum horário: nenhum
   campo com hora, `T` de data-hora, fuso ou identificador do qual se possa extrair o instante (teste).
3. **Given** a mesma conversa lida duas vezes, **Then** cada mensagem tem o mesmo identificador nas duas leituras (o
   portal compara identificadores para anunciar as novas), e o identificador da mensagem enviada é o mesmo que aparece
   depois na leitura.
4. **Given** mensagens da equipe ainda não lidas, **When** o denunciante lê, **Then** elas ficam marcadas como lidas
   (uma vez; a primeira leitura vale); as mensagens do próprio denunciante não mudam.
5. **Given** a leitura, **When** a trilha é examinada, **Then** há `MESSAGES_VIEWED` com ator denunciante, sem IP nem
   user-agent, com a quantidade de mensagens, gravado antes da resposta.
6. **Given** denúncia encerrada, **When** o denunciante lê, **Then** recebe a conversa normalmente (PTRK-02 mostra as
   mensagens sem o campo de resposta); **Given** conversa vazia, **Then** lista vazia.

---

### User Story 3 - A equipe escreve ao denunciante (Priority: P1) 🎯 MVP

A responsável pela denúncia (ou a Gestora) escreve ao denunciante pelo detalhe da denúncia; o denunciante vê a mensagem
como "Equipe de apuração". Para colocar a denúncia em "aguardando o denunciante", a equipe precisa ter escrito depois da
última vez em que a denúncia entrou em investigação.

**Why this priority**: é o passo 4 do marco do MVP (pergunta ao denunciante e "Aguardar denunciante"); sem ela a D82
fica pendente.

**Independent Test**: enviar mensagens como Gestora e como Analista atribuída; tentar como DPO, Analista não atribuída,
pessoa bloqueada e Administrador sem perfil; pedir `AWAITING_REPORTER` antes e depois da mensagem, e de novo depois de
uma volta à investigação; conferir `allowedTransitions`, trilha e cifragem.

**Acceptance Scenarios**:

1. **Given** quem pode tratar a denúncia, **When** envia um texto de 1 a 5.000 caracteres (não só espaços), **Then** 201
   com a mensagem no formato administrativo (autor da equipe com id e nome, instante exato); no banco, a pessoa autora e
   só o texto cifrado com a chave da denúncia; a trilha ganha `MESSAGE_SENT` com ator da equipe, sem texto.
2. **Given** o DPO ou o Administrador sem perfil de tratamento, **Then** 403 com `ACCESS_DENIED`; **Given** Analista
   não atribuída, pessoa bloqueada por conflito ou denúncia inexistente, **Then** o 404 igual da feature 007; **Given**
   denúncia expurgada, **Then** 410.
3. **Given** uma denúncia encerrada, **When** a equipe envia, **Then** 409 `REPORT_CLOSED` (ver Assumptions).
4. **Given** uma denúncia em `UNDER_INVESTIGATION` sem mensagem da equipe desde a última entrada em investigação,
   **When** quem trata pede `AWAITING_REPORTER`, **Then** 400 `REPORTER_MESSAGE_REQUIRED`, nada gravado; o detalhe e as
   respostas de escrita mostram a transição com `unmet: ['REPORTER_MESSAGE']`.
5. **Given** uma mensagem da equipe enviada depois da última entrada em investigação, **When** a transição é pedida,
   **Then** é aceita e `unmet` fica vazio; **Given** que a denúncia aguardou, o denunciante respondeu e ela voltou para
   investigação, **Then** a exigência vale de novo (a mensagem anterior não conta).
6. **Given** a exigência conferida na leitura, **When** o estado muda entre a leitura e a gravação de modo a deixar de
   atendê-la, **Then** 409 `REPORT_CHANGED` (a mesma condição está na gravação condicionada).
7. **Given** a equipe enviando uma mensagem enquanto outra pessoa encerra a denúncia, **Then** ou a mensagem entra antes
   do encerramento ou recebe 409 `REPORT_CLOSED`; nunca mensagem nova numa denúncia já encerrada.
8. **Given** marcadores no texto (inclusive `XQZ`), **Then** nada em logs, trilha, erros ou colunas em claro.

---

### User Story 4 - A equipe lê a conversa (Priority: P1) 🎯 MVP

Quem lê a denúncia vê a conversa inteira com o nome de quem escreveu em cada mensagem da equipe, "denunciante" nas
outras e o instante exato. Quando quem trata a denúncia lê, as mensagens do denunciante ficam marcadas como lidas.

**Why this priority**: a equipe precisa ver a resposta do denunciante para continuar a investigação (passo 6 do MVP).

**Independent Test**: preparar uma conversa, ler como Gestora, Analista atribuída e DPO; conferir paginação, ordem,
autor, marcação de lidas, trilha e recusas.

**Acceptance Scenarios**:

1. **Given** quem lê a denúncia (Gestora, Analista atribuída, DPO), **When** lista as mensagens, **Then** recebe a página
   em ordem de criação com cursor; cada item com id, autor (`STAFF` com id e nome da pessoa, ou `REPORTER` sem nenhum
   dado), texto decifrado, instante exato e se já foi lida pelo outro lado.
2. **Given** mensagens do denunciante não lidas, **When** a Gestora ou a Analista atribuída lê a página, **Then** as
   mensagens do denunciante daquela página ficam marcadas como lidas; **When** o DPO lê, **Then** nada é marcado (ver
   Assumptions).
3. **Given** a leitura, **When** a trilha é examinada, **Then** há `MESSAGES_VIEWED` com a quantidade lida e a quantidade
   marcada, gravado antes da resposta.
4. **Given** quem não alcança a denúncia, **Then** 404; **Given** denúncia expurgada, **Then** 410; **Given** sem sessão,
   **Then** 401.

---

### User Story 5 - Limite de envio do denunciante (Priority: P2)

O envio de mensagens pelo denunciante tem limite de tamanho e de frequência, sem nenhuma informação que identifique a
pessoa (nem IP, nem cabeçalho, nem cookie): conta-se por denúncia e no total do sistema, e a conversa tem um teto de
mensagens do denunciante.

**Why this priority**: a credencial vale 15 min e pode ser reaberta; sem limite, um envio automatizado enche a conversa
e o cofre de chaves. Não bloqueia o fluxo do MVP.

**Independent Test**: com números pequenos e prefixo próprio, enviar acima do limite por denúncia e do global; conferir
429 com espera, o contador sem dado em claro, a ausência de trilha e de cifragem no envio recusado, e o teto por
denúncia.

**Acceptance Scenarios**:

1. **Given** o limite por denúncia atingido na janela, **When** o denunciante envia de novo, **Then** 429
   `TOO_MANY_MESSAGES` com `Retry-After`, sem chamar o cofre de chaves, sem gravar e sem trilha; outra denúncia não é
   afetada.
2. **Given** o limite global atingido, **Then** 429 para todas as denúncias até a janela virar.
3. **Given** os contadores, **When** o armazenamento é examinado, **Then** não há IP, cabeçalho, protocolo, chave, id da
   denúncia em claro nem texto: só derivação com chave secreta e o contador global.
4. **Given** o teto de mensagens do denunciante numa denúncia, **When** ele envia mais uma, **Then** 409
   `MESSAGE_LIMIT_REACHED`, nada gravado; a equipe continua podendo escrever.
5. **Given** o armazenamento dos contadores indisponível, **Then** 503 e nada gravado (nunca libera).

### Edge Cases

- Denunciante responde em `RECEIVED`, `IN_TRIAGE` ou `UNDER_INVESTIGATION`: mensagem gravada, status sem mudança.
- Denunciante responde depois do prazo de resposta vencido, ainda em `AWAITING_REPORTER`: a resposta é aceita e a
  denúncia volta para investigação (o prazo vencido não encerra nada sozinho; CASE-08 fora).
- Duas mensagens seguidas do denunciante em `AWAITING_REPORTER`: a primeira devolve à investigação; a segunda é só
  gravada.
- Mensagem da equipe em `RECEIVED` ou `IN_TRIAGE` (Gestora): aceita; conta para a exigência só se for depois da última
  entrada em investigação (antes de investigar, não conta).
- Denúncia sem nenhuma entrada em investigação no histórico (dado antigo ou preparado) e em `UNDER_INVESTIGATION`:
  qualquer mensagem da equipe atende à exigência.
- Gestora que também é Analista atribuída; Administrador com perfil de Gestora acumulado (D21): age como Gestora.
- Analista retirada ou bloqueada depois de enviar: as mensagens continuam com o nome dela para a equipe; o denunciante
  nunca viu o nome.
- Pessoa da equipe desativada: as mensagens dela continuam com o nome.
- Mensagem com caracteres de vários bytes: o limite de 5.000 conta caracteres (pontos de código, como o zod); o portal
  conta unidades UTF-16 e é mais estrito, então nada que ele aceite é recusado; o corpo cabe no limite de 256 kB (D70).
- Denúncia expurgada: o denunciante já recebe 401 na guarda; a equipe recebe 410 nas duas rotas.
- Credencial expira entre abrir a tela e enviar: 401; o texto não enviado fica só no navegador (PTRK-02).
- Falha ao gravar a trilha ou a transição: a operação inteira é desfeita (mensagem incluída).
- Pedido com `Cookie`, `X-Forwarded-For` ou user-agent: nada disso é lido nem gravado.

## Requirements _(mandatory)_

### Functional Requirements

**Envio pelo denunciante (MSG-01)**

- **FR-001**: DEVE existir `POST /api/public/v1/me/messages` só com a credencial do denunciante (guarda da feature 010),
  corpo `{ body }` com 1 a 5.000 caracteres e não só espaços; 201 com a mensagem no formato da leitura pública.
- **FR-002**: O texto DEVE ser cifrado com a chave de dados da denúncia, com contexto próprio por mensagem, antes de
  abrir a unidade de trabalho do banco; a mensagem é gravada com autor denunciante e sem pessoa da equipe.
- **FR-003**: Na mesma unidade de trabalho, com a denúncia travada: conferir que o denunciante ainda pode responder pela
  mesma regra do andamento (`reporterCanReply`; encerrada → 409 `REPORT_CLOSED`, nada gravado); gravar a mensagem; se a
  denúncia está em `AWAITING_REPORTER`, aplicar `AWAITING_REPORTER → UNDER_INVESTIGATION` pela operação de transição da
  feature 011 com ator denunciante; gravar `MESSAGE_SENT`.
- **FR-004**: A trilha do envio DEVE ter ator denunciante sem IP nem user-agent (pelo contexto da rota pública) e só
  ids; nunca o texto.

**Leitura pelo denunciante (MSG-02)**

- **FR-005**: DEVE existir `GET /api/public/v1/me/messages` só com a credencial do denunciante, devolvendo
  `{ items }` com a conversa inteira em ordem cronológica, sem paginação (com teto, ver FR-019); cada item `{ id, author,
body, sentOn }`.
- **FR-006**: `author` DEVE ser `REPORTER` ou `TEAM`; nenhum id, nome ou dado da pessoa da equipe na rota pública.
- **FR-007**: `sentOn` DEVE ser só a data no fuso das datas do denunciante (D69), sem hora, para as mensagens das duas
  partes; nenhum campo da resposta pública pode conter horário.
- **FR-008**: `id` DEVE ser um identificador opaco e estável por mensagem, que não seja o id interno nem permita deduzir
  o instante de criação (o id interno embute o horário, D74); o envio e a leitura devolvem o mesmo `id`.
- **FR-009**: A leitura DEVE marcar como lidas as mensagens da equipe ainda não lidas (primeira leitura) e gravar
  `MESSAGES_VIEWED` (ator denunciante, quantidade) antes da resposta, na mesma unidade de trabalho da marcação.

**Envio pela equipe (MSG-03)**

- **FR-010**: DEVE existir `POST /api/admin/v1/reports/:id/messages` com a habilidade de tratar (`reports.treat`:
  Gestora em todas, Analista só nas atribuídas), corpo `{ body }` com 1 a 5.000 caracteres e não só espaços; texto
  cifrado com a chave da denúncia antes da unidade de trabalho; autor `STAFF` com a pessoa (CHECK
  `message_author_consistency`); trilha `MESSAGE_SENT` com ator da equipe; 201 com a mensagem no formato administrativo.
- **FR-011**: Denúncia encerrada DEVE recusar mensagem da equipe com 409 `REPORT_CLOSED`, conferido com a denúncia
  travada na unidade de trabalho do envio.
- **FR-012**: `UNDER_INVESTIGATION → AWAITING_REPORTER` DEVE passar a exigir uma mensagem da equipe criada depois da
  última entrada da denúncia em `UNDER_INVESTIGATION` (D82): pré-condição `REPORTER_MESSAGE` na tabela de transições,
  400 `REPORTER_MESSAGE_REQUIRED` na validação, a mesma condição no `WHERE` da gravação condicionada (409
  `REPORT_CHANGED` se deixar de valer) e `'REPORTER_MESSAGE'` em `unmet` no detalhe e no estado do caso. Os três são
  acréscimos compatíveis ao contrato da feature 011.

**Leitura pela equipe (MSG-04)**

- **FR-013**: DEVE existir `GET /api/admin/v1/reports/:id/messages` com a habilidade de leitura (`reports.read`,
  inclusive o DPO), paginada por cursor em ordem de criação; cada item com id, autor (`STAFF` com id e nome, ou
  `REPORTER` sem dado), texto decifrado, instante exato e se foi lida.
- **FR-014**: A leitura por quem pode tratar a denúncia DEVE marcar como lidas as mensagens do denunciante da página
  devolvida; a leitura por quem só lê (DPO) não marca. `MESSAGES_VIEWED` (quantidade lida e marcada) antes da resposta.

**Limite do denunciante (pontos de atenção; decisão nova sobre abuso, princípio IX)**

- **FR-015**: O envio do denunciante DEVE ter limite de frequência por denúncia e global, em janela fixa, contado antes
  da validação e da cifragem, sem IP, cabeçalho, cookie, protocolo ou id da denúncia em claro (derivação com chave
  secreta de finalidade própria); estourado → 429 `TOO_MANY_MESSAGES` com `Retry-After`, sem trilha; números pelo
  ambiente; sem o armazenamento, 503.
- **FR-016**: Cada denúncia DEVE aceitar no máximo um teto de mensagens do denunciante; acima → 409
  `MESSAGE_LIMIT_REACHED`, conferido com a denúncia travada. Mensagens da equipe não contam nem são barradas pelo teto.

**Regras transversais**

- **FR-017**: Toda rota administrativa por id DEVE passar pelo ponto único de acesso antes de qualquer outra consulta e
  autorizar a operação sobre os fatos devolvidos (contrato da feature 007); as rotas públicas novas não têm parâmetro de
  caminho e tiram a denúncia só da credencial.
- **FR-018**: Textos das mensagens NUNCA DEVEM aparecer em logs, na trilha, em respostas de erro ou em colunas em claro;
  a trilha só recebe ids, enums e inteiros.
- **FR-019**: A leitura pública sem paginação DEVE ter teto de 2.000 mensagens no total; acima dele, erro genérico,
  como a linha do tempo da feature 011.
- **FR-020**: Toda resposta das quatro rotas, inclusive de erro (400, 401, 409, 429), DEVE ser `no-store` (teste).

**Testes (princípio VII)**

- **FR-021**: Testes escritos antes e falhando primeiro para: cifragem com contexto por mensagem (coluna sem texto);
  volta de `AWAITING_REPORTER` com ator denunciante na mesma unidade de trabalho; 409 em encerrada (público e
  administrativo); corridas mensagem × transição e mensagem × mensagem; formato público (autor em código, só data, sem
  horário, id opaco e estável, sem nome); marcação de lidas nos dois lados (e o DPO não marca); escopo, 403, 404 e 410;
  `REPORTER_MESSAGE_REQUIRED`, `unmet` e a condição na gravação; limite de frequência e teto; trilha sem IP nem
  user-agent; nada de texto em logs, trilha, erros ou colunas em claro (inclusive textos curtos); contrato do OpenAPI.

### Privacy & Security _(mandatory)_

- **Personal or sensitive data handled**: texto livre das mensagens (pode conter nomes, fatos e a identidade do
  denunciante), nomes das pessoas da equipe (só para a equipe), instantes de envio e de leitura.
- **Anonymity impact**: duas rotas públicas novas, só com a credencial no cabeçalho, sem parâmetro de caminho; nada de
  IP, user-agent, cookie ou cabeçalho em log, trilha ou banco; o denunciante vê da equipe só o código `TEAM` (rótulo
  "Equipe de apuração" no front) e só datas, nunca horários nem identificador que embuta o instante; o limite de
  frequência conta por derivação secreta da denúncia e no total, nunca por dado da pessoa. A trilha guarda o instante
  exato das ações do denunciante (D25, leitura só pelo Auditor). A equipe vê o instante exato das mensagens (decidido
  pelo usuário no backlog, MSG-02) e só se a mensagem foi lida, não quando o denunciante leu.
- **Encryption**: `messages.body_enc` com a chave de dados da denúncia, contexto pelo id da mensagem (gerado antes da
  cifragem); chave obtida e texto cifrado antes da unidade de trabalho; uma chamada ao cofre por página lida.
- **Access**: denunciante só pela credencial (denúncia do servidor); equipe: envio com `reports.treat`, leitura com
  `reports.read` (o DPO lê e não escreve nem marca como lida, D20); escopo e conflito pelo ponto único de acesso. Nenhum
  perfil, habilidade ou método de política novo.
- **Audit events**: `MESSAGE_SENT` (`MESSAGE`, id da mensagem; metadata com o id da denúncia), `MESSAGES_VIEWED`
  (`REPORT`, id da denúncia; quantidade lida e marcada), `REPORT_STATUS_CHANGED` com ator denunciante na volta de
  `AWAITING_REPORTER`, `ACCESS_DENIED` nas negações; escritas na mesma unidade de trabalho, leituras antes da resposta;
  ator pelo contexto (D46). Recusas por limite não vão para a trilha (como D76).
- **Retention**: as mensagens seguem a chave da denúncia e somem no expurgo (crypto-shredding); os contadores do limite
  expiram com a janela.

### Key Entities

- **Mensagem** (existe): denúncia, autor (denunciante ou equipe), pessoa da equipe (só para equipe), texto cifrado,
  instante de criação, instante da primeira leitura pelo outro lado.
- **Mensagem pública** (projeção): identificador opaco, autor em código (`REPORTER`/`TEAM`), texto, data.
- **Mensagem administrativa** (projeção): id, autor (pessoa da equipe com nome, ou denunciante), texto, instante exato,
  lida.
- **Transição** (existe, muda): `UNDER_INVESTIGATION → AWAITING_REPORTER` ganha a pré-condição `REPORTER_MESSAGE`.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Em 100% das respostas das rotas públicas de mensagens testadas, não há nenhum horário, fuso, nome, id de
  pessoa da equipe nem id interno de mensagem.
- **SC-002**: Em 100% das execuções testadas de envio do denunciante simultâneo a uma transição da equipe (20
  repetições), o estado final é coerente: nenhuma mensagem do denunciante numa denúncia já encerrada e no máximo uma
  mudança de status a partir de `AWAITING_REPORTER`.
- **SC-003**: Em 100% dos casos testados, `AWAITING_REPORTER` só é aceito com mensagem da equipe posterior à última
  entrada em investigação, e o detalhe mostra a falta antes do pedido.
- **SC-004**: Em 100% das operações testadas com textos-marcador (inclusive de 3 caracteres), nenhum trecho aparece em
  logs, trilha, respostas de erro ou colunas em claro.
- **SC-005**: O denunciante envia uma resposta e a vê na conversa, com a denúncia de volta a "Em análise", em uma ação e
  uma leitura, cada uma em até 1 segundo no ambiente de referência.
- **SC-006**: Acima do limite de frequência, 100% dos envios do denunciante recebem 429 sem nenhuma chamada ao cofre de
  chaves e sem registro na trilha.
- **SC-007**: As respostas reais das quatro rotas e do detalhe passam, sem mudança, no schema publicado no OpenAPI em
  100% dos testes de contrato.

## Assumptions

- **Autor e data na rota pública**: autor em código `REPORTER`/`TEAM` e só a data para as duas partes (propostas do
  front aprovadas em 2026-11-28, backlog MSG-02); formato `{ items: [{ id, author, body, sentOn }] }` igual ao que o
  portal já valida (`tracking-messages.types.ts`, chaves exatas).
- **Identificador público opaco**: o id interno (UUID v7) embute o instante; a rota pública devolve uma derivação
  secreta e estável dele (mesma razão da D74 para a credencial).
- **Leitura pública sem paginação**: o portal valida `{ items }` com chaves exatas e mostra a conversa inteira; o teto
  de mensagens do denunciante limita o tamanho. Exceção justificada ao `paginate()`, como a linha do tempo da 011.
- **Mensagem da equipe em denúncia encerrada** (Q2, decisão do usuário): recusada (409 `REPORT_CLOSED`), simétrica à do
  denunciante, que não poderia responder; a mensagem de encerramento é escrita antes de concluir.
- **Quem marca as mensagens do denunciante como lidas**: só quem pode tratar a denúncia (responsável ou Gestora); a
  leitura do DPO não marca, para a responsável não perder a resposta (Q3, decisão do usuário).
- **Lida, não "lida em"**: as respostas mostram só se a mensagem foi lida; o instante em que o denunciante leu não é
  exposto à equipe (seria mais um horário de atividade do denunciante). O banco guarda o instante na coluna existente.
- **Limite de frequência**: decisão nova sobre abuso (princípio IX, D15), no molde da D76: por denúncia (derivação
  secreta) e global, janela fixa, 429 sem trilha, números pelo ambiente (padrão proposto: 10 a cada 15 min por denúncia,
  120 por minuto no total) e teto de 500 mensagens do denunciante por denúncia (Q1, aprovado pelo usuário).
- **Exigência de mensagem (D82)**: "depois da última entrada em `UNDER_INVESTIGATION`" é comparado pelo instante de
  criação da mensagem contra o instante da última linha de histórico com destino `UNDER_INVESTIGATION`; sem essa linha,
  qualquer mensagem da equipe vale.
- **Horário para a equipe** (Q4, decisão do usuário): a equipe vê o instante exato de todas as mensagens, também as do
  denunciante, como diz o backlog (MSG-02, MSG-04). Risco aceito e registrado na D87: o horário da mensagem do
  denunciante pode ser cruzado pela equipe com crachá ou VPN; o denunciante e as exportações veem só a data.
- **Limite de 5.000**: para as duas partes (backlog MSG-01; a nota interna usa o mesmo).
- **MSG-05 fora**: marco Produção e depende de NOT-02 (módulo de notificações vazio); a entrega da notificação sem
  conteúdo fica para a feature de notificações, que pode reagir ao `MESSAGE_SENT` do denunciante.
- **Atualização da conversa**: por leitura sob demanda (botão "Atualizar" do portal, ponto em aberto 6 do front); nenhum
  canal de tempo real.
