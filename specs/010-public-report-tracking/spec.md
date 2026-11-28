# Feature Specification: Acompanhamento público da denúncia por protocolo e chave

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-28

**Status**: Approved (decisões do usuário em 2026-11-28)

**Input**: User description: "Próximo item do backlog: `docs/tarefas/08-public-tracking.md` (PUB-01 a PUB-04). Os
critérios de aceite, inclusive as propostas do front já aprovadas (PUB-01: `expiresAt` e normalização da chave digitada;
PUB-03: códigos públicos de status e `canReply`; MSG-02: data sem hora e código do autor), e as decisões do
`docs/adr/README.md` valem como requisitos — em especial D05, D06, D22, D23, D25, D38, D39, D46, D59, D67, D68 e D69. O
que a feature 009 entregou (`AccessKeyHasher`, `canonicalAccessKey`, `ReportCredentials`, `toReporterDate`,
`REPORTS_CLOCK`, tabelas `reports` e `report_status_history`) só é referenciado. O contrato deve ser compatível com a tela
de acompanhamento que o front já construiu contra o simulador
(`canal-denuncias-web/projects/portal/src/app/features/tracking/tracking.types.ts`, `tools/mock-api/server.mjs`,
`specs/003-report-tracking/contracts/mock-api-tracking.md`); divergências entram no relatório. Anonimato da área pública:
nada de IP, user-agent ou cookie; protocolo e chave nunca na URL; respostas iguais e no mesmo tempo para protocolo
inexistente e chave errada; limite de tentativas sem identificar a pessoa."

## Escopo

A feature dá ao denunciante, sem conta, o acesso à própria denúncia: ele informa protocolo e chave, recebe uma credencial
curta e presa àquela denúncia e com ela consulta o andamento (status em código, desfecho, prazo de resposta, categoria,
data de recebimento e linha do tempo só com datas). Inclui o limite de tentativas que não identifica a pessoa e o
encerramento do acesso no servidor.

**Tarefas do backlog cobertas**: PUB-01, PUB-02, PUB-03 e PUB-04.

**O que já existe e não é reespecificado**:

- **Protocolo e chave (feature 009, D67, D68)**: protocolo `DV-XXXXX-XXXXX` em base32 Crockford, chave de 28 caracteres
  em 7 grupos de 4; no banco, só o hash argon2id da forma canônica da chave (maiúsculas, sem hífens nem espaços), com a
  verificação que devolve falso sem lançar.
- **Denúncia e histórico (features 001 e 009)**: `reports` (status, desfecho, categoria, recebimento, expurgo) e
  `report_status_history` (de/para, desfecho, ator, data exata). Toda denúncia nasce `RECEIVED` com uma linha de
  histórico.
- **Datas para o denunciante (D69)**: só a data, no fuso fixo `America/Sao_Paulo`.
- **Auditoria (features 003 e 009, D25, D45, D46)**: ações `REPORTER_ACCESS_GRANTED`, `REPORTER_ACCESS_DENIED` e
  `REPORTER_REPORT_VIEWED` já no catálogo, sem metadata; ator pelo contexto (rota pública → denunciante, IP e
  user-agent nulos); horário exato.
- **Convenções da área pública**: sem cookie lido ou emitido, sem parâmetro de caminho (exceto o id de anexo), sem
  registro de IP, user-agent, cabeçalhos ou corpo; respostas `no-store`; erro de validação sem eco; erros de regra com
  código estável (D56). O proxy do portal remove `X-Forwarded-For`, `X-Real-IP`, `Forwarded` e `Cookie` (D38) e o portal
  guarda a credencial só em memória, enviando-a apenas em `/public/v1/me/*` (D39).
- **Chaves de HMAC por finalidade (feature 006)**: `src/infra/auth/hmac-keys.ts` deriva uma chave por finalidade; esta
  feature acrescenta duas finalidades (credencial do denunciante e contador por protocolo).

**Fora do escopo**: mensagens do denunciante (MSG-01, MSG-02: enviar e ler; a tela do front também as chama), anexos em
complementos (ATT), mudança de status pela equipe e preenchimento do prazo de resposta (CASE-01 a CASE-08), expurgo
(RET), identificação opcional (IDV), proteção contra spam no envio (D15) e qualquer tela do front.

## Clarifications

### Session 2026-11-28

- Q1: status público de `ARCHIVED` sem desfecho? → A: `CLOSED` (com desfecho, `CONCLUDED`); o backlog é ajustado
  (FR-012).
- Q2: onde fica o prazo de resposta? → A: gravado em `reports.reply_due_at`, com regra de equivalência no banco; a
  CASE-01 passa a preencher (FR-025). Junto, o banco passa a exigir desfecho em `CONCLUDED` (achado D1 do analyze).
- Q3: números do limite? → A: 10 tentativas por protocolo a cada 15 minutos e 60 no total por minuto, sem bloqueio
  progressivo; é a nova decisão sobre abuso que o princípio IX exige, restrita à rota de entrada (FR-020).
- Q4: PUB-04 nesta feature? → A: sim (US5).
- Q5: id da denúncia dentro da credencial? → A: não. A credencial passa a ser um **valor aleatório opaco** (256 bits ou
  mais, base64url), guardado no servidor só como HMAC, com a denúncia associada, por 15 minutos e sem renovação: o id
  (UUID v7) embute o horário exato do envio, e uma credencial vazada poderia ser cruzada com logs de rede (FR-006).
- Analyze (2026-11-28): campos vazios ou só com espaços → 400 (I1); cabeçalhos iguais exceto `Date` e o identificador da
  requisição (A1); o trabalho igual vale para pedidos que passam no limite e na validação (F1); medição de desempenho
  fora do CI na validação final (S1).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Abrir o acesso com protocolo e chave (Priority: P1)

O denunciante digita o protocolo e a chave que recebeu no envio, do jeito que anotou (com ou sem hífens, com espaços,
em minúsculas), e recebe uma credencial que vale 15 minutos e o instante em que ela expira. Se errar qualquer um dos
dois, ou se a denúncia não existir mais, recebe sempre a mesma recusa, no mesmo tempo, sem pista de qual dos dois errou.

**Why this priority**: é a única porta do denunciante para a própria denúncia (D05, D06: sem conta e sem e-mail). Sem
ela, nenhuma informação de andamento, mensagem ou complemento chega a quem denunciou.

**Independent Test**: enviar uma denúncia pela rota de envio, abrir o acesso com o protocolo e a chave em formas
digitadas diferentes e conferir a credencial e o `expiresAt`; repetir com protocolo inexistente, chave errada, protocolo
malformado e denúncia expurgada e conferir respostas idênticas, tempos equivalentes e a trilha.

**Acceptance Scenarios**:

1. **Given** uma denúncia enviada, **When** o denunciante envia no corpo o protocolo e a chave exatamente como
   recebidos, **Then** a resposta é 200, sem cache e sem cookie, com exatamente `token` e `expiresAt` (data e hora ISO
   8601 em UTC, 15 minutos depois da emissão), e a trilha ganha um `REPORTER_ACCESS_GRANTED` com o id da denúncia, ator
   denunciante, IP e user-agent nulos.
2. **Given** a mesma denúncia, **When** a chave é enviada em minúsculas, sem hífens, com espaços entre os grupos ou com
   hífens em outras posições, e o protocolo em minúsculas, sem hífens ou com espaços, **Then** o acesso é concedido como
   no cenário 1.
3. **Given** um protocolo que não existe, uma chave errada para um protocolo existente, um protocolo fora do formato ou
   uma denúncia expurgada com a chave certa, **When** o acesso é pedido, **Then** a resposta é sempre o mesmo 401, com o
   mesmo corpo e os mesmos cabeçalhos (exceto `Date` e o identificador da requisição), e a trilha ganha um
   `REPORTER_ACCESS_DENIED` sem id de recurso e sem nada do que foi digitado.
4. **Given** os quatro casos de recusa do cenário 3, **When** o tempo de resposta é medido em muitas tentativas,
   **Then** a diferença entre protocolo inexistente e chave errada fica dentro da mesma margem já usada para o login da
   equipe, e o servidor faz o mesmo trabalho nos dois casos (uma consulta, uma verificação de hash, um registro na
   trilha).
5. **Given** um corpo que não é objeto, com campo a mais, sem um dos dois campos, com tipo errado ou com texto acima
   do tamanho máximo, **When** ele é enviado, **Then** 400 com caminho e código de cada problema, sem repetir nenhum
   valor, e nada é gravado na trilha.
6. **Given** qualquer tentativa, aceita ou recusada, **When** se examinam logs, trilha e banco, **Then** nem o
   protocolo nem a chave digitados, nem a credencial emitida, aparecem em lugar nenhum, e nenhum IP, user-agent,
   cabeçalho ou cookie foi registrado, mesmo com `X-Forwarded-For`, `User-Agent` e `Cookie` na requisição.

---

### User Story 2 - Credencial presa à própria denúncia (Priority: P1)

Com a credencial, o denunciante usa só as rotas do próprio acompanhamento e só enxerga a própria denúncia. A credencial
não serve para outra denúncia, não serve na área da equipe, e a sessão da equipe não serve no acompanhamento.

**Why this priority**: a credencial é o que separa uma denúncia da outra; sem a guarda, quem tem um acesso poderia ler
outra denúncia ou entrar na área administrativa.

**Independent Test**: abrir o acesso a duas denúncias e cruzar as credenciais; usar credencial expirada, encerrada,
alterada em um caractere, inventada ou malformada; usar a sessão da equipe nas rotas do denunciante e a
credencial do denunciante nas rotas da equipe.

**Acceptance Scenarios**:

1. **Given** a credencial da denúncia A, **When** o andamento é consultado, **Then** a resposta é sempre da denúncia A,
   nunca da B, e não há como pedir outra denúncia (nenhum parâmetro de caminho ou de consulta).
2. **Given** uma rota do acompanhamento, **When** ela é chamada sem o cabeçalho `Authorization: Bearer`, com esquema
   diferente, com credencial expirada, encerrada, alterada em um caractere, inventada (no formato certo) ou fora do
   formato, **Then** 401 genérico, igual em todos os casos.
3. **Given** uma credencial válida de uma denúncia que foi expurgada depois da emissão, **When** uma rota do
   acompanhamento é chamada, **Then** 401 genérico.
4. **Given** uma pessoa da equipe com sessão válida, **When** ela chama uma rota do acompanhamento só com o cookie de
   sessão, **Then** 401; **Given** a credencial do denunciante, **When** ela é enviada a qualquer rota administrativa,
   **Then** 401, como sem identidade.
5. **Given** qualquer chamada às rotas do acompanhamento, **When** se examinam os logs, **Then** a credencial não
   aparece.

---

### User Story 3 - Consultar o andamento (Priority: P1)

O denunciante vê em que pé está a denúncia: um status público simples, o desfecho quando concluída, o prazo para
responder quando a equipe aguarda uma resposta, a categoria, a data de recebimento, a linha do tempo só com datas e se
ainda pode escrever à equipe. Não vê o relato que enviou, nomes de quem trata, justificativas internas nem horários.

**Why this priority**: é o objetivo do acompanhamento e a razão de o front já ter a tela pronta; sem o andamento, o
denunciante não sabe se a denúncia foi recebida, tratada ou concluída.

**Independent Test**: preparar denúncias em cada status interno, com e sem desfecho e com histórico variado, abrir o
acesso e conferir o status público, o desfecho, o prazo, a linha do tempo, o `canReply`, a ausência de qualquer
status interno, horário ou nome na resposta e um `REPORTER_REPORT_VIEWED` por consulta.

**Acceptance Scenarios**:

1. **Given** uma denúncia em cada status interno, **When** o andamento é consultado, **Then** o status público é:
   `RECEIVED` → `RECEIVED`; `IN_TRIAGE` e `UNDER_INVESTIGATION` → `IN_REVIEW`; `AWAITING_REPORTER` →
   `AWAITING_REPORTER`; `INVALID` → `CLOSED`; `CONCLUDED` → `CONCLUDED`; `ARCHIVED` → `CONCLUDED` quando a denúncia tem
   desfecho e `CLOSED` quando não tem (arquivada a partir de `INVALID`).
2. **Given** status público `CONCLUDED`, **When** o andamento é consultado, **Then** `outcome` traz o código do desfecho
   (`SUBSTANTIATED`, `PARTIALLY_SUBSTANTIATED` ou `UNSUBSTANTIATED`); em qualquer outro status público, `outcome` é nulo.
3. **Given** status público `AWAITING_REPORTER`, **When** o andamento é consultado, **Then** `replyDeadline` traz só a
   data (`AAAA-MM-DD`, fuso `America/Sao_Paulo`) do prazo de resposta gravado; em qualquer outro status, nulo.
4. **Given** qualquer status, **When** o andamento é consultado, **Then** `canReply` é verdadeiro para `RECEIVED`,
   `IN_REVIEW` e `AWAITING_REPORTER` e falso para `CLOSED` e `CONCLUDED`, coerente com a regra de recusa de mensagem em
   denúncia encerrada (MSG-01).
5. **Given** um histórico com várias mudanças de status, **When** o andamento é consultado, **Then** `timeline` traz, em
   ordem cronológica, uma entrada `{ on, status }` por mudança de status público (só a data e o código público), sem
   repetir em sequência o mesmo status público (por exemplo, triagem seguida de investigação aparece uma vez como
   `IN_REVIEW`), sem justificativa, ator, nome ou horário.
6. **Given** qualquer denúncia, **When** o andamento é consultado, **Then** a resposta traz exatamente `status`,
   `outcome`, `replyDeadline`, `category` (`code` e `name`), `receivedOn` (data do recebimento), `timeline` e
   `canReply`; nenhum status interno (`IN_TRIAGE`, `UNDER_INVESTIGATION`, `INVALID`, `ARCHIVED`), nenhum horário (nem
   `T`, nem fuso), nenhum campo do relato, protocolo, id ou nome de pessoa; sem cache.
7. **Given** duas consultas seguidas, **When** a trilha é examinada, **Then** há dois `REPORTER_REPORT_VIEWED`, cada um
   com o id da denúncia, ator denunciante e IP e user-agent nulos; se o registro falhar, o andamento não é entregue.

---

### User Story 4 - Limite de tentativas que não identifica a pessoa (Priority: P1)

Quem tenta adivinhar a chave de um protocolo, ou disparar muitas tentativas para sobrecarregar a verificação, é freado
depois de poucas tentativas, sem que o sistema precise saber quem é a pessoa: nenhum endereço de rede, navegador ou
cookie entra na conta.

**Why this priority**: a verificação do hash é deliberadamente cara; sem limite, a rota vira alvo de força bruta e de
negação de serviço. E o limite não pode reintroduzir o rastro técnico que o princípio I proíbe.

**Independent Test**: com números baixos de teste, repetir tentativas para o mesmo protocolo até o limite e conferir o
429 com `Retry-After`; conferir que outro protocolo continua aceito, que o limite global também freia, que um protocolo
inexistente é contado do mesmo jeito que um existente e que nada nos contadores, nos logs ou na trilha guarda IP, protocolo
ou chave em claro.

**Acceptance Scenarios**:

1. **Given** um limite por protocolo de N tentativas numa janela, **When** a tentativa N+1 para o mesmo protocolo chega
   dentro da janela, **Then** 429 com código `TOO_MANY_ATTEMPTS`, mensagem fixa e `Retry-After` em segundos, mesmo que a
   chave esteja certa; a verificação do hash não é feita e nada é gravado na trilha.
2. **Given** um protocolo bloqueado, **When** chega uma tentativa para outro protocolo, **Then** ela é processada
   normalmente (até o limite global).
3. **Given** um limite global de M tentativas numa janela, somando todos os protocolos, **When** ele é ultrapassado,
   **Then** 429 como no cenário 1 para qualquer protocolo até a janela acabar.
4. **Given** um protocolo inexistente e um existente, **When** ambos são tentados até o limite, **Then** o bloqueio
   acontece na mesma tentativa e com a mesma resposta (o limite não revela se o protocolo existe).
5. **Given** tentativas vindas com endereços de rede diferentes ou com `X-Forwarded-For` variados, **When** o limite é
   aplicado, **Then** o resultado é o mesmo: a contagem não usa endereço, navegador, cookie nem cabeçalho; as chaves de
   contagem não contêm o protocolo em claro.
6. **Given** o fim da janela, **When** chega uma nova tentativa com protocolo e chave certos, **Then** o acesso é
   concedido.

---

### User Story 5 - Encerrar o acesso (Priority: P3)

Ao clicar em "Sair", o denunciante quer ter certeza de que a credencial deixou de valer no servidor, e não só no
navegador, para o caso de alguém ter copiado a credencial num computador compartilhado.

**Why this priority**: marco Produção no backlog; a credencial já expira em 15 minutos e o portal a descarta ao sair, então
o encerramento no servidor é uma camada a mais, não o fluxo principal.

**Independent Test**: abrir o acesso, encerrar, usar a mesma credencial e receber 401; conferir que outra credencial da
mesma denúncia continua valendo e que nada da credencial encerrada fica guardado no servidor.

**Acceptance Scenarios**:

1. **Given** uma credencial válida, **When** o denunciante encerra o acesso, **Then** 204 sem corpo e, a partir daí,
   qualquer rota do acompanhamento com essa credencial responde 401.
2. **Given** duas credenciais emitidas para a mesma denúncia, **When** uma é encerrada, **Then** a outra continua valendo
   até expirar.
3. **Given** uma credencial encerrada, **When** o armazenamento é examinado, **Then** nada dela continua guardado
   (o encerramento apaga; a expiração também apaga sozinha).
4. **Given** um pedido de encerramento sem credencial ou com credencial inválida, **When** ele chega, **Then** 401.
5. **Given** que o armazenamento das credenciais está indisponível, **When** uma rota do acompanhamento é chamada,
   **Then** erro genérico de indisponibilidade (nunca acesso concedido sem conferir a credencial).

### Edge Cases

- Chave com caracteres fora do alfabeto (por exemplo, `O` no lugar de `0`): não é corrigida, a verificação falha e a
  resposta é o 401 genérico (o front também não troca caracteres ambíguos).
- Protocolo digitado sem o prefixo `DV` ou com tamanho errado: 401 genérico, pelo mesmo caminho do protocolo inexistente
  (nunca 400, que diferenciaria o formato).
- Protocolo ou chave vazios ou só com espaços: 400 de validação (o front impede antes de enviar).
- Dois pedidos de acesso simultâneos com a chave certa (clique duplo): duas credenciais independentes, ambas válidas.
- Credencial emitida e denúncia mudando de status logo depois: a próxima consulta mostra o status novo (nada é guardado
  na credencial além da denúncia e da validade).
- Credencial que expira entre a guarda e a resposta: a consulta em andamento termina normalmente; a seguinte recebe 401.
- Denúncia em `AWAITING_REPORTER` com prazo de resposta já vencido: `replyDeadline` continua sendo a data gravada
  (passada) e `canReply` continua verdadeiro; quem encerra por falta de resposta é a equipe (CASE-08).
- Histórico com `ARCHIVED` depois de `CONCLUDED` ou de `INVALID`: a linha do tempo não ganha entrada nova (o status
  público não muda).
- Categoria desativada depois do envio: o andamento continua mostrando o código e o nome dela.
- Relógio do servidor perto da meia-noite de São Paulo: `receivedOn`, `on` e `replyDeadline` seguem o fuso fixo (D69).
- Muitas tentativas recusadas: cada uma grava um `REPORTER_ACCESS_DENIED`; o limite de tentativas impede que isso vire
  inundação da trilha.

## Requirements _(mandatory)_

### Functional Requirements

**Abrir o acesso (PUB-01)**

- **FR-001**: DEVE existir `POST /api/public/v1/tracking/sessions`, sem parâmetro de caminho nem de query, com corpo
  exatamente `{ protocol, accessKey }` (textos limitados em tamanho, não vazios e não só de espaços; campo a mais,
  ausente ou de outro tipo → 400 sem eco). Protocolo e chave NUNCA vão na URL.
- **FR-002**: A chave recebida DEVE ser normalizada para a forma canônica (maiúsculas, sem hífens nem espaços) antes de
  verificar o hash argon2id; o protocolo DEVE ser normalizado do mesmo modo que o portal faz (maiúsculas, sem espaços, e
  com os hífens no formato `DV-XXXXX-XXXXX` quando tiver `DV` e 10 caracteres).
- **FR-003**: Todo pedido de acesso que passe no limite de tentativas e na validação DEVE fazer o mesmo trabalho,
  qualquer que seja o desfecho: uma consulta pela denúncia do protocolo, uma verificação argon2id (contra o hash real ou
  contra um hash fictício com os mesmos parâmetros, quando o protocolo não existe ou está fora do formato) e um registro
  na trilha.
- **FR-004**: Protocolo inexistente, protocolo fora do formato, chave errada e denúncia expurgada DEVEM responder o mesmo
  401, com corpo e cabeçalhos iguais (exceto `Date` e o identificador da requisição), e gravar `REPORTER_ACCESS_DENIED`
  sem id de recurso e sem metadata (o protocolo tentado nunca é gravado).
- **FR-005**: O sucesso DEVE responder 200, sem cache, com exatamente `token` e `expiresAt`, e gravar
  `REPORTER_ACCESS_GRANTED` com o id da denúncia, na mesma unidade de trabalho que decide o acesso; a credencial só é
  entregue depois de gravada a trilha.
- **FR-006**: A credencial DEVE ser um valor aleatório opaco de pelo menos 256 bits, em base64url, sem nenhuma informação
  da denúncia dentro dela. O servidor guarda só um HMAC da credencial (chave por finalidade), associado ao id da
  denúncia, por 15 minutos, sem renovação; a credencial em claro nunca é gravada nem registrada.
- **FR-007**: `expiresAt` DEVE ser a data e hora ISO 8601 em UTC do fim da validade (emissão + 15 minutos), para o front
  avisar antes de expirar.

**Guarda do denunciante (PUB-02)**

- **FR-008**: As rotas `/api/public/v1/me/*` e o encerramento do acesso DEVEM exigir a credencial no cabeçalho
  `Authorization: Bearer`; ausente, de outro esquema, fora do formato, desconhecida, expirada, encerrada ou de denúncia
  inexistente ou expurgada → 401 genérico, igual em todos os casos.
- **FR-009**: A guarda DEVE conferir, a cada requisição, que a credencial ainda está guardada no servidor e que a
  denúncia associada existe e não foi expurgada; o id da denúncia vem só do servidor, nunca da requisição.
- **FR-010**: O cookie de sessão da equipe NÃO DEVE abrir rota do denunciante, e a credencial do denunciante NÃO DEVE
  abrir rota administrativa (que continua autenticando só pela sessão por cookie, D53).

**Consultar o andamento (PUB-03)**

- **FR-011**: DEVE existir `GET /api/public/v1/me/report`, que devolve exatamente `status`, `outcome`, `replyDeadline`,
  `category` (`code`, `name`), `receivedOn`, `timeline` (lista de `{ on, status }`) e `canReply`, sem cache.
- **FR-012**: O status público DEVE seguir o mapeamento do cenário 1 da US3 (com `ARCHIVED` → `CONCLUDED` se houver
  desfecho, `CLOSED` se não houver; Q1); o status interno NUNCA aparece na resposta.
- **FR-013**: `outcome` DEVE vir só quando o status público for `CONCLUDED`, com os códigos do enum de desfecho; nos
  demais, nulo. Os rótulos em português ficam no front.
- **FR-014**: `replyDeadline` DEVE ser a data (sem hora, D69) do prazo de resposta do denunciante gravado na denúncia,
  só quando o status público for `AWAITING_REPORTER`; nos demais, nulo.
- **FR-015**: `canReply` DEVE ser verdadeiro se, e somente se, o status público for `RECEIVED`, `IN_REVIEW` ou
  `AWAITING_REPORTER` (a mesma regra que a MSG-01 usará para recusar mensagem em denúncia encerrada).
- **FR-016**: `timeline` DEVE ser derivada do histórico de status, em ordem cronológica, com o status público de cada
  mudança e só a data (D69), sem entradas consecutivas com o mesmo status público, sem justificativa, ator, nome ou
  horário.
- **FR-017**: `receivedOn` e as datas da linha do tempo e do prazo DEVEM sair só por `AAAA-MM-DD` no fuso
  `America/Sao_Paulo`; a resposta NUNCA contém horário.
- **FR-018**: A resposta NÃO DEVE conter o relato (minimização), protocolo, id da denúncia, prioridade, responsável ou
  qualquer nome; a leitura não decifra nada.
- **FR-019**: Toda consulta com sucesso DEVE gravar `REPORTER_REPORT_VIEWED` com o id da denúncia antes da resposta; se
  o registro falhar, o andamento não é entregue.

**Limite de tentativas (segurança da PUB-01)**

- **FR-020**: A abertura do acesso DEVE ter limite de tentativas por protocolo (normalizado) e global, em janelas fixas,
  sem bloqueio progressivo, com números configuráveis por ambiente (padrões: 10 por protocolo a cada 15 minutos e 60 no
  total por minuto; Q3), compartilhado entre instâncias.
- **FR-021**: A contagem NÃO DEVE usar IP, user-agent, cookie, cabeçalho ou qualquer dado que identifique a pessoa; a
  chave de contagem por protocolo DEVE ser derivada do protocolo por função de mão única com chave secreta (nunca o
  protocolo em claro).
- **FR-022**: Ao estourar qualquer limite, a resposta DEVE ser 429 com código `TOO_MANY_ATTEMPTS`, mensagem fixa e
  `Retry-After`, igual para protocolo existente ou não, sem verificar o hash e sem gravar na trilha.

**Encerrar o acesso (PUB-04)**

- **FR-023**: DEVE existir `DELETE /api/public/v1/tracking/sessions/current`, protegida pela guarda do denunciante, que
  responde 204 e apaga do servidor a credencial usada; depois disso, a mesma credencial recebe 401.
- **FR-024**: Armazenamento das credenciais indisponível → erro genérico de indisponibilidade (503) na abertura, na
  guarda e no encerramento, nunca acesso sem conferência.

**Regras do banco (dependências da PUB-03)**

- **FR-025**: A denúncia DEVE guardar o prazo de resposta do denunciante como instante exato, preenchido se, e somente
  se, estiver em `AWAITING_REPORTER` (regra também no banco; Q2); a PUB-03 só lê. Quem preenche e limpa é a transição de
  status (CASE-01), com o cálculo de prazos da feature 008; até lá, só dados preparados nos testes usam o campo. O banco
  também DEVE exigir desfecho em toda denúncia `CONCLUDED`, para o mapeamento de `ARCHIVED` ser confiável.

**Testes (princípio VII)**

- **FR-026**: Testes escritos antes e falhando primeiro para: normalização de protocolo e chave; 401 idêntico nos quatro
  casos de recusa; mesmo trabalho e tempo equivalente entre protocolo inexistente e chave errada; credencial (formato,
  validade, encerramento, credencial inventada ou alterada, denúncia expurgada, cruzamento entre denúncias, sessão da
  equipe e área administrativa); cada status interno → status público, desfecho, prazo e `canReply`; linha do tempo;
  ausência de status interno, horário e nome; trilha com IP e user-agent nulos mesmo com `X-Forwarded-For`; limite de
  tentativas sem IP; encerramento; nada de protocolo, chave ou credencial em logs, trilha, erros ou chaves do
  armazenamento (inclusive com textos curtos).

### Privacy & Security _(mandatory)_

- **Personal or sensitive data handled**: protocolo e chave digitados (a chave só em memória, durante a verificação), a
  credencial emitida (só em memória no portal e no cabeçalho das rotas do denunciante; no servidor, só o HMAC dela),
  status, desfecho, categoria e datas da denúncia (metadados já em claro). Nenhum conteúdo do relato é lido ou decifrado.
- **Anonymity impact**: três rotas públicas (`POST /tracking/sessions`, `DELETE /tracking/sessions/current`,
  `GET /me/report`) e a guarda de `/me/*`, sem parâmetro de caminho nem query, sem cookie lido ou emitido; protocolo e
  chave só no corpo, a credencial só no cabeçalho `Authorization`. Nenhum IP, user-agent, cabeçalho, cookie ou
  fingerprint em log, banco, trilha ou contador de tentativas: o limite conta por protocolo derivado com chave secreta e
  no total, nunca por pessoa. Respostas idênticas e de mesmo custo para protocolo inexistente, chave errada e denúncia
  expurgada (nenhum oráculo de existência). A credencial é opaca: não carrega o id da denúncia nem horário, então uma
  credencial vazada não pode ser cruzada com logs de rede pelo instante do envio. A trilha guarda o horário exato dos
  acessos concedidos (D25), com ator denunciante e sem IP.
- **Encryption**: nada é cifrado ou decifrado nesta feature. A chave do denunciante é conferida por argon2id (hash
  irreversível, D67); a credencial é guardada no servidor só como HMAC-SHA-256 com chave por finalidade.
- **Access**: sem conta (D05, D16). Abrir o acesso exige protocolo e chave; as rotas do denunciante exigem a credencial
  daquela denúncia e só alcançam ela. A credencial não abre a área administrativa, e a sessão da equipe não abre a área
  do denunciante.
- **Audit events**: `REPORTER_ACCESS_GRANTED` (id da denúncia), `REPORTER_ACCESS_DENIED` (sem recurso, sem metadata),
  `REPORTER_REPORT_VIEWED` (id da denúncia), todos com ator denunciante, IP e user-agent nulos, sem metadata. O 429 e o
  encerramento do acesso não geram registro. Com o limite global de 60 por minuto, um ataque contínuo grava no máximo
  cerca de 86 mil `REPORTER_ACCESS_DENIED` por dia (risco aceito: a trilha é permanente por 5 anos, D49).
- **Retention**: a credencial (como HMAC) e o id da denúncia associado vivem no máximo 15 minutos no servidor, ou até o
  encerramento; contadores de tentativa vivem até o fim da janela. Denúncia expurgada recusa o acesso (401 genérico). O
  prazo de resposta gravado segue a retenção dos metadados da denúncia.

### Key Entities

- **Credencial do denunciante**: valor aleatório opaco de curta duração. No servidor, só o HMAC dela, associado à
  denúncia, com validade de 15 minutos.
- **Contador de tentativas**: contagem por protocolo derivado e contagem global, por janela fixa.
- **Andamento público**: projeção da denúncia para o denunciante (status público, desfecho, prazo, categoria,
  recebimento, linha do tempo, `canReply`).
- **Denúncia** (existe): ganha o prazo de resposta do denunciante gravado e a exigência de desfecho em `CONCLUDED`.
- **Histórico de status** (existe): fonte da linha do tempo.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: As respostas reais de abertura do acesso e de andamento passam, sem mudança, nos validadores do front
  (`toAccessGrant`, `toTrackingReport`, com chaves exatas) em 100% dos casos testados.
- **SC-002**: Em 100% das recusas testadas (protocolo inexistente, chave errada, protocolo malformado, denúncia
  expurgada), status, corpo (sem o identificador da requisição) e cabeçalhos (exceto `Date` e o identificador da
  requisição) são idênticos.
- **SC-003**: A diferença das medianas de tempo entre protocolo inexistente e chave errada fica abaixo de 10% em
  medição isolada, como no teste de tempo do login da equipe.
- **SC-004**: Em 100% das tentativas testadas (inclusive com `X-Forwarded-For`, `User-Agent` e `Cookie`), nem logs, nem
  trilha, nem banco, nem armazenamento de credenciais e contadores guardam IP, user-agent, cabeçalho, cookie, protocolo
  ou chave digitados, ou a credencial em claro; nenhuma resposta emite cookie.
- **SC-005**: Para os 7 status internos (e `ARCHIVED` com e sem desfecho), o status público, o desfecho, o prazo e o
  `canReply` batem com o mapeamento em 100% dos casos, e nenhum status interno ou horário aparece na resposta.
- **SC-006**: 100% das credenciais cruzadas, expiradas, encerradas, inventadas, alteradas, fora do formato ou de
  denúncia expurgada são recusadas com o mesmo 401; nenhuma abre rota administrativa.
- **SC-007**: O limite por protocolo bloqueia exatamente na tentativa N+1 e o global na M+1, igualmente para protocolo
  existente e inexistente, em 100% das execuções.
- **SC-008**: O denunciante abre o acesso em até 1 segundo em 95% dos pedidos e vê o andamento em até 1 segundo, no
  ambiente de referência (medido fora do CI, na validação final).

## Assumptions

- **Status 200 na abertura do acesso**: o simulador do front já responde 200; o front aceita qualquer 2xx.
- **`ARCHIVED` sem desfecho → `CLOSED`** (Q1): o backlog mapeava `ARCHIVED` sempre para `CONCLUDED`, mas uma denúncia
  arquivada a partir de `INVALID` não tem desfecho. `ARCHIVED` herda o status público anterior; o banco passa a exigir
  desfecho em `CONCLUDED` (não havia dado que violasse a regra no banco de desenvolvimento em 2026-11-28).
- **Prazo de resposta gravado** (Q2): calcular na leitura faria o prazo mudar com o parâmetro, contra a regra de prazo
  gravado da feature 008. A CASE-01 passa a preencher e limpar o campo.
- **Limite de tentativas** (Q3): o backlog da PUB-01 não pedia limite; a regra "rota de entrada passa pelo limite por IP
  do login" não pode valer aqui (princípio I). Sem progressão de bloqueio, para quem conhece um protocolo não trancar o
  denunciante por horas. É a nova decisão sobre abuso que o princípio IX exige, restrita à rota de entrada; spam no envio
  continua fora (D15).
- **PUB-04 incluída** (Q4): o front ainda não chama o encerramento no servidor (PACC-04 fora do escopo dele) e pode
  adotar depois sem quebra.
- **Credencial opaca** (Q5): substitui o token assinado do backlog (`sub`, audiência, segredo próprio). O segredo
  `REPORTER_TOKEN_SECRET` deixa de existir; o HMAC usa as chaves por finalidade já existentes.
- **Mensagens fora**: a tela do front chama também `GET`/`POST /me/messages` (MSG-01, MSG-02); até a feature de
  mensagens, essas rotas não existem na API e a integração real do front fica parcial.
- **Sem ação nova na trilha**: o encerramento do acesso e o 429 não são auditados (não leem nem escrevem dado sensível);
  as três ações do denunciante já estão no catálogo, sem metadata.
- **Relógio**: `expiresAt` usa o relógio das denúncias (`REPORTS_CLOCK`); a validade real é a do armazenamento, com a
  mesma duração.
