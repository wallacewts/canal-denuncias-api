# Feature Specification: Gestão do caso pela equipe (estados, atribuição, prioridade, conflito, notas e histórico)

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-28

**Status**: Draft (aguardando as decisões do usuário antes do implement)

**Input**: User description: "Próximo item do backlog: `docs/tarefas/09-case-management.md` (CASE-01 a CASE-08). Os
critérios de aceite e as decisões do `docs/adr/README.md` valem como requisitos — em especial D20, D22, D23, D45, D46,
D56, D59 a D62, D65, D77 e D78. O que as features 007 a 010 entregaram (`ReportAccessService.resolve`,
`scopeReportsFor`, habilidades `reports.triage`/`reports.treat`, `computeDeadlines`, `SettingsService`, caixa e
detalhe, `reports.reply_due_at`, os CHECKs de prazo de resposta e de desfecho, `reporterCanReply`) só é referenciado. O
contrato deve servir às telas de triagem e tratativa do backoffice (BREP-03 a 05 e BCASE-01 a 06 do front);
divergências entram no relatório. Pontos de atenção: transições válidas e auditadas; concorrência entre duas pessoas no
mesmo caso; prazos gravados que não são recalculados (D65); escopo por registro; conflito de interesse; nada de
conteúdo da denúncia em log ou trilha."

## Escopo

A feature dá à equipe as ferramentas para tratar uma denúncia do recebimento ao arquivamento: mudar o status pela
máquina de estados (com desfecho, justificativa e prazos gravados), atribuir e retirar o responsável, definir a
prioridade, marcar e remover conflitos de interesse, registrar notas internas e ver a linha do tempo do caso. Inclui o
cálculo da data de expurgo no encerramento (RET-01), porque a transição de encerramento depende dele.

**Tarefas do backlog cobertas**: CASE-01 a CASE-07 e RET-01 (antecipada: "função usada pela máquina de estados ao
encerrar").

**O que já existe e não é reespecificado**:

- **Acesso por registro (feature 007, D59 a D62)**: a rota declara a habilidade; a denúncia por id passa pelo
  `resolve` (404 igual para inexistente e fora do escopo, auditado; 410 para expurgada dentro do escopo); a operação é
  autorizada sobre os fatos devolvidos. `reports.triage` é da Gestora (todas as denúncias); `reports.treat` é da Gestora
  (todas) e da Analista (só as atribuídas a ela); `reports.read` inclui também o DPO (todas, só leitura, D20). Bloqueio
  por conflito nega sempre.
- **Prazos (feature 008, D23, D65)**: `computeDeadlines` calcula o prazo da equipe e o prazo de resposta do denunciante
  a partir do início do status; o prazo da equipe fica suspenso em `AWAITING_REPORTER`; prazo gravado não muda quando o
  parâmetro muda. Parâmetros de retenção entre 30 e 3.650 dias.
- **Caixa e detalhe (feature 009, D71)**: `GET /reports` e `GET /reports/:id`, com responsável, prioridade, prazo e
  vencimento.
- **Acompanhamento (feature 010, D77, D78)**: `reports.reply_due_at` existe se, e somente se, `AWAITING_REPORTER`;
  `CONCLUDED` exige desfecho; o denunciante vê o status público derivado do histórico.
- **Catálogo da trilha (feature 003)**: as ações `REPORT_STATUS_CHANGED`, `REPORT_PRIORITY_CHANGED`,
  `REPORT_ASSIGNED`, `REPORT_UNASSIGNED`, `REPORT_ACCESS_BLOCKED`, `REPORT_ACCESS_UNBLOCKED`, `INTERNAL_NOTE_CREATED` e
  `INTERNAL_NOTES_VIEWED` já existem; as quatro primeiras já têm formato de metadata.
- **Regra da feature 005 (R4)**: desativar ou retirar o perfil de Analista de quem tem denúncias abertas atribuídas é
  recusado; a atribuição deve travar a pessoa atribuída e conferir status e perfil na mesma transação.

**Fora do escopo**: mensagens da equipe e do denunciante (MSG-01 a MSG-04; a MSG-01 usará a transição desta feature
quando o denunciante responder), avisos por e-mail ao atribuir (NOT-02), marcação diária de prazo de resposta vencido
(CASE-08, marco Produção), legal hold e expurgo (RET-02, RET-03), revelação de identidade (IDV), anexos e qualquer tela
do front.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Mudar o status da denúncia pela máquina de estados (Priority: P1)

A Gestora coloca a denúncia em triagem, encaminha para investigação (com responsável) ou a encerra como inválida; a
responsável (ou a Gestora) pede informações ao denunciante, retoma a investigação e conclui com desfecho e
justificativa; a Gestora arquiva o que foi encerrado. Cada mudança respeita a tabela de transições, grava os prazos e o
encerramento, fica no histórico (com a justificativa protegida) e na trilha. O detalhe da denúncia diz quais mudanças a
pessoa pode fazer agora e o que falta para cada uma.

**Why this priority**: sem a máquina de estados nenhuma denúncia sai de "Recebida"; o denunciante não vê andamento,
prazos não correm e nada é concluído. É o centro do marco do MVP.

**Independent Test**: preparar denúncias em cada status, com e sem responsável, e pedir cada transição (válidas e
inválidas) com cada perfil; conferir status, prazos, encerramento, histórico, trilha, códigos de erro e o
`allowedTransitions` do detalhe; disparar duas transições simultâneas na mesma denúncia.

**Acceptance Scenarios**:

1. **Given** a tabela de transições do backlog, **When** cada par (de, para) é pedido, **Then** os pares da tabela são
   aceitos e todos os outros (inclusive para o mesmo status, para `RECEIVED`, a partir de `ARCHIVED`) respondem 409
   `INVALID_TRANSITION`, sem gravar nada.
2. **Given** uma transição da tabela, **When** é pedida por quem não tem a habilidade dela (Analista pedindo
   `RECEIVED → IN_TRIAGE`, triagem, invalidação ou arquivamento; DPO pedindo qualquer transição), **Then** 403 com
   `ACCESS_DENIED` na trilha; **When** é pedida por Analista sobre denúncia não atribuída a ela ou por alguém bloqueado
   por conflito, **Then** 404 igual ao de denúncia inexistente.
3. **Given** `IN_TRIAGE` sem responsável, **When** a Gestora pede `UNDER_INVESTIGATION`, **Then** 400
   `ASSIGNEE_REQUIRED`; **Given** `IN_TRIAGE → INVALID` ou qualquer `→ CONCLUDED` sem justificativa, **Then** 400
   `JUSTIFICATION_REQUIRED`; **Given** `→ CONCLUDED` sem desfecho, **Then** 400 `OUTCOME_REQUIRED`; **Given** desfecho em
   transição para outro status, **Then** 400 `OUTCOME_NOT_ALLOWED`.
4. **Given** uma denúncia em `UNDER_INVESTIGATION`, **When** a responsável pede `AWAITING_REPORTER` sem que a equipe
   tenha enviado mensagem ao denunciante desde a última entrada em investigação, **Then** 400
   `REPORTER_MESSAGE_REQUIRED`; com a mensagem, a transição é aceita.
5. **Given** uma transição aceita, **When** o banco é examinado, **Then** na mesma unidade de trabalho: o status mudou;
   o prazo da equipe foi gravado a partir do instante da transição pelo cálculo de prazos (nulo em
   `AWAITING_REPORTER` e nos encerrados); o prazo de resposta do denunciante foi gravado ao entrar em
   `AWAITING_REPORTER` e limpo ao sair; ao encerrar (`CONCLUDED`, `INVALID`), a data de encerramento e a data de expurgo
   (pelo desfecho ou pela invalidação, contada do encerramento) foram gravadas; ao arquivar, as duas não mudam; o
   histórico ganhou uma linha com de, para, desfecho, ator e a justificativa cifrada com a chave da denúncia; a trilha
   ganhou `REPORT_STATUS_CHANGED` com `from`, `to` e `outcome` (só códigos).
6. **Given** um prazo já gravado, **When** um parâmetro de SLA ou de retenção muda, **Then** o prazo gravado não muda;
   só a próxima transição usa o valor novo.
7. **Given** duas transições pedidas ao mesmo tempo sobre a mesma denúncia no mesmo status, **When** ambas chegam,
   **Then** exatamente uma é aplicada e a outra recebe 409 `REPORT_CHANGED`, sem gravar histórico nem trilha de
   mudança; o mesmo vale se a responsável perde a atribuição (ou é bloqueada) entre a leitura e a gravação.
8. **Given** o pedido traz o status que a pessoa viu (`from`) e ele já não é o atual, **When** a transição é pedida,
   **Then** 409 `REPORT_CHANGED`, mesmo que a transição fosse válida a partir do status atual.
9. **Given** qualquer pessoa com acesso ao detalhe, **When** o detalhe é aberto, **Then** ele traz o prazo de resposta
   do denunciante (instante exato ou nulo) e a lista das transições que aquela pessoa pode pedir agora, cada uma com o
   que exige (justificativa, desfecho) e o que ainda falta (responsável, mensagem ao denunciante); o DPO recebe a lista
   vazia.
10. **Given** uma transição aceita, **When** a resposta chega, **Then** ela traz o estado do caso atualizado (status,
    desfecho, prioridade, responsável, prazos, encerramento e transições possíveis), sem conteúdo do relato.
11. **Given** uma justificativa com textos-marcador (inclusive curtos, como `XQZ`), **When** a transição é feita ou
    recusada, **Then** o texto não aparece em logs, na trilha, em respostas de erro nem em coluna em claro do banco.

---

### User Story 2 - Atribuir e retirar o responsável (Priority: P1)

A Gestora escolhe, entre as analistas ativas e sem conflito naquela denúncia, quem vai tratá-la; pode trocar ou retirar
a responsável. A troca fecha a atribuição anterior e abre a nova, e quem foi retirada perde o acesso de Analista àquela
denúncia.

**Why this priority**: a investigação exige responsável (US1) e a Analista só enxerga o que lhe foi atribuído (D60).

**Independent Test**: listar as analistas elegíveis de uma denúncia, atribuir, trocar e retirar; tentar atribuir pessoa
inativa, bloqueada, sem o perfil, inexistente ou bloqueada por conflito; atribuir enquanto outra pessoa desativa a
analista; conferir histórico de atribuições, trilha e o acesso da analista.

**Acceptance Scenarios**:

1. **Given** uma denúncia aberta, **When** a Gestora pede as analistas elegíveis, **Then** recebe só pessoas ativas com
   perfil de Analista e sem bloqueio por conflito naquela denúncia, com id e nome, em ordem de nome.
2. **Given** uma analista elegível, **When** a Gestora a atribui, **Then** o responsável passa a ser ela, a atribuição
   anterior (se houver) é fechada com data e autor, a nova é aberta, e a trilha ganha `REPORT_UNASSIGNED` (da anterior,
   se houver) e `REPORT_ASSIGNED`, só com ids; a resposta traz o estado do caso.
3. **Given** a mesma analista já atribuída, **When** é atribuída de novo, **Then** 200 sem gravar nada nem auditar.
4. **Given** uma pessoa inexistente, inativa, bloqueada no sistema, sem o perfil de Analista, ou com bloqueio por
   conflito naquela denúncia, **When** a Gestora tenta atribuí-la, **Then** 409 (`ASSIGNEE_NOT_ELIGIBLE` ou
   `ASSIGNEE_BLOCKED`) e nada muda.
5. **Given** uma atribuição e uma desativação da mesma analista ao mesmo tempo, **When** ambas terminam, **Then** ou a
   atribuição foi recusada (pessoa já inativa) ou a desativação foi recusada com `USER_HAS_ASSIGNED_REPORTS`; nunca uma
   analista inativa fica com denúncia aberta atribuída.
6. **Given** uma denúncia com responsável, **When** a Gestora retira a responsável, **Then** o responsável fica vazio,
   a atribuição é fechada, a trilha ganha `REPORT_UNASSIGNED` e a analista retirada passa a receber 404 naquela
   denúncia; sem responsável, a retirada responde 200 sem gravar nada.
7. **Given** uma denúncia encerrada (`CONCLUDED`, `INVALID`, `ARCHIVED`), **When** a Gestora tenta atribuir ou retirar,
   **Then** 409 `REPORT_CLOSED` (a responsável fica como histórico).
8. **Given** uma Analista ou o DPO, **When** tentam atribuir, retirar ou listar elegíveis, **Then** 403.

---

### User Story 3 - Marcar e remover conflito de interesse (Priority: P1)

A Gestora marca, com um motivo, que uma pessoa da equipe não pode acessar uma denúncia (por exemplo, por ser citada
nela) e pode remover a marcação depois. Qualquer pessoa com acesso a uma denúncia pode declarar conflito sobre si
mesma e perde o acesso na hora.

**Why this priority**: é a garantia do princípio IV de que quem está envolvido não lê nem trata a denúncia; o
`resolve` já nega o acesso, mas até agora ninguém conseguia marcar o conflito.

**Independent Test**: bloquear uma analista atribuída e conferir que a atribuição foi desfeita e que ela recebe 404;
declarar conflito sobre si mesmo e conferir a perda do acesso; remover o bloqueio e conferir o acesso de volta; listar os
bloqueios ativos com o motivo; conferir trilha e histórico.

**Acceptance Scenarios**:

1. **Given** uma denúncia, **When** a Gestora bloqueia uma pessoa da equipe com motivo, **Then** o bloqueio fica ativo,
   o motivo é cifrado com a chave da denúncia, a trilha ganha `REPORT_ACCESS_BLOCKED` (id da pessoa e se foi
   autodeclarado, nunca o motivo) e a pessoa passa a receber 404 na denúncia, no detalhe, na caixa e em todas as rotas
   do caso.
2. **Given** a responsável atual, **When** ela é bloqueada, **Then** na mesma unidade de trabalho a atribuição é
   desfeita (com `REPORT_UNASSIGNED`).
3. **Given** uma pessoa com acesso à denúncia (Gestora, Analista atribuída ou DPO), **When** declara conflito sobre si
   mesma, **Then** 204, o bloqueio fica ativo (motivo opcional), a atribuição dela é desfeita se for a responsável, e a
   próxima requisição dela à denúncia recebe 404.
4. **Given** um bloqueio ativo, **When** a Gestora (não bloqueada naquela denúncia) o remove, **Then** o bloqueio é
   encerrado com data e autor (não apagado), a trilha ganha `REPORT_ACCESS_UNBLOCKED` e a pessoa recupera o acesso que
   o perfil dela dá (a atribuição desfeita não volta sozinha).
5. **Given** um bloqueio já ativo para a pessoa, **When** é pedido de novo, **Then** 409 `ALREADY_BLOCKED`; **Given**
   nenhum bloqueio ativo, **When** a remoção é pedida, **Then** 409 `NOT_BLOCKED`; **Given** pessoa inexistente,
   **When** o bloqueio é pedido, **Then** 409 `BLOCK_TARGET_INVALID`.
6. **Given** a Gestora, **When** lista os bloqueios ativos da denúncia, **Then** recebe pessoa, autor, data, se foi
   autodeclarado e o motivo decifrado, e a leitura fica na trilha; Analista e DPO recebem 403.
7. **Given** um bloqueio removido e refeito depois, **When** o histórico é consultado, **Then** os dois períodos
   aparecem.

---

### User Story 4 - Definir a prioridade (Priority: P2)

A Gestora define a prioridade da denúncia (baixa, média, alta ou crítica) para orientar a caixa.

**Why this priority**: a caixa já filtra por prioridade, mas sem prioridade definida o filtro não tem uso; não bloqueia
o fluxo do MVP.

**Independent Test**: definir e trocar a prioridade e conferir a caixa, a trilha (de/para) e as recusas.

**Acceptance Scenarios**:

1. **Given** uma denúncia aberta, **When** a Gestora define a prioridade, **Then** ela é gravada e a trilha ganha
   `REPORT_PRIORITY_CHANGED` com o valor anterior (se havia) e o novo; a resposta traz o estado do caso.
2. **Given** a mesma prioridade, **When** é definida de novo, **Then** 200 sem gravar nem auditar.
3. **Given** valor fora dos quatro, **Then** 400; **Given** denúncia encerrada, **Then** 409 `REPORT_CLOSED`;
   **Given** Analista ou DPO, **Then** 403.

---

### User Story 5 - Registrar e ler notas internas (Priority: P2)

A responsável e a Gestora registram notas de trabalho que o denunciante nunca vê; quem lê a denúncia lê as notas, com
autor e horário exato.

**Why this priority**: o registro da investigação fica fora do sistema sem notas, mas o fluxo de status funciona sem
elas.

**Independent Test**: criar notas como Gestora e Analista atribuída, ler como DPO, conferir paginação, cifragem, trilha
e que nenhuma rota pública devolve notas.

**Acceptance Scenarios**:

1. **Given** quem pode tratar a denúncia, **When** registra uma nota de 1 a 5.000 caracteres (não só espaços), **Then**
   201 com id, autor (id e nome), instante exato e o texto; no banco, só o texto cifrado com a chave da denúncia; a
   trilha ganha `INTERNAL_NOTE_CREATED` (id da nota e da denúncia, sem texto).
2. **Given** quem lê a denúncia (inclusive o DPO), **When** lista as notas, **Then** recebe a página em ordem de criação
   com cursor, e a trilha ganha `INTERNAL_NOTES_VIEWED` antes da resposta.
3. **Given** o DPO, **When** tenta registrar nota, **Then** 403; **Given** denúncia expurgada, **Then** 410.
4. **Given** texto vazio, só espaços ou acima de 5.000, **Then** 400 sem eco.
5. **Given** todas as rotas públicas, **When** são chamadas, **Then** nenhuma devolve notas (teste).

---

### User Story 6 - Ver a linha do tempo do caso (Priority: P2)

Quem lê a denúncia vê uma linha do tempo única com as mudanças de status (com desfecho, autor, horário exato e
justificativa), as atribuições e retiradas e os bloqueios e desbloqueios.

**Why this priority**: dá contexto a quem assume o caso e é a tela BREP-03 do front; não bloqueia o fluxo.

**Independent Test**: percorrer um caso completo (triagem, atribuição, troca, bloqueio, investigação, pedido de
informação, conclusão, arquivamento) e conferir a linha do tempo, a ordem, a justificativa decifrada e a trilha.

**Acceptance Scenarios**:

1. **Given** um caso com mudanças de status, atribuições e bloqueios, **When** a linha do tempo é pedida, **Then** ela
   traz todos os eventos em ordem cronológica, cada um com tipo, instante exato, autor (pessoa da equipe, denunciante ou
   sistema, sem nome para o denunciante) e os dados do evento (de/para/desfecho/justificativa; pessoa atribuída ou
   retirada; pessoa bloqueada ou desbloqueada e se foi autodeclarado), sem o motivo do bloqueio.
2. **Given** a leitura da linha do tempo, **When** a trilha é examinada, **Then** há um `REPORT_VIEWED` com o id da
   denúncia, gravado antes da resposta.
3. **Given** denúncia expurgada, **Then** 410; **Given** quem não alcança a denúncia, **Then** 404.

### Edge Cases

- Gestora que também é Analista atribuída: as habilidades somam; pode tudo que a Gestora pode.
- Administrador com perfil de Gestora acumulado (D21): age como Gestora; sem o perfil, 403.
- Denúncia em `UNDER_INVESTIGATION` cuja responsável foi bloqueada: fica sem responsável e continua tratável pela
  Gestora; voltar a ter responsável é uma nova atribuição.
- `AWAITING_REPORTER → UNDER_INVESTIGATION` pedido pela equipe: o prazo da equipe recomeça do instante da retomada (D23)
  e o prazo de resposta volta a nulo; a MSG-01 fará o mesmo quando o denunciante responder, com ator denunciante.
- Prazo de resposta do denunciante já vencido em `AWAITING_REPORTER`: nada muda sozinho; a equipe retoma ou conclui
  (CASE-08 fica fora).
- Arquivamento de denúncia `CONCLUDED`: mantém desfecho, data de encerramento e data de expurgo; de `INVALID`: idem, sem
  desfecho.
- Denúncia expurgada: as operações que cifram ou decifram (transição com justificativa, bloqueio com motivo, notas,
  linha do tempo, lista de bloqueios) respondem 410; as que não precisam da chave (prioridade, atribuição, transição sem
  justificativa) seguem as regras de status (expurgo só ocorre em denúncia encerrada, então caem em `REPORT_CLOSED` ou
  `INVALID_TRANSITION`).
- Pedido com campo a mais, `to` fora do enum, justificativa vazia ou acima do limite: 400 sem eco.
- Parâmetro de SLA ausente ou inválido no banco no momento da transição: erro genérico, nada gravado.
- Cofre de chaves indisponível ao cifrar a justificativa, o motivo ou a nota: 503, nada gravado.
- Falha ao gravar a trilha: a operação inteira é desfeita.

## Requirements _(mandatory)_

### Functional Requirements

**Máquina de estados (CASE-01, CASE-02)**

- **FR-001**: A tabela de transições DEVE existir numa função pura, única fonte para validar pedidos e montar as
  transições possíveis do detalhe: `RECEIVED → IN_TRIAGE`, `IN_TRIAGE → UNDER_INVESTIGATION` (exige responsável),
  `IN_TRIAGE → INVALID` (exige justificativa) e `CONCLUDED|INVALID → ARCHIVED` com a habilidade de triagem;
  `UNDER_INVESTIGATION → AWAITING_REPORTER` (exige mensagem da equipe ao denunciante desde a última entrada em
  investigação), `AWAITING_REPORTER → UNDER_INVESTIGATION` e `UNDER_INVESTIGATION|AWAITING_REPORTER → CONCLUDED` (exige
  desfecho e justificativa) com a habilidade de tratar. A volta `AWAITING_REPORTER → UNDER_INVESTIGATION` também pode
  ser feita pelo denunciante (pela MSG-01, ator denunciante, sem habilidade).
- **FR-002**: DEVE existir `POST /api/admin/v1/reports/:id/transitions` com corpo `{ to, outcome?, justification?,
from? }`. Transição fora da tabela → 409 `INVALID_TRANSITION`; requisito ausente → 400 com `ASSIGNEE_REQUIRED`,
  `JUSTIFICATION_REQUIRED`, `OUTCOME_REQUIRED`, `OUTCOME_NOT_ALLOWED` ou `REPORTER_MESSAGE_REQUIRED`; falta da
  habilidade da transição → 403; corrida perdida ou `from` diferente do atual → 409 `REPORT_CHANGED`.
- **FR-003**: A mudança DEVE ser uma única gravação condicionada ao status lido e ao escopo de quem pede (responsável,
  sem bloqueio), conferindo a quantidade de linhas afetadas; nenhuma linha → 409 `REPORT_CHANGED` e nada é gravado.
- **FR-004**: Na mesma unidade de trabalho da mudança: status; prazo da equipe e prazo de resposta do denunciante pelo
  cálculo de prazos a partir do instante da transição (gravado ao entrar em `AWAITING_REPORTER`, limpo ao sair);
  desfecho só ao concluir (mantido ao arquivar); data de encerramento e data de expurgo ao entrar em `CONCLUDED` ou
  `INVALID` (não mudam ao arquivar); linha no histórico com a justificativa cifrada com a chave da denúncia; registro
  `REPORT_STATUS_CHANGED` na trilha (`from`, `to`, `outcome`).
- **FR-005**: Prazos e data de expurgo gravados NÃO DEVEM ser recalculados quando parâmetros mudam (D65).
- **FR-006**: A transição DEVE ser oferecida como operação interna reutilizável dentro de uma unidade de trabalho
  existente, com ator denunciante (para a MSG-01) ou da equipe.
- **FR-007**: O detalhe da denúncia DEVE passar a trazer o prazo de resposta do denunciante e as transições que a
  pessoa pode pedir agora, cada uma com o que exige e o que falta.
- **FR-008**: Toda operação de escrita do caso DEVE responder com o estado do caso (status, desfecho, prioridade,
  responsável, prazos, vencimento, encerramento e transições possíveis), sem conteúdo do relato.

**Data de expurgo (RET-01)**

- **FR-009**: Ao encerrar, a data de expurgo DEVE ser a data de encerramento mais `retention.invalidDays` (inválida),
  `retention.unsubstantiatedDays` (improcedente) ou `retention.substantiatedDays` (procedente ou parcialmente
  procedente), lidos no momento do encerramento.

**Atribuição (CASE-03)**

- **FR-010**: DEVEM existir `PUT /api/admin/v1/reports/:id/assignee` (`{ userId }`), `DELETE
/api/admin/v1/reports/:id/assignee` e a lista de analistas elegíveis da denúncia, todas com a habilidade de triagem.
- **FR-011**: Só pessoa ativa, com perfil de Analista e sem bloqueio por conflito na denúncia pode ser atribuída, e só em
  denúncia aberta; a pessoa atribuída é travada e conferida na mesma transação (regra da feature 005).
- **FR-012**: A troca DEVE fechar a atribuição anterior (data e autor) e abrir a nova na mesma transação; no máximo uma
  atribuição aberta por denúncia (regra também no banco). Trilha: `REPORT_UNASSIGNED` e `REPORT_ASSIGNED` com o id da
  pessoa.
- **FR-013**: Atribuir quem já é responsável e retirar quando não há responsável NÃO DEVEM gravar nem auditar.

**Prioridade (CASE-04)**

- **FR-014**: DEVE existir `PUT /api/admin/v1/reports/:id/priority` (`{ priority }`) com a habilidade de triagem, só em
  denúncia aberta; trilha `REPORT_PRIORITY_CHANGED` com `from` (se havia) e `to`; mesmo valor não grava nem audita.

**Conflito de interesse (CASE-05)**

- **FR-015**: DEVEM existir `POST /api/admin/v1/reports/:id/access-blocks` (`{ userId, reason }`), `DELETE
/api/admin/v1/reports/:id/access-blocks/:userId` e `GET /api/admin/v1/reports/:id/access-blocks` com a habilidade de
  triagem, e `POST /api/admin/v1/reports/:id/access-blocks/me` (`{ reason? }`) com a habilidade de leitura.
- **FR-016**: O motivo DEVE ser cifrado com a chave da denúncia e nunca ir para a trilha, logs ou erros.
- **FR-017**: Bloquear a responsável atual DEVE desfazer a atribuição na mesma transação.
- **FR-018**: O bloqueio vale na hora para todas as rotas, a caixa e o detalhe; removê-lo encerra o registro (não
  apaga), para que a linha do tempo mostre os períodos; só um bloqueio ativo por pessoa e denúncia (regra no banco).
- **FR-019**: Só remove bloqueio quem tem a habilidade de triagem e não está bloqueado naquela denúncia.

**Notas internas (CASE-06)**

- **FR-020**: DEVEM existir `POST /api/admin/v1/reports/:id/notes` (habilidade de tratar) e `GET
/api/admin/v1/reports/:id/notes` (habilidade de leitura, inclusive o DPO), com texto de 1 a 5.000 caracteres cifrado
  com a chave da denúncia, autor e instante exato; listagem paginada por cursor em ordem de criação; trilha
  `INTERNAL_NOTE_CREATED` e `INTERNAL_NOTES_VIEWED`.
- **FR-021**: Nenhuma rota pública DEVE expor notas internas (teste).

**Linha do tempo (CASE-07)**

- **FR-022**: DEVE existir `GET /api/admin/v1/reports/:id/history` (habilidade de leitura) com a linha do tempo única
  (status com justificativa decifrada, atribuições e retiradas, bloqueios e desbloqueios), em ordem cronológica, sem o
  motivo do bloqueio e sem o nome de quem não é da equipe; cada leitura grava `REPORT_VIEWED` antes da resposta.

**Regras transversais**

- **FR-023**: Toda rota por id DEVE passar pelo ponto único de acesso antes de qualquer outra consulta e autorizar a
  operação sobre os fatos devolvidos (contrato da feature 007).
- **FR-024**: Justificativas, notas e motivos NUNCA DEVEM aparecer em logs, trilha, respostas de erro ou colunas em
  claro; a trilha só recebe ids, enums e booleanos.
- **FR-025**: Coerência também no banco: data de encerramento presente se, e somente se, a denúncia está encerrada;
  data de expurgo presente em toda denúncia encerrada; prazo da equipe só em status com prazo correndo.

**Testes (princípio VII)**

- **FR-026**: Testes escritos antes e falhando primeiro para: cada transição válida e inválida (função pura e rota);
  habilidade e escopo por transição; requisitos (400); concorrência (409); prazos, encerramento e expurgo gravados e não
  recalculados; histórico e trilha; atribuição (elegibilidade, troca, corrida com desativação); bloqueio (desfaz
  atribuição, perde acesso na hora, desbloqueio, autodeclaração); prioridade; notas (cifragem, DPO lê e não escreve,
  rota pública sem notas); linha do tempo; CHECKs novos; nada de justificativa, nota ou motivo em logs, trilha, erros ou
  colunas em claro (inclusive textos curtos).

### Privacy & Security _(mandatory)_

- **Personal or sensitive data handled**: justificativas de mudança de status, notas internas e motivos de conflito
  (todos texto livre, possivelmente com nomes e fatos), nomes de pessoas da equipe (responsável, autores), status,
  desfecho, prioridade e prazos (metadados já em claro).
- **Anonymity impact**: nenhuma rota pública nova nem alterada; a linha do tempo mostra o denunciante só como ator
  "denunciante", sem nenhum dado dele. O status público (feature 010) continua derivado só de status e datas; nenhuma
  justificativa ou nota chega ao denunciante.
- **Encryption**: justificativa (`report_status_history.justification_enc`), nota (`internal_notes.body_enc`) e motivo
  (`report_access_blocks.reason_enc`) cifrados com a chave de dados da denúncia, com AAD própria por registro; a chave é
  obtida e o texto é cifrado antes da transação do banco. Denúncia expurgada não pode receber nem mostrar esses textos
  (410).
- **Access**: triagem, atribuição, prioridade e bloqueios só com `reports.triage` (Gestora); mudança de status pela
  habilidade de cada transição; notas escritas com `reports.treat` e lidas com `reports.read` (o DPO lê e não escreve,
  D20); autodeclaração com `reports.read`. Escopo por registro e bloqueio pelo ponto único de acesso, repetidos na
  gravação condicionada da transição. Nenhum perfil nem habilidade nova.
- **Audit events**: `REPORT_STATUS_CHANGED` (`from`, `to`, `outcome`), `REPORT_ASSIGNED`/`REPORT_UNASSIGNED`
  (`userId`), `REPORT_PRIORITY_CHANGED` (`from`, `to`), `REPORT_ACCESS_BLOCKED` (`userId`, `self`),
  `REPORT_ACCESS_UNBLOCKED` (`userId`), `REPORT_ACCESS_BLOCKS_VIEWED` (nova, `count`), `INTERNAL_NOTE_CREATED`
  (`reportId`), `INTERNAL_NOTES_VIEWED` (`count`), `REPORT_VIEWED` (linha do tempo), `ACCESS_DENIED` nas negações; todas
  na mesma transação da operação (leituras: antes da resposta), ator da equipe pelo contexto.
- **Retention**: justificativas, notas e motivos seguem a chave da denúncia e somem no expurgo (crypto-shredding); a
  data de expurgo é gravada no encerramento e não muda com o parâmetro.

### Key Entities

- **Denúncia** (existe): status, desfecho, prioridade, responsável, prazo da equipe, prazo de resposta, encerramento e
  data de expurgo, agora gravados pela gestão do caso.
- **Histórico de status** (existe): de, para, desfecho, ator, justificativa cifrada, instante.
- **Atribuição** (existe): pessoa, quem atribuiu, abertura, encerramento e (novo) quem encerrou.
- **Bloqueio por conflito** (existe, muda): pessoa, quem bloqueou, motivo cifrado, início e (novo) encerramento e quem
  encerrou; um ativo por pessoa e denúncia.
- **Nota interna** (existe): autor, texto cifrado, instante.
- **Estado do caso** (projeção): status, desfecho, prioridade, responsável, prazos, encerramento e transições possíveis
  para quem pede.
- **Evento da linha do tempo** (projeção): mudança de status, atribuição, retirada, bloqueio, desbloqueio.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: 100% dos 49 pares (de, para) entre os 7 status são decididos como na tabela, tanto pela função pura quanto
  pela rota.
- **SC-002**: Em 100% das execuções de duas transições simultâneas sobre a mesma denúncia, exatamente uma é aplicada e a
  outra recebe 409, com uma única linha nova no histórico e um único `REPORT_STATUS_CHANGED`.
- **SC-003**: Em 100% dos casos testados, prazos e datas de expurgo gravados continuam iguais depois de mudar os
  parâmetros de SLA e retenção.
- **SC-004**: Nenhuma analista inativa fica com denúncia aberta atribuída em 100% das corridas testadas entre
  atribuição e desativação.
- **SC-005**: Uma pessoa bloqueada recebe 404 já na primeira requisição seguinte ao bloqueio, em 100% das rotas da
  denúncia testadas, e some da caixa dela.
- **SC-006**: Em 100% das operações testadas com textos-marcador (inclusive de 3 caracteres), nenhum trecho de
  justificativa, nota ou motivo aparece em logs, trilha, respostas de erro ou colunas em claro.
- **SC-007**: A Gestora leva uma denúncia de "Recebida" a "Em investigação" com responsável em no máximo 3 ações
  (triagem, atribuição, encaminhamento), cada uma respondendo em até 1 segundo no ambiente de referência.
- **SC-008**: As respostas reais das novas rotas e do detalhe passam, sem mudança, no schema publicado no OpenAPI em
  100% dos testes de contrato.

## Assumptions

- **Requisito de mensagem para `AWAITING_REPORTER`**: a mensagem da equipe vem da MSG-03 (feature de mensagens, ainda
  não feita). A regra é conferida contra a tabela `messages` (mensagem da equipe criada depois da última entrada em
  investigação); até a MSG-03, só dados preparados nos testes satisfazem a regra, e a transição fica indisponível na
  prática. Alternativas (mensagem no corpo da transição, ou adiar a regra) vão para decisão do usuário.
- **Quem retoma de `AWAITING_REPORTER`**: o backlog cita "denunciante ou responsável"; a Gestora também pode, pela
  habilidade de tratar (mesma regra das demais transições de tratamento).
- **`from` opcional**: o backlog define `{ to, outcome?, justification? }`; `from` é acrescentado (opcional) para que
  uma tela desatualizada não aplique uma transição pensada para outro status.
- **Justificativa opcional nas demais transições**: guardada quando enviada; obrigatória em `→ INVALID` e
  `→ CONCLUDED`. Limite de 2.000 caracteres (o padrão de texto livre); motivo de bloqueio também 2.000; nota 5.000.
- **Lista de analistas elegíveis**: o front não pode usar a lista de usuários (só do Administrador); rota por denúncia
  já sem inativas e bloqueadas (pedido 4 do README do front).
- **Lista de bloqueios ativos com motivo**: o backlog não tem rota de leitura; a tela de remoção precisa saber quem está
  bloqueado. O motivo só para a Gestora, com registro na trilha (ação nova).
- **Linha do tempo sem paginação**: o volume por denúncia é pequeno; exceção justificada ao `paginate()`, como a lista
  administrativa de categorias.
- **CASE-08 fora**: marco Produção; com `reply_due_at` gravado, o vencimento pode ser calculado na leitura, sem job
  (proposta para a feature que o fizer).
- **Notificação ao atribuir (NOT-02)**: fora; a atribuição não depende dela.
- **Retenção do bloqueio**: os bloqueios encerrados ficam guardados com a denúncia (são histórico) e saem com ela.
