# Feature Specification: Retenção, expurgo e legal hold

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-28

**Status**: Draft

**Input**: User description: "Item 14 do backlog (`docs/tarefas/14-retention.md`): RET-02 job de expurgo por
crypto-shredding, RET-03 legal hold, RET-04 próximos expurgos, RET-05 limpeza de dados auxiliares. A RET-01
(`retention_until` no encerramento) já foi feita na feature 011 (D83). Pontos de atenção: expurgo idempotente e seguro
sob concorrência, destruição da DEK da denúncia, remoção dos objetos no storage e da identificação, trilha sem conteúdo,
legal hold impedindo o expurgo (quem aplica, quem retira, auditoria), backups por tempo indeterminado (D26), job numa
instância só no fuso `America/Sao_Paulo`, nada de conteúdo em log. O backoffice tem a tela futura BADM-08 (próximos
expurgos, com atalho para o legal hold) e a BCASE-08 (legal hold com justificativa e selo na caixa e no detalhe)."

## Escopo

A feature cumpre os prazos de retenção já gravados em cada denúncia encerrada: quando o prazo vence, o sistema destrói
o conteúdo da denúncia de forma irreversível (crypto-shredding) e mantém só os dados estatísticos. O DPO pode suspender o
expurgo de uma denúncia (legal hold) e vê a lista dos próximos expurgos. Um segundo job diário limpa dados auxiliares que
já não servem para nada.

**Tarefas do backlog cobertas**: RET-02, RET-03, RET-04 e RET-05.

**O que já existe e não é reespecificado**:

- **Data de expurgo** (RET-01, feature 011, D83): `retention_until` gravado ao entrar em `CONCLUDED` ou `INVALID`, mantido
  ao arquivar, nunca recalculado; prazos de 30 a 3.650 dias no catálogo de parâmetros (feature 008, D65).
- **Denúncia expurgada** (feature 007, D59; feature 010, D75): `shredded_at` preenchido → 410 `REPORT_SHREDDED` para quem
  está no escopo, 404 para quem está fora; o acompanhamento responde o mesmo 401 de credencial inválida; a credencial do
  denunciante já aberta deixa de valer na próxima requisição.
- **Remoção dos anexos no storage** (feature 013, D100): `AttachmentsService.deleteAllForReport`, idempotente, sem
  decifrar e sem apagar linhas.
- **Remoção da identificação** (feature 014, D107): `IdentityVaultService.deleteAllForReport`, na transação de quem chama,
  apaga pedidos de revelação e a identificação (com a DEK protegida dela).
- **Jobs agendados** (D30, D112): job scheduler do BullMQ, uma execução por disparo em qualquer número de instâncias,
  processador no processo da API, filas com `QUEUE_PREFIX`; a fila `maintenance` já está registrada para o expurgo.
- **Habilidade** (feature 007): `retention.manage` só para o DPO, com alcance em todas as denúncias e bloqueio por
  conflito negando sempre; `RetentionPolicy.manage` (rota) e `RetentionPolicy.manageReport` (registro) já existem.
- **Ações da trilha**: `REPORT_SHREDDED`, `RETENTION_RUN` e `LEGAL_HOLD_CHANGED` já estão no catálogo, sem formato de
  metadata (esta feature define).

**Fora do escopo**: expurgo dos backups (D26, risco registrado no RIPD), expurgo da trilha de auditoria (D49 a D51,
comando `audit-maintenance`), expurgo antecipado a pedido de alguém, mudança dos prazos de retenção, notificação por
e-mail de expurgo, e qualquer tela do front.

## Clarifications

### Session 2026-11-28

Pontos resolvidos sem perguntar ao usuário, a partir do backlog da API, do backlog do front (BCASE-08, BADM-08) e das
decisões registradas:

- Q: O legal hold pede justificativa? → A: Sim, obrigatória para ligar e para desligar (BCASE-08 do front: "com
  justificativa e confirmação"; RET-03 previa motivo cifrado). Fica cifrada com a chave da denúncia, como as outras
  justificativas.
- Q: Quem lê a justificativa do legal hold? → A: Só quem pode aplicar e retirar (DPO, `retention.manage`, respeitando o
  bloqueio por conflito), num histórico próprio, com registro de leitura na trilha. Analistas e Gestoras veem só o selo.
  É a opção mais restrita: o DPO já lê todo o conteúdo da denúncia (D20).
- Q: Legal hold vale para denúncia ainda aberta? → A: Sim. A obrigação legal pode surgir antes do encerramento; o efeito
  é só impedir o expurgo quando o prazo vencer.
- Q: A lista de próximos expurgos inclui as denúncias com legal hold? → A: Sim, marcadas, para o DPO ver e retirar o hold
  pela mesma tela (atalho da BADM-08). Inclui também as que já venceram e ainda não foram expurgadas.
- Q: E se o legal hold for pedido enquanto o expurgo daquela denúncia já começou? → A: Recusado com 409: uma vez
  iniciado, o expurgo vai até o fim (os arquivos podem já ter sido apagados).
- Q: O que acontece com protocolo, atribuições e histórico de status? → A: Ficam (não descrevem pessoas nem fatos e
  sustentam a estatística e a trilha); só a justificativa do histórico é apagada. Bloqueios por conflito, notas,
  mensagens, anexos, identificação, pedidos de revelação e o histórico do legal hold são apagados (RET-02).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - O conteúdo some quando o prazo de retenção vence (Priority: P1) 🎯 MVP

Todo dia, de madrugada (horário de Brasília), o sistema procura as denúncias encerradas cujo prazo de retenção venceu,
que ainda não foram expurgadas e que não estão em legal hold, e destrói o conteúdo de cada uma: arquivos anexos no
storage, mensagens, notas, identificação, pedidos de revelação, bloqueios por conflito, justificativas e o relato. A
chave de dados da denúncia é destruída, o que torna irrecuperável qualquer resto cifrado. Ficam categoria, tipo de
denunciante, datas, status, desfecho e prioridade, para os indicadores.

**Why this priority**: é a obrigação legal da feature (LGPD, art. 15 e 16): guardar além do prazo é tratamento sem
finalidade.

**Independent Test**: encerrar uma denúncia com mensagens, notas, anexos e identificação; avançar o relógio além do
prazo; rodar o expurgo; conferir que nenhum dado decifrável restou (banco e storage), que os metadados estatísticos
continuam, que a trilha tem `REPORT_SHREDDED` e `RETENTION_RUN` sem conteúdo e continua íntegra, e que o protocolo
antigo recebe 401 no acompanhamento.

**Acceptance Scenarios**:

1. **Given** uma denúncia com `retention_until` no passado, sem legal hold, **When** o expurgo roda, **Then** os objetos
   dela no storage são apagados, as linhas de conteúdo são apagadas, relato e chave de dados ficam nulos, o hash da
   chave do denunciante vira um marcador e `shredded_at` é preenchido, com um `REPORT_SHREDDED` na mesma transação.
2. **Given** uma denúncia com prazo ainda no futuro, **When** o expurgo roda, **Then** nada muda nela.
3. **Given** o expurgo interrompido depois de apagar os arquivos e antes da transação, **When** ele roda de novo,
   **Then** termina o serviço sem erro e sem registrar o expurgo duas vezes.
4. **Given** duas execuções ao mesmo tempo (agendada e manual, ou duas instâncias), **When** ambas rodam, **Then** cada
   denúncia é expurgada uma única vez e a segunda execução não faz nada ou termina sem erro.
5. **Given** uma denúncia expurgada, **When** alguém do escopo abre o detalhe, **Then** recebe 410; **When** os
   indicadores contam denúncias por categoria, status e desfecho, **Then** ela continua contada.
6. **Given** uma falha ao expurgar uma denúncia (storage fora do ar), **When** o expurgo roda, **Then** as outras são
   expurgadas, a que falhou fica intacta para a próxima execução e o `RETENTION_RUN` registra a quantidade de falhas.
7. **Given** a necessidade de rodar fora do horário, **When** o operador usa o comando de CLI, **Then** a mesma rotina
   roda e o comando mostra os totais.

---

### User Story 2 - O DPO suspende o expurgo de uma denúncia (Priority: P1)

O DPO liga o legal hold de uma denúncia quando há obrigação legal ou processo em andamento, com uma justificativa. A
denúncia com hold é ignorada pelo expurgo, mesmo com o prazo vencido. O DPO desliga o hold, também com justificativa,
quando a obrigação acaba; a denúncia volta a ser expurgada se o prazo já passou. Cada mudança fica na trilha e no
histórico do hold.

**Why this priority**: sem o hold, o expurgo automático pode destruir prova de um processo judicial (LGPD, art. 16).
Precisa existir antes de o expurgo ligar em produção.

**Independent Test**: ligar o hold numa denúncia com prazo vencido, rodar o expurgo e conferir que nada foi apagado;
desligar, rodar de novo e conferir o expurgo.

**Acceptance Scenarios**:

1. **Given** um DPO e uma denúncia no escopo dele, **When** liga o legal hold com justificativa, **Then** a denúncia fica
   com hold, a justificativa é guardada cifrada e a trilha registra `LEGAL_HOLD_CHANGED` com o novo estado.
2. **Given** uma denúncia com hold e prazo vencido, **When** o expurgo roda, **Then** nada dela é apagado.
3. **Given** uma Gestora, uma Analista, um Admin ou um Auditor, **When** tentam ligar ou desligar o hold, **Then**
   recebem 403.
4. **Given** um DPO bloqueado por conflito na denúncia, **When** tenta mudar o hold, **Then** recebe 404, como para
   qualquer denúncia fora do escopo.
5. **Given** uma denúncia expurgada, **When** o DPO tenta mudar o hold, **Then** recebe 410; **Given** uma denúncia com o
   expurgo em andamento, **Then** recebe 409 `REPORT_SHREDDING`.
6. **Given** o hold já ligado, **When** o DPO pede para ligar de novo, **Then** a resposta mostra o estado atual sem nova
   entrada no histórico nem na trilha.
7. **Given** um DPO, **When** abre o histórico do hold da denúncia, **Then** vê cada mudança (ligou ou desligou, quando,
   quem, justificativa) e a leitura fica na trilha; a caixa e o detalhe mostram a todos do escopo só se há hold.

---

### User Story 3 - O DPO vê os próximos expurgos (Priority: P2)

O DPO abre a lista das denúncias que serão expurgadas nos próximos N dias (30 por padrão), com protocolo, categoria,
status, desfecho, data prevista e se há legal hold, sem nada de conteúdo, para decidir se alguma precisa de hold.

**Why this priority**: dá ao DPO a chance de agir antes do expurgo irreversível; depende só da data já gravada.

**Independent Test**: com denúncias vencendo em 5, 20 e 40 dias, uma vencida e não expurgada, uma expurgada e uma com
bloqueio do DPO, pedir os próximos 30 dias e conferir a lista, a ordem e a paginação.

**Acceptance Scenarios**:

1. **Given** denúncias com prazo em 5, 20 e 40 dias, **When** o DPO pede `days=30`, **Then** vê as de 5 e 20 dias, por
   data prevista crescente.
2. **Given** uma denúncia vencida que ainda não foi expurgada (falha ou hold), **When** o DPO pede a lista, **Then** ela
   aparece no topo, com o hold marcado quando houver.
3. **Given** uma denúncia expurgada, ou uma em que o DPO está bloqueado por conflito, **When** ele pede a lista, **Then**
   ela não aparece.
4. **Given** qualquer outro perfil, **When** pede a lista, **Then** recebe 403.
5. **Given** `days` fora de 1 a 365 ou cursor adulterado, **When** pede a lista, **Then** recebe 400 sem eco do valor.

---

### User Story 4 - Dados auxiliares vencidos são limpos todo dia (Priority: P3)

Todo dia, um job apaga as sessões da equipe expiradas há mais de 30 dias e marca como `EXPIRED` os pedidos de revelação
aprovados cuja janela venceu. Códigos de recuperação usados já são apagados no uso (feature 006) e não precisam do job.

**Why this priority**: minimização (LGPD): dado auxiliar sem uso não deve ficar; o risco de esperar é baixo.

**Independent Test**: criar sessões expiradas há 31 e há 10 dias e um pedido aprovado com janela vencida; rodar a
limpeza; conferir que só a sessão de 31 dias some, que o pedido passa a `EXPIRED` e que a trilha registra os totais.

**Acceptance Scenarios**:

1. **Given** uma sessão expirada há 31 dias e outra há 10, **When** a limpeza roda, **Then** só a de 31 dias é apagada.
2. **Given** um pedido aprovado com a janela vencida, **When** a limpeza roda, **Then** ele passa a `EXPIRED`; pedidos
   pendentes, recusados ou com janela aberta não mudam.
3. **Given** a limpeza, **When** termina, **Then** a trilha tem um registro com as quantidades, sem dados.

---

### Edge Cases

- Denúncia sem anexos, sem mensagens, sem identificação: o expurgo funciona igual (nada a apagar não é erro).
- Objeto do anexo que já não existe no storage: não é erro (D100).
- Denúncia aberta com hold: o hold fica; a denúncia não tem prazo de expurgo até encerrar.
- Denúncia em `ARCHIVED`: segue o prazo gravado no encerramento (D83).
- Hold ligado no meio de uma execução, antes de o expurgo daquela denúncia começar: a denúncia é pulada.
- Credencial de acompanhamento aberta antes do expurgo: a próxima requisição recebe 401 (já existe).
- Redis fora do ar no bootstrap: a API sobe e o agendamento fica no log (padrão da D112); sem Redis, o comando de CLI
  falha com mensagem fixa.
- Muitas denúncias vencendo juntas: o expurgo percorre em lotes, sem carregar tudo na memória, e uma execução termina
  mesmo com falhas (não repete a mesma denúncia na mesma execução).
- Relógio: "vencido" é `retention_until <= agora`, com o instante da execução fixado no início.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: O sistema DEVE expurgar, numa execução diária agendada no fuso `America/Sao_Paulo` (horário configurável,
  com opção de desligar), toda denúncia com `retention_until <= agora`, `shredded_at` nulo e sem legal hold, além das
  que tiveram o expurgo iniciado e não terminado.
- **FR-002**: O expurgo de uma denúncia DEVE seguir a ordem: marcar o início (o que impede ligar o hold a partir daí),
  apagar os objetos do storage, e então, numa transação com a denúncia travada, apagar anexos, mensagens, notas,
  identificação, pedidos de revelação, bloqueios por conflito e o histórico do legal hold, zerar as justificativas do
  histórico de status e, na denúncia, zerar relato e chave de dados, trocar o hash da chave do denunciante por um
  marcador e preencher `shredded_at`, com `REPORT_SHREDDED` na mesma transação.
- **FR-003**: O expurgo DEVE manter categoria, tipo de denunciante, protocolo, datas, status, desfecho, prioridade,
  responsável, `has_identity`, atribuições e o histórico de status sem justificativa.
- **FR-004**: O expurgo DEVE ser idempotente: rodar de novo depois de falha em qualquer ponto termina o serviço sem erro e
  sem segundo `REPORT_SHREDDED`.
- **FR-005**: Execuções simultâneas DEVEM ser seguras: no máximo uma execução por vez em todo o sistema, e cada denúncia
  expurgada uma única vez mesmo que duas cheguem a ela.
- **FR-006**: Falha numa denúncia NÃO DEVE interromper a execução: as demais seguem, a que falhou fica para a próxima, e
  cada execução registra `RETENTION_RUN` com a quantidade expurgada e a de falhas.
- **FR-007**: Um comando de CLI DEVE disparar a mesma rotina manualmente e mostrar os totais (código de saída 0 ou 1,
  mensagem fixa).
- **FR-008**: Só o DPO (`retention.manage`, escopo com bloqueio por conflito) DEVE poder ligar e desligar o legal hold de
  uma denúncia, com justificativa obrigatória (até 2.000 caracteres, não em branco) guardada cifrada com a chave da
  denúncia; cada mudança grava uma entrada no histórico e `LEGAL_HOLD_CHANGED` (novo estado) na mesma transação.
- **FR-009**: O pedido de hold no estado em que a denúncia já está DEVE responder o estado atual sem gravar nada; hold em
  denúncia expurgada responde 410 `REPORT_SHREDDED`; em denúncia com expurgo iniciado, 409 `REPORT_SHREDDING`.
- **FR-010**: O DPO DEVE poder ler o histórico do hold de uma denúncia (estado, mudanças com data, autor e justificativa),
  com registro de leitura na trilha; a caixa e o detalhe da denúncia DEVEM mostrar a todos do escopo só se há hold.
- **FR-011**: O DPO DEVE poder listar as denúncias não expurgadas com `retention_until` até agora + N dias (N de 1 a 365,
  padrão 30), incluídas as já vencidas, com id, protocolo, categoria, status, desfecho, data prevista e se há hold, em
  ordem de data prevista e id, paginada por cursor, no escopo dele, sem conteúdo e sem registro na trilha (RET-04).
- **FR-012**: Um job diário (mesmo fuso, horário configurável, com opção de desligar) DEVE apagar sessões da equipe
  expiradas ou sem atividade há mais de 30 dias e marcar como `EXPIRED` os pedidos de revelação aprovados com a janela
  vencida, registrando um único evento na trilha com as quantidades.
- **FR-013**: Nenhum log, mensagem de erro, payload de fila ou metadata de trilha DEVE conter conteúdo da denúncia,
  justificativa ou chave; os logs do expurgo levam só ids, contagens e nomes de erro.
- **FR-014**: O banco DEVE garantir que o expurgo só começa sem hold e com data de expurgo, e que o hash da chave só é o
  marcador em denúncia expurgada; o serviço garante (e o teste prova) que a expurgada fica sem relato e sem chave.

### Privacy & Security _(mandatory)_

- **Anonimato (princípio I)**: o expurgo destrói a identificação lacrada e o hash da chave; o protocolo antigo deixa de
  abrir o acompanhamento, com a mesma resposta de credencial inválida (D75).
- **Minimização (princípio II)**: depois do expurgo restam só dados estatísticos; a limpeza diária remove sessões
  vencidas. Logs, trilha e fila só com ids, contagens, códigos e datas.
- **Criptografia (princípio III)**: destruir a chave de dados protegida da denúncia e a da identificação torna qualquer
  resto cifrado irrecuperável (crypto-shredding). A justificativa do hold é cifrada com a chave da denúncia, com o id do
  registro na AAD, antes da transação.
- **Risco registrado (D26)**: backups são mantidos por tempo indeterminado e o expurgo não os alcança: um backup antigo
  com a chave de dados protegida e o relato continua decifrável enquanto a KEK do Vault existir. Precisa constar no RIPD.
- **Acesso mínimo (princípio IV)**: hold e lista só para o DPO, com escopo no `WHERE` e bloqueio por conflito; o
  histórico com justificativa só para o DPO.
- **Auditoria (princípio V)**: `REPORT_SHREDDED` na transação do expurgo; `RETENTION_RUN` por execução; `LEGAL_HOLD_CHANGED`
  na transação da mudança; leitura do histórico do hold registrada; limpeza auxiliar registrada. A trilha não é
  alterada pelo expurgo e a cadeia continua íntegra.

### Key Entities

- **Denúncia** (existente): ganha "em legal hold" (sim/não) e "expurgo iniciado em".
- **Mudança de legal hold**: denúncia, novo estado (ligado/desligado), quem, quando, justificativa cifrada.
- **Execução de retenção**: quantidade expurgada e de falhas (só na trilha).

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Depois do expurgo, 0 registros decifráveis da denúncia no banco e 0 objetos dela no storage.
- **SC-002**: 100% das denúncias com hold ficam intactas depois do expurgo.
- **SC-003**: Rodar o expurgo duas vezes, ou duas execuções simultâneas, gera exatamente um `REPORT_SHREDDED` por
  denúncia vencida.
- **SC-004**: A verificação da cadeia da trilha passa depois do expurgo, e os totais por categoria, status e desfecho
  são os mesmos antes e depois.
- **SC-005**: O teste de não vazamento (inclusive marcadores curtos como `XQZ`) não encontra conteúdo nem justificativa
  em logs, erros, payloads de fila e metadata da trilha.

## Assumptions

- Horário padrão do expurgo às 03:00 e da limpeza às 03:30 de Brasília, por variáveis de ambiente (`off` desliga).
- O comando de CLI dispara a rotina pela própria fila (precisa da API no ar para executar) e espera o resultado; detalhe
  no plano.
- A lista de próximos expurgos não gera registro na trilha (RET-04: só metadados), como pede o backlog.
- Sessões revogadas já são apagadas no logout e na revogação (feature 006): sobram para a limpeza só as expiradas.
- Os indicadores (feature futura de reporting) leem só os metadados que o expurgo mantém.
