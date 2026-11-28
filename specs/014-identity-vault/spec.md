# Feature Specification: Cofre de identidade do denunciante

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify`, como nas features anteriores)

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Próximo item do backlog: `docs/tarefas/12-identity-vault.md` (IDV-01 a IDV-06). Decisões
do `docs/adr/README.md` como requisitos — D09, D20, D22, D24, D28, D43, D46, D59 a D62, D65 e as de retenção (D14, D26,
D83). Pontos de atenção: identidade cifrada com a `identity-kek`, que a API nunca alcança; revelação só com aprovação do
DPO e registro na trilha; quem pede nunca é quem aprova; prazo gravado pelo parâmetro de revelação e não recalculado
(D65); nada da identidade em log, trilha ou mensagem de erro; a identidade revelada mostrada só a quem pediu e só pelo
tempo definido; expurgo junto com a denúncia; o envio anônimo continua igual para quem não se identifica, sem diferença
observável de tempo ou formato. O contrato deve servir à etapa de identificação do portal (PNEW-08) e às telas BIDV-01
a 04 do backoffice; divergências entram no relatório."

## Escopo

A feature libera a identificação **opcional** do denunciante no envio e o fluxo de revelação com quatro olhos: uma
pessoa da equipe que trata a denúncia pede, com justificativa; o DPO aprova ou rejeita; só quem pediu vê a identidade, só
dentro de uma janela curta, e cada visualização fica na trilha. A identidade é lacrada e aberta por um serviço isolado,
o único com acesso à chave da identidade: invadir a API não basta para descobrir quem denunciou (D24).

**Tarefas do backlog cobertas**: IDV-01 a IDV-06, inclusive o aviso aos DPOs e a quem pediu (NOT-02 ficou pronta na
feature 015, que já trouxe os eventos `identityRevealRequested`/`identityRevealDecided`; esta feature publica). **Fica
fora**: o job de expurgo (RET-02, que vai chamar a remoção entregue aqui) e qualquer
tela do front.

**O que já existe e não é reespecificado**:

- **Tabelas do esquema inicial**: `reporter_identities` (uma por denúncia, chave de dados própria e conteúdo cifrado) e
  `identity_reveal_requests` (justificativa cifrada, status `PENDING`/`APPROVED`/`REJECTED`/`EXPIRED`, quem decidiu,
  quando, fim da janela, CHECK `reveal_four_eyes`); `reports.has_identity`.
- **Habilidades e política (feature 007)**: `identity.request` (Gestora: todas; Analista: só as atribuídas),
  `identity.approve` (DPO: todas), `IdentityRevealPolicy.requestAny`/`decideAny`/`request`/`decide` (o `decide` já nega o
  próprio pedido); `ReportAccessService.resolve` (404 igual para inexistente e fora do escopo, 410 para expurgada,
  bloqueio por conflito nega sempre, também para o DPO).
- **Parâmetro `identityReveal.windowMinutes`** (feature 008): janela de visualização, 5 a 1.440 minutos, padrão 30,
  editado pela Administradora.
- **Envio anônimo (feature 009)**: corpo fechado (campo desconhecido dá 400), protocolo e chave só na resposta 201,
  `REPORT_CREATED` na mesma transação; hoje qualquer campo de identificação é recusado.
- **Políticas do Vault** (feature 002, CRYPTO-07): a da API não tem nenhuma permissão na `identity-kek`; a do
  `identity-worker` (`datakey` e `decrypt` na `identity-kek`) já existe em `docs/deploy/vault/policies/` e é conferida
  por teste.
- **Ações da trilha**: `IDENTITY_REVEAL_REQUESTED`, `IDENTITY_REVEAL_APPROVED`, `IDENTITY_REVEAL_REJECTED` e
  `IDENTITY_REVEALED` já estão no catálogo (sem formato de metadata).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - O denunciante se identifica, se quiser (Priority: P1) 🎯 MVP

No envio da denúncia, o denunciante pode informar o nome e, se quiser, o cargo e um contato. A identificação é lacrada
com a chave própria da identidade, gravada junto com a denúncia, e ninguém da equipe a vê no trabalho do dia a dia: a
equipe só sabe que a denúncia tem identificação. Quem não se identifica envia como hoje, com a mesma resposta.

**Why this priority**: é o que o aviso de privacidade promete "quando disponível" e o que o formulário do portal espera
(PNEW-08); sem o lacre, não há o que revelar.

**Independent Test**: enviar uma denúncia com identificação e outra sem; conferir que as respostas têm o mesmo formato,
que a primeira fica com `hasIdentity` verdadeiro e uma identificação lacrada que só o serviço isolado abre, que a
segunda segue exatamente como antes e que nada da identificação aparece em log, trilha, erro ou em qualquer leitura da
equipe.

**Acceptance Scenarios**:

1. **Given** o formulário com nome, cargo e contato, **When** o denunciante envia, **Then** recebe protocolo e chave no
   mesmo formato do envio anônimo, a denúncia fica com identificação, a identificação é lacrada pelo serviço isolado com
   a chave da identidade e gravada na mesma unidade de trabalho da denúncia, e a trilha registra a criação da denúncia
   indicando só que há identificação.
2. **Given** um envio sem identificação, **When** o denunciante envia, **Then** nada muda em relação ao envio atual:
   mesma resposta, nenhum contato com o serviço isolado, denúncia sem identificação.
3. **Given** uma identificação sem nome, com nome em branco, com campo além de nome, cargo e contato ou com texto acima
   do limite, **When** o denunciante envia, **Then** recebe 400 sem eco do que digitou e nada é gravado.
4. **Given** o serviço isolado fora do ar, **When** o denunciante envia com identificação, **Then** recebe 503 com código
   estável, nada é gravado (nem a denúncia) e a identificação não fica guardada em lugar nenhum; o envio sem
   identificação continua funcionando.
5. **Given** uma denúncia com identificação, **When** a equipe lista a caixa, abre o detalhe, lê o histórico, as
   mensagens, as notas ou os anexos, **Then** nenhuma resposta traz nome, cargo ou contato — só `hasIdentity`.

---

### User Story 2 - Quem trata a denúncia pede a revelação (Priority: P1)

A Gestora, ou a Analista responsável, pede para conhecer a identidade de uma denúncia identificada, explicando por quê.
O pedido fica pendente até o DPO decidir; enquanto houver um pendente, não cabe outro na mesma denúncia. Quem pode pedir
acompanha o andamento dos pedidos daquela denúncia.

**Why this priority**: é a porta de entrada do fluxo de quatro olhos; sem pedido não há decisão nem revelação.

**Independent Test**: com uma denúncia identificada, pedir como Gestora e como Analista atribuída (201); conferir a
justificativa cifrada com a chave da denúncia e o registro na trilha; pedir de novo com um pendente (409); pedir como
Analista não atribuída, DPO, Auditora e Administradora (404 ou 403, conforme o escopo); pedir em denúncia sem
identificação (409).

**Acceptance Scenarios**:

1. **Given** uma denúncia identificada no escopo de quem pede, **When** a pessoa envia uma justificativa de 50 a 2.000
   caracteres, **Then** o pedido fica `PENDING`, a justificativa é cifrada com a chave da denúncia e a trilha registra o
   pedido sem o texto.
2. **Given** um pedido pendente na denúncia (de qualquer pessoa), **When** alguém pede de novo, **Then** recebe 409 com
   código estável e nada é gravado.
3. **Given** uma denúncia sem identificação, **When** alguém pede, **Then** recebe 409 com código estável.
4. **Given** uma justificativa curta, longa ou só com espaços, **When** a pessoa envia, **Then** recebe 400 sem eco.
5. **Given** quem pode pedir, **When** consulta os pedidos da denúncia, **Then** vê cada pedido com status efetivo,
   datas, fim da janela e se o pedido é seu, sem justificativa nem nome de ninguém.
6. **Given** um pedido aprovado cuja janela já passou, **When** alguém consulta, **Then** o status aparece como
   `EXPIRED`.

---

### User Story 3 - O DPO vê a fila de pedidos (Priority: P2)

O DPO lista os pedidos de revelação, filtrando por status, com protocolo e categoria da denúncia, quem pediu, quando e a
justificativa — sem o relato. Pedidos de denúncias em que o DPO tem conflito de interesse não aparecem.

**Why this priority**: o DPO precisa ver o que decidir; a decisão em si é a US4.

**Independent Test**: com pedidos em vários status e uma denúncia bloqueada para o DPO, listar como DPO (com e sem
filtro, paginando) e conferir os campos, a ausência do relato e do pedido bloqueado, e o registro da leitura na trilha;
listar como Gestora (403).

**Acceptance Scenarios**:

1. **Given** pedidos pendentes e decididos, **When** o DPO lista com `status=PENDING`, **Then** vê só os pendentes, em
   ordem de criação, paginados por cursor, com protocolo, categoria, quem pediu, quando, a justificativa decifrada e se
   pode decidir.
2. **Given** um bloqueio por conflito do DPO numa denúncia, **When** ele lista, **Then** os pedidos dessa denúncia não
   aparecem (o filtro está na própria consulta).
3. **Given** a leitura da lista, **When** ela termina, **Then** a trilha registra a leitura com a quantidade, sem texto.
4. **Given** quem não é DPO, **When** lista, **Then** recebe 403.

---

### User Story 4 - O DPO aprova ou rejeita (Priority: P2)

O DPO decide cada pedido pendente. A aprovação abre a janela de visualização, com o fim calculado na hora pelo parâmetro
vigente e gravado; mudar o parâmetro depois não muda janelas já abertas. Quem pediu nunca decide o próprio pedido, nem
quando acumula o perfil de DPO.

**Why this priority**: é a segunda pessoa do quatro olhos; sem ela, não há revelação.

**Independent Test**: aprovar um pedido pendente (fim da janela = agora + parâmetro), rejeitar outro, tentar decidir o
próprio pedido como pessoa com Gestora e DPO (403 e o banco recusa mesmo sem a aplicação), decidir um já decidido (409),
decidir com bloqueio por conflito (404), mudar o parâmetro e conferir que a janela gravada não muda.

**Acceptance Scenarios**:

1. **Given** um pedido pendente, **When** o DPO aprova, **Then** o pedido fica `APPROVED` com quem decidiu, quando, e o
   fim da janela gravado; a trilha registra a aprovação.
2. **Given** um pedido pendente, **When** o DPO rejeita, **Then** o pedido fica `REJECTED` com quem decidiu e quando; a
   trilha registra a rejeição; um novo pedido pode ser feito depois.
3. **Given** um pedido feito pela própria pessoa, **When** ela tenta decidir, **Then** recebe 403 e a negação vai para a
   trilha; uma gravação direta no banco com quem pediu como decisor é recusada pela regra do banco.
4. **Given** um pedido já decidido (ou decidido por outra pessoa no mesmo instante), **When** o DPO decide, **Then**
   recebe 409 com código estável e nada muda.
5. **Given** uma janela aberta, **When** a Administradora muda o parâmetro de revelação, **Then** o fim da janela gravado
   continua o mesmo.

---

### User Story 5 - Quem pediu vê a identidade dentro da janela (Priority: P2)

Com o pedido aprovado, quem pediu abre a identidade quantas vezes precisar até o fim da janela. Cada abertura é
registrada na trilha, pela API e pelo serviço isolado, que confere por conta própria se a revelação é permitida antes de
abrir. Ninguém mais vê: nem o DPO que aprovou, nem outra pessoa da equipe. Depois da janela, o pedido vira `EXPIRED` e a
resposta é 403.

**Why this priority**: é o objetivo do fluxo; depende das US2 e US4.

**Independent Test**: aprovar, abrir duas vezes (dois registros na trilha de cada lado), avançar o relógio além da janela
(403 e `EXPIRED`), tentar como o DPO que aprovou e como outra Gestora (404), tentar com pedido pendente ou rejeitado
(403), conferir `no-store` e que o serviço isolado recusa sozinho um pedido que a API mandasse fora das regras.

**Acceptance Scenarios**:

1. **Given** um pedido aprovado e dentro da janela, **When** quem pediu abre a identidade, **Then** recebe nome, cargo e
   contato informados e o fim da janela, com `Cache-Control: no-store`, e a trilha ganha um registro por abertura.
2. **Given** a janela encerrada, **When** quem pediu tenta abrir, **Then** o pedido passa a `EXPIRED` e a resposta é 403
   com código estável.
3. **Given** um pedido de outra pessoa (inclusive o DPO que aprovou), **When** alguém tenta abrir, **Then** recebe 404,
   sem saber se o pedido existe, e a negação vai para a trilha.
4. **Given** um pedido pendente, rejeitado ou expirado, **When** quem pediu tenta abrir, **Then** recebe 403 com código
   estável.
5. **Given** quem pediu perdeu o acesso à denúncia (deixou de ser a responsável ou foi bloqueada por conflito), **When**
   tenta abrir, **Then** recebe 404, como em qualquer denúncia fora do escopo.
6. **Given** um pedido que não está aprovado, já passou da janela, foi decidido por quem pediu ou é de outra pessoa,
   **When** o serviço isolado recebe a ordem de abrir, **Then** ele recusa sem decifrar e registra a recusa na trilha,
   mesmo que a API tenha mandado a ordem.

---

### User Story 6 - Isolamento e expurgo da identidade (Priority: P3)

A operação garante que só o serviço isolado tem a chave da identidade: processo e container próprios, sem porta exposta
fora da rede interna, perfil de banco próprio com acesso mínimo e credencial própria no cofre de chaves. A credencial da
API é recusada pelo cofre ao tentar usar a chave da identidade. Quando a denúncia for expurgada, a identificação e os
pedidos vão junto.

**Why this priority**: o isolamento é transversal às US1 e US5 (que já o usam); esta história fecha a operação, as
provas e o gancho do expurgo.

**Independent Test**: credencial da API recebe 403 do cofre na chave da identidade; o perfil de banco do serviço
isolado não lê nem escreve fora do permitido; o perfil da API não lê o conteúdo lacrado; o serviço só aceita conexão de
quem apresenta o certificado da API; a remoção para o expurgo apaga identificação e pedidos da denúncia e é idempotente.

**Acceptance Scenarios**:

1. **Given** a credencial da API no cofre, **When** tenta gerar ou abrir uma chave da identidade, **Then** o cofre
   responde 403.
2. **Given** o perfil de banco do serviço isolado, **When** tenta ler o relato, alterar um pedido ou apagar da trilha,
   **Then** o banco recusa; ele só lê identificações e pedidos e grava na trilha.
3. **Given** o perfil de banco da API, **When** tenta ler o conteúdo lacrado ou a chave de dados da identificação,
   **Then** o banco recusa; a API só grava a identificação lacrada e a apaga no expurgo.
4. **Given** uma conexão ao serviço isolado sem o certificado da API, **When** ela tenta lacrar ou abrir, **Then** a
   conexão é recusada antes de qualquer processamento.
5. **Given** uma denúncia identificada com pedidos, **When** o expurgo chama a remoção, **Then** a identificação e os
   pedidos somem; chamar de novo não falha.

### Edge Cases

- Envio com identificação e o serviço isolado lento: o tempo de espera é limitado; estourado, 503 e nada gravado.
- O serviço isolado lacra, mas a gravação da denúncia falha (por exemplo, colisão de protocolo esgotada): nada fica
  gravado; a trilha do serviço isolado registra o lacre feito, sem dado da pessoa.
- Dois pedidos simultâneos na mesma denúncia: só um fica pendente (regra no banco); o outro recebe 409.
- Duas decisões simultâneas no mesmo pedido: só uma vale; a outra recebe 409.
- Aprovação no limite da janela: o fim da janela é calculado com o relógio da aprovação e gravado; a abertura compara
  com o relógio da abertura.
- Pedido aprovado que ninguém abriu até o fim da janela: aparece como `EXPIRED` nas leituras; o status gravado muda na
  próxima tentativa de abertura.
- Denúncia expurgada com pedido: 410 em toda operação sobre ela, para quem está no escopo.
- Analista deixa de ser a responsável depois de pedir: o pedido continua (o DPO pode decidir), mas a abertura exige o
  escopo vigente.
- Pessoa que acumula Gestora e DPO: pode pedir e pode decidir pedidos de outras pessoas, nunca o próprio.
- Identificação com caracteres de controle, emojis ou textos no limite: aceitos dentro do limite, recusados acima, sem
  eco.
- Credencial do serviço isolado expirada ou cofre fora do ar: lacre e abertura respondem 503, sem detalhe.

## Requirements _(mandatory)_

### Functional Requirements

**Identificação no envio (IDV-01, IDV-06)**

- **FR-001**: O envio da denúncia DEVE aceitar um campo opcional `identity` com `name` obrigatório e `jobTitle` e
  `contact` opcionais, cada um de 1 a 200 caracteres e não só espaços; qualquer outro campo DEVE ser recusado (400).
- **FR-002**: A identificação DEVE ser lacrada pelo serviço isolado com uma chave de dados própria, gerada na chave da
  identidade, e contexto `reporter_identities.payload_enc:<id da denúncia>`; a API NÃO DEVE guardar a identificação em
  claro além da requisição, nem em cache, fila, log ou arquivo.
- **FR-003**: A identificação lacrada DEVE ser gravada na mesma transação da denúncia, que passa a ter `hasIdentity`
  verdadeiro; falhou o lacre ou a gravação, nada fica gravado.
- **FR-004**: O envio sem identificação NÃO DEVE contatar o serviço isolado nem mudar em nada: mesmo corpo de resposta,
  mesmo caminho de gravação, mesma trilha.
- **FR-005**: A resposta do envio com identificação DEVE ter exatamente o formato do envio anônimo (protocolo, chave e
  data), sem indicar se houve identificação.
- **FR-006**: A trilha DEVE registrar a criação da denúncia identificada com a indicação de que há identificação, e o
  serviço isolado DEVE registrar o lacre; nenhum dos dois registros leva dado da pessoa.
- **FR-007**: Com o serviço isolado indisponível ou lento além do limite, o envio com identificação DEVE responder 503
  com código estável e nada gravar.
- **FR-008**: Nenhuma leitura da equipe (caixa, detalhe, histórico, mensagens, notas, anexos, indicadores) nem do
  denunciante DEVE trazer nome, cargo ou contato.

**Pedido de revelação (IDV-02)**

- **FR-009**: Quem tem `identity.request` no escopo da denúncia DEVE poder pedir a revelação com justificativa de 50 a
  2.000 caracteres (não só espaços); a rota segue o acesso por registro (404 fora do escopo, 410 expurgada).
- **FR-010**: O pedido DEVE ser recusado (409) em denúncia sem identificação e quando já houver um pedido pendente na
  denúncia; a unicidade do pendente DEVE ser garantida também no banco.
- **FR-011**: A justificativa DEVE ser cifrada com a chave da denúncia e contexto pelo id do pedido, antes da transação.
- **FR-012**: O pedido DEVE ser registrado na trilha (`IDENTITY_REVEAL_REQUESTED`) com o id da denúncia, na mesma
  transação.
- **FR-013**: Quem tem `identity.request` no escopo da denúncia DEVE poder consultar os pedidos dela, com status
  efetivo, datas, fim da janela e se o pedido é seu, sem justificativa nem nomes.

**Fila do DPO (IDV-03)**

- **FR-014**: Quem tem `identity.approve` DEVE poder listar os pedidos, com filtro opcional por status efetivo, paginado
  por cursor, com protocolo, categoria, quem pediu (id e nome), quando, a justificativa decifrada, a decisão e se pode
  decidir; sem o relato.
- **FR-015**: A lista DEVE aplicar o escopo do DPO (bloqueio por conflito) no `WHERE` da própria consulta.
- **FR-016**: A leitura da lista DEVE ser registrada na trilha com a quantidade de itens, antes da resposta (princípio V:
  a lista decifra justificativas).

**Decisão (IDV-04)**

- **FR-017**: Quem tem `identity.approve` no escopo da denúncia DEVE poder aprovar ou rejeitar um pedido pendente; quem
  pediu NÃO DEVE decidir o próprio pedido (403 na aplicação, com negação na trilha, e CHECK no banco).
- **FR-018**: A aprovação DEVE gravar o fim da janela como o instante da aprovação mais `identityReveal.windowMinutes`
  lido na hora; mudanças posteriores do parâmetro NÃO DEVEM alterar janelas gravadas.
- **FR-019**: A decisão DEVE ser uma gravação condicionada ao status `PENDING`; sem linha afetada, 409 com código
  estável.
- **FR-020**: Aprovação e rejeição DEVEM ser registradas na trilha (`IDENTITY_REVEAL_APPROVED`,
  `IDENTITY_REVEAL_REJECTED`) com o id da denúncia, na mesma transação.

**Revelação (IDV-05, IDV-06)**

- **FR-021**: Só quem pediu DEVE poder abrir a identidade, só com o pedido `APPROVED`, só dentro da janela e só com o
  escopo vigente de `identity.request` na denúncia; pedido de outra pessoa responde 404 (com negação na trilha), pedido
  não aprovado responde 403 e, fora da janela, o pedido passa a `EXPIRED` e a resposta é 403.
- **FR-022**: A decifragem DEVE ser feita só pelo serviço isolado, que antes confere no banco, por conta própria, que o
  pedido está `APPROVED`, dentro da janela, decidido por pessoa diferente de quem pediu e que quem pede é quem pediu;
  qualquer falha é recusada sem decifrar e registrada na trilha pelo próprio serviço.
- **FR-023**: Cada abertura DEVE gerar `IDENTITY_REVEALED` (API, pessoa da equipe) e `IDENTITY_DECRYPTED` (serviço
  isolado), sem dado da pessoa; a API só responde depois de gravar o seu registro.
- **FR-024**: A resposta da abertura DEVE ter `Cache-Control: no-store` e trazer só nome, cargo e contato informados e o
  fim da janela.

**Isolamento, operação e expurgo (IDV-06)**

- **FR-025**: O serviço isolado DEVE rodar em processo e container próprios, da mesma imagem, sem porta publicada fora
  da rede interna, aceitando só conexões autenticadas por certificado do cliente da API e respondendo só com o
  certificado próprio.
- **FR-026**: O serviço isolado DEVE ser o único com credencial na chave da identidade; a credencial da API DEVE receber
  403 do cofre nessa chave (teste de integração).
- **FR-027**: O serviço isolado DEVE usar um perfil de banco próprio que só lê `reporter_identities` e
  `identity_reveal_requests` e só insere (e lê o último elo) na trilha; o perfil da API NÃO DEVE ler o conteúdo lacrado
  nem a chave de dados da identificação.
- **FR-028**: O módulo DEVE oferecer ao expurgo (RET-02) uma remoção idempotente da identificação e dos pedidos de uma
  denúncia, na transação de quem chama.
- **FR-029**: O serviço isolado NÃO DEVE escrever identificação, justificativa, chave ou corpo de requisição em log; os
  erros dele levam só códigos.

### Privacy & Security _(mandatory)_

- **Personal or sensitive data handled**: nome, cargo e contato que o denunciante decide informar (o mínimo para a equipe
  poder ouvi-lo quando a apuração exigir); justificativa do pedido de revelação (pode citar fatos da denúncia).
- **Anonymity impact**: rota pública tocada: só `POST /api/public/v1/reports` (campo novo no corpo). Nada de IP,
  user-agent ou cabeçalho; nada no caminho ou na query. Quem não se identifica não passa por nenhum caminho novo e recebe
  a mesma resposta.
- **Encryption**: identificação com chave de dados própria protegida pela `identity-kek`, só pelo serviço isolado;
  justificativa com a chave da denúncia (`report-kek`). Canal API ↔ serviço isolado cifrado e autenticado nos dois
  sentidos.
- **Access**: pedir com `identity.request` (Gestora: todas; Analista: atribuídas); decidir e listar com
  `identity.approve` (DPO), sempre com o bloqueio por conflito; abrir só quem pediu, com o escopo vigente; nunca o
  próprio pedido decidido pela mesma pessoa.
- **Audit events**: `REPORT_CREATED` (com `hasIdentity`), `IDENTITY_SEALED` e `IDENTITY_DECRYPTED` (serviço isolado),
  `IDENTITY_REVEAL_REQUESTED`, `IDENTITY_REVEAL_REQUESTS_VIEWED`, `IDENTITY_REVEAL_APPROVED`, `IDENTITY_REVEAL_REJECTED`,
  `IDENTITY_REVEALED`, `ACCESS_DENIED`; metadata só com ids, códigos, contagens e datas.
- **Retention**: no expurgo da denúncia, a identificação (com a chave de dados que a protege) e os pedidos são apagados;
  backups seguem a D26 (risco registrado no RIPD).

### Key Entities _(include if feature involves data)_

- **Identificação lacrada**: uma por denúncia; chave de dados própria protegida pela chave da identidade e conteúdo
  versionado (`name`, `jobTitle?`, `contact?`) cifrado com contexto pelo id da denúncia.
- **Pedido de revelação**: denúncia, quem pediu, justificativa cifrada, status (`PENDING`, `APPROVED`, `REJECTED`,
  `EXPIRED`), quem decidiu, quando, fim da janela; no máximo um pendente por denúncia; quem decide nunca é quem pediu.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: 100% das denúncias identificadas têm a identificação lacrada pela chave da identidade e gravada junto; 0
  ocorrência de nome, cargo, contato ou justificativa em log, trilha, erro ou leitura da equipe nos testes de não
  vazamento (com textos curtos).
- **SC-002**: O envio anônimo segue com o mesmo corpo de resposta e sem nenhuma chamada nova (provado por teste), e o
  envio identificado responde no mesmo formato.
- **SC-003**: Em 100% das tentativas, quem pediu não decide o próprio pedido, mesmo com gravação direta no banco.
- **SC-004**: Cada abertura da identidade gera exatamente um registro da API e um do serviço isolado; depois da janela,
  100% das tentativas recebem 403.
- **SC-005**: A credencial da API recebe 403 do cofre na chave da identidade, e o serviço isolado recusa toda ordem de
  abertura fora das regras, mesmo vinda da API.
- **SC-006**: Pedido, decisão e abertura respondem em até 1 s no ambiente de desenvolvimento; o envio identificado em
  até 1 s a mais que o anônimo.

## Assumptions

- **Envio anônimo "sem diferença observável"**: lido como "o envio de quem não se identifica continua exatamente igual"
  (mesmo corpo de resposta, mesmo caminho, nenhuma chamada nova e nenhuma dependência do serviço isolado). O envio
  identificado responde no mesmo formato, mas leva o tempo do lacre: igualar o tempo exigiria que todo envio anônimo
  dependesse do serviço isolado (indisponibilidade dele derrubaria o canal) e o tamanho da requisição já difere de
  qualquer forma.
- **Prazo do pedido**: o único prazo é o fim da janela de visualização (`identityReveal.windowMinutes`, gravado na
  aprovação e nunca recalculado, D65). Não há prazo para o DPO decidir: o backlog não prevê e o catálogo não tem
  parâmetro para isso.
- **Nome obrigatório**: segue o IDV-01 (`name` obrigatório quando houver identificação). O PNEW-08 do front diz "todos
  opcionais": divergência para o front ajustar.
- **Limites da identificação**: 200 caracteres por campo, como nome e papel dos envolvidos (decisão de 28/11/2026,
  minimização).
- **Lista do DPO auditada**: o IDV-03 diz "nenhuma auditoria", mas a lista decifra justificativas; a constituição
  (princípio V) prevalece, como na lista de bloqueios (D85, D93).
- **Pedidos da denúncia para quem pede**: rota de leitura acrescentada ao backlog para o front mostrar o status em vez de
  um novo formulário (BIDV-01) e a contagem regressiva (BIDV-04), sem decifrar nada.
- **Notificação aos DPOs e a quem pediu**: pelos eventos da feature 015, publicados depois do commit (D109, D110).
- **Pedido em denúncia encerrada**: permitido enquanto não expurgada (o backlog não restringe por status).
