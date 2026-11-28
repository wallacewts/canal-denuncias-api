# Feature Specification: Denúncias — envio anônimo com protocolo e chave, listagem e detalhe para a equipe

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado; decisão do usuário)

**Created**: 2026-11-28

**Status**: Approved

**Input**: User description: "Próxima tarefa da ordem do backlog, domínio: `docs/tarefas/07-reports.md` (REP-01 a
REP-05). Os IDs, os critérios de aceite (inclusive a lista de `dataTypes` proposta pelo front no REP-02:
`PERSONAL`, `FINANCIAL`, `CREDENTIALS`, `OTHER`) e as decisões do `docs/adr/README.md` valem como requisitos — em
especial D05 (protocolo + chave, só o hash da chave), D06, D08, D14, D20, D21, D22, D23, D25, D46, D59 a D62 e D65. O
que já existe (`CryptoModule`, auditoria com catálogo fechado e ator por contexto, `ReportAccessService.resolve`,
`scopeReportsFor`, `ReportsPolicy`, catálogo de categorias, `SettingsService` com `computeDeadlines`, convenções de rota
pública, validação com `strictObject`/`text({max})`, entidade e tabela `reports`) só é referenciado. O contrato do envio
precisa ser compatível com o que o wizard do front já implementou contra o simulador
(`canal-denuncias-web/specs/002-report-submission-wizard/contracts/mock-api.md`,
`projects/portal/src/app/features/new-report/report-submission.types.ts`, `tools/mock-api/server.mjs`); divergências
viram perguntas. As rotas administrativas usam o controle de acesso da feature 007; o que depender de case-management
fica como premissa."

## Escopo

A feature entrega o ciclo mínimo de vida de uma denúncia até a equipe conseguir lê-la: a geração do protocolo e da
chave do denunciante, o envio anônimo pelo formulário público com o relato inteiro cifrado, a caixa de denúncias da
equipe (só metadados, filtrada pelo escopo de cada pessoa) e o detalhe com o relato decifrado, além dos testes que
provam que nenhum conteúdo vaza.

**Tarefas do backlog cobertas**: REP-01, REP-02, REP-03, REP-04 e REP-05.

**O que já existe e não é reespecificado**:

- **Tabelas e entidades**: `reports` (protocolo único de até 16 caracteres, hash da chave fora das leituras padrão,
  tipo de denunciante, categoria, status com padrão `RECEIVED`, desfecho, prioridade, `has_identity`, DEK embrulhada,
  conteúdo cifrado, responsável, `received_at`, `due_at`, `closed_at`, `retention_until`, `shredded_at`) e
  `report_status_history` (de/para, ator com a regra "equipe ⇔ usuário preenchido" no banco), desde a migration inicial.
- **Formato do relato (feature 002)**: `ReportContentV1` (versão 1, `description`, `occurredOn` como data ou mês,
  `location`, `affectedSystems`, `dataTypes` em `PERSONAL|FINANCIAL|CREDENTIALS|OTHER` sem repetição, `involved` com
  até 20 pessoas, `howKnown`, `evidenceNotes`), já validado na abertura do conteúdo cifrado.
- **Criptografia em envelope (feature 002, D08)**: chave de dados por denúncia protegida pela `report-kek`, cifragem do
  JSON versionado preso ao campo e ao id do registro (`reports.content_enc:<id>`), id gerado antes da cifragem, chave
  de dados só em memória e chamada ao cofre sempre antes de abrir a transação.
- **Auditoria (feature 003, D25, D45, D46)**: ações `REPORT_CREATED`, `REPORT_LIST_VIEWED` e `REPORT_VIEWED` já no
  catálogo; ator pelo contexto (rota pública → denunciante sem IP; rota administrativa → equipe); metadata sem texto;
  horário exato.
- **Controle de acesso (feature 007, D59 a D62)**: `ReportsPolicy.list` e `ReportsPolicy.readAny` na rota; escopo por
  atribuição e bloqueio por conflito no `WHERE` da listagem; acesso por id pelo ponto único de resolução (404 igual
  para fora do escopo e inexistente, auditado; 410 só dentro do escopo para denúncia expurgada).
- **Catálogo (feature 008, D65)**: categorias ativas (código, nome) e parâmetros de SLA lidos pelo serviço de
  parâmetros, com o cálculo de prazos por status (`RECEIVED` → prazo de triagem).
- **Convenções de rota e erros**: área pública sem cookie, sem identidade, sem parâmetro de caminho e sem registro de
  IP, user-agent ou cabeçalho; respostas `no-store`; erro de validação com a lista de `{ path, code, message }` sem
  repetir valores; erros de regra com código estável (D56); paginação por cursor (TRV-08).

**Fora do escopo**: acompanhamento pelo denunciante (PUB-01 a PUB-04, inclusive a verificação da chave), triagem,
atribuição, prioridade, mudança de status e histórico visível (CASE-01 a CASE-08), mensagens, anexos, identificação
opcional (IDV-01 em diante), cálculo da data de expurgo e o expurgo (RET), proteção contra spam e duplicatas (D15) e as
telas do front (BREP-01, BREP-02).

## Clarifications

### Session 2026-11-28

- Q: Limite de `name` e `role` de cada envolvido? → A: 200 caracteres (Q1 = B, minimização). O `ReportContentV1Schema`
  fica com 200, o critério do REP-02 no backlog passa a dizer 200 e o front ajusta o wizard e o simulador (FR-005).
- Q: Tamanho e agrupamento da chave? → A: 28 caracteres base32 Crockford (140 bits) em 7 grupos de 4 separados por
  hífen, como o simulador do front (Q2 = A, FR-002). Hash argon2id sobre a forma canônica (sem hífens nem espaços,
  caixa normalizada); a consulta (PUB-01) normaliza a entrada do mesmo jeito.
- Q: Fuso da data `receivedOn`? → A: fuso fixo `America/Sao_Paulo`, também para as demais datas mostradas ao
  denunciante e nas exportações (Q3 = A, FR-009).
- Premissa aceita: argon2id para a chave do denunciante (constituição, princípio I, e D05); o texto do REP-01 ("mesmo
  algoritmo das senhas") é corrigido no backlog.
- Analyze (2026-11-28): 3 colisões de protocolo → 409 `PROTOCOL_UNAVAILABLE` sem gravar nada (C1, princípio VI);
  denúncia sem chave de dados e não expurgada → 500 genérico com motivo no log e sem `REPORT_VIEWED` (U1); SC-003 e
  SC-006 reescritos para serem testáveis (A1, G1).

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Envio anônimo da denúncia com protocolo e chave (Priority: P1)

Um colaborador, parceiro ou terceiro preenche o formulário público (tipo de denunciante, categoria e o relato) e envia.
Recebe, uma única vez, o protocolo e a chave para acompanhar a denúncia depois, e a data do recebimento. Nada no
sistema permite descobrir quem enviou: nem endereço de rede, nem navegador, nem cookie.

**Why this priority**: é a razão de existir do canal. Sem o envio, nenhuma outra funcionalidade de denúncia tem dado;
é a primeira etapa do marco MVP.

**Independent Test**: enviar o corpo que o wizard do front monta e conferir a resposta 201 (protocolo no formato,
chave, data), a denúncia gravada com status `RECEIVED`, prazo de triagem e o relato só em forma cifrada, o histórico
inicial e o registro na trilha sem IP nem user-agent.

**Acceptance Scenarios**:

1. **Given** uma categoria ativa, **When** o denunciante envia tipo, código da categoria e uma descrição de 100 a
   10.000 caracteres (com ou sem os campos opcionais), **Then** a resposta é 201 com exatamente `protocol`,
   `accessKey` e `receivedOn` (só a data, `AAAA-MM-DD`), sem cache, e nada mais.
2. **Given** um envio aceito, **When** se consulta o banco, **Then** existe uma denúncia com status `RECEIVED`, a
   categoria e o tipo de denunciante em claro, `due_at` igual ao recebimento mais o prazo de triagem vigente, o relato
   inteiro cifrado (nenhum campo do relato em claro em nenhuma tabela), só o hash da chave, um registro de histórico
   `RECEIVED` com ator denunciante e um registro `REPORT_CREATED` na trilha com ator denunciante, IP e user-agent
   nulos, mesmo que a requisição traga `X-Forwarded-For`, `User-Agent` e cookies.
3. **Given** um envio aceito, **When** a mesma resposta é examinada, **Then** a chave nunca mais pode ser obtida por
   nenhuma rota, e o protocolo não segue nenhuma sequência em relação a envios anteriores.
4. **Given** um corpo com campo desconhecido (inclusive qualquer campo de identificação ou de anexo), tipo de
   denunciante fora da lista, categoria inexistente ou inativa, descrição fora do limite, texto opcional acima de
   2.000 caracteres, nome ou papel de envolvido acima de 200, data inválida, tipo de dado fora da lista ou repetido,
   ou mais de 20 envolvidos, **When** ele é
   enviado, **Then** a resposta é 400 com o caminho e o código de cada problema, sem repetir nenhum valor recebido,
   e nada é gravado (nem na trilha).
5. **Given** uma falha depois da validação (cofre de chaves indisponível, banco indisponível), **When** o envio é
   processado, **Then** a resposta é um erro genérico sem conteúdo do relato, nada fica gravado pela metade e nenhum
   protocolo ou chave é entregue.

---

### User Story 2 - Protocolo e chave seguros (Priority: P1)

O protocolo identifica a denúncia sem revelar nada sobre ela e é fácil de ditar; a chave é longa o bastante para não
ser adivinhada, é fácil de anotar e nunca fica guardada de forma que alguém com acesso ao banco possa recuperá-la.

**Why this priority**: o par protocolo + chave é a única credencial do denunciante (D05, sem conta). Um protocolo
previsível ou uma chave recuperável quebram o anonimato e o sigilo de toda denúncia.

**Independent Test**: gerar muitos protocolos e chaves e conferir formato, alfabeto e entropia; conferir que o banco
guarda só um hash que confirma a chave correta e recusa outra; forçar colisão de protocolo e ver a nova tentativa.

**Acceptance Scenarios**:

1. **Given** a geração de um protocolo, **When** se examina o valor, **Then** ele segue `DV-XXXXX-XXXXX`, com os 10
   caracteres do alfabeto base32 Crockford (dígitos e letras sem I, L, O e U), sorteados por gerador criptográfico,
   cabendo em 16 caracteres.
2. **Given** a geração de uma chave, **When** se examina o valor, **Then** ela tem 28 caracteres (140 bits de entropia), no
   alfabeto base32 Crockford, exibida em 7 grupos de 4 separados por hífen (FR-002).
3. **Given** a chave entregue, **When** se consulta o banco, **Then** só existe o hash argon2id da forma canônica da
   chave (maiúsculas, sem hífens nem espaços), que confirma a chave correta e recusa qualquer outra.
4. **Given** que o protocolo sorteado já existe, **When** a denúncia é gravada, **Then** um novo protocolo é sorteado
   e a gravação é tentada de novo, até 3 vezes no total; esgotadas as tentativas, 409 com o código `PROTOCOL_UNAVAILABLE` e nada gravado.

---

### User Story 3 - Caixa de denúncias da equipe (Priority: P1)

O Gestor, o DPO e o Analista abrem a caixa e veem as denúncias que podem ver — o Gestor e o DPO todas, o Analista só as
atribuídas a ele, ninguém as bloqueadas por conflito de interesse —, com as vencidas primeiro e filtros por status,
categoria, prioridade, responsável e vencimento. Nada do relato é mostrado nem decifrado.

**Why this priority**: sem a caixa, a equipe não encontra as denúncias recebidas; é a etapa 3 do marco MVP.

**Independent Test**: criar denúncias em estados, categorias, prazos e atribuições diferentes e conferir, para cada
perfil, o conjunto devolvido, a ordem, os filtros, o cursor, a ausência de qualquer conteúdo e o registro
`REPORT_LIST_VIEWED`.

**Acceptance Scenarios**:

1. **Given** denúncias atribuídas a analistas diferentes e uma bloqueada por conflito para o Gestor, **When** cada
   perfil lista, **Then** Gestor e DPO veem todas menos as bloqueadas para eles, o Analista só as atribuídas a ele,
   e quem não tem a habilidade de listar (Administrador ou Auditor sem outro perfil) recebe 403 com `ACCESS_DENIED`.
2. **Given** denúncias com prazos vencidos, a vencer e sem prazo (aguardando o denunciante ou encerradas), **When** a
   lista é pedida sem ordenação explícita, **Then** vêm primeiro as vencidas, depois as demais por prazo crescente e
   por último as sem prazo, com desempate estável.
3. **Given** filtros de status, categoria, prioridade, responsável (`me` ou o id de uma pessoa) e vencidas, **When**
   aplicados, **Then** o resultado é a interseção dos filtros com o escopo de quem pede, aplicada na mesma consulta.
4. **Given** mais denúncias que o limite da página, **When** a lista é percorrida com o cursor devolvido, **Then**
   cada denúncia aparece uma única vez e na ordem do cenário 2.
5. **Given** qualquer listagem, **When** a resposta é examinada, **Then** cada item tem só metadados em claro (id,
   protocolo, categoria, tipo de denunciante, status, prioridade, responsável, recebimento, prazo e se está vencida),
   nenhum campo do relato, e a trilha ganha um `REPORT_LIST_VIEWED` com os filtros usados e a quantidade devolvida.
6. **Given** um filtro com valor inválido (status desconhecido, id malformado, limite fora da faixa), **When** a lista
   é pedida, **Then** 400 sem repetir o valor.

---

### User Story 4 - Detalhe da denúncia com o relato (Priority: P1)

Quem pode ler a denúncia abre o detalhe e vê os metadados e o relato decifrado (descrição, quando, onde, sistemas,
tipos de dados, envolvidos, como soube, evidências) e se a denúncia tem identificação — sem a identidade.

**Why this priority**: a apuração depende de ler o relato; é a etapa 3 do marco MVP e a primeira leitura de conteúdo
cifrado por uma rota real.

**Independent Test**: abrir uma denúncia enviada pela US1 com cada perfil e conferir o relato idêntico ao enviado, o
404 igual para fora do escopo e inexistente, o 410 para expurgada dentro do escopo e um `REPORT_VIEWED` por abertura.

**Acceptance Scenarios**:

1. **Given** uma denúncia no escopo de quem pede (Gestor, DPO, ou Analista a quem ela está atribuída), **When** o
   detalhe é aberto, **Then** a resposta traz os metadados da caixa mais `hasIdentity`, o desfecho e a data de
   encerramento quando houver, e o relato decifrado igual ao enviado; nenhuma identidade.
2. **Given** a mesma denúncia, **When** ela é aberta duas vezes, **Then** a trilha ganha dois `REPORT_VIEWED`, cada um
   com o id da denúncia e o ator da equipe, sem nenhum texto.
3. **Given** uma denúncia de outro analista, bloqueada por conflito para quem pede, ou um id bem formado que não
   existe, **When** o detalhe é pedido, **Then** a resposta é o mesmo 404, com `ACCESS_DENIED` na trilha
   (`OUT_OF_SCOPE` ou `NOT_FOUND`), sem `REPORT_VIEWED`.
4. **Given** uma denúncia expurgada no escopo de quem pede, **When** o detalhe é pedido, **Then** 410 com o código
   de denúncia expurgada; fora do escopo, 404.
5. **Given** um id malformado, **When** o detalhe é pedido, **Then** 400; **Given** uma pessoa sem a habilidade de
   leitura (Administrador ou Auditor sem outro perfil), **Then** 403 com `ACCESS_DENIED`.

---

### User Story 5 - Prova de que nenhum conteúdo vaza (Priority: P1)

O responsável pela conformidade precisa de prova automática, repetida a cada mudança, de que o texto de uma denúncia
não aparece em logs, na trilha, em respostas de erro nem em tabelas em claro.

**Why this priority**: o princípio II da constituição e o REP-05; regras de privacidade quebram em silêncio e só um
teste que falha mostra a regressão (princípio VII).

**Independent Test**: enviar uma denúncia com textos-marcador (longos e curtos, como `XQZ`) em todos os campos,
abri-la, forçar erros e procurar os marcadores em todas as saídas observáveis.

**Acceptance Scenarios**:

1. **Given** uma denúncia enviada com marcadores em cada campo de texto, **When** se varrem as linhas de log da
   requisição e do processamento, a metadata da trilha e uma consulta direta a todas as tabelas em claro, **Then**
   nenhum marcador aparece.
2. **Given** envios inválidos e erros forçados (validação, cofre indisponível, falha de gravação) com os marcadores
   no corpo, **When** se examinam as respostas e os logs, **Then** nenhum marcador aparece.
3. **Given** a listagem e o detalhe, **When** a listagem é examinada, **Then** nenhum marcador aparece; só o
   detalhe, para quem está no escopo, devolve o relato.

### Edge Cases

- Descrição com exatamente 100 ou 10.000 caracteres: aceita; com 99 ou 10.001: 400. O tamanho conta o texto como
  recebido (sem aparar); descrição feita só de espaços é recusada.
- Campo opcional de texto presente mas vazio ou só com espaços, ou envolvido sem nome nem papel: 400 (o front omite
  esses casos antes de enviar).
- `dataTypes` como lista vazia: aceita e tratada como ausente.
- `occurredOn` como mês (`AAAA-MM`) ou data (`AAAA-MM-DD`) de calendário real; mês 13 ou dia 31 de abril: 400.
- Corpo que não é objeto JSON, ou JSON malformado: 400 genérico, sem eco.
- Categoria desativada entre a abertura do formulário e o envio: 400 no caminho `categoryCode` (o denunciante escolhe
  de novo).
- Dois envios idênticos em sequência (clique duplo que escapou do front): duas denúncias distintas, com protocolos e
  chaves distintos (detecção de duplicata fora do escopo, D15).
- Colisão de protocolo em todas as 3 tentativas (praticamente impossível): 409 `PROTOCOL_UNAVAILABLE` (constituição,
  princípio VI), nada gravado, nada na trilha; o denunciante pode reenviar.
- Mudança do prazo de triagem depois do envio: o `due_at` gravado não muda (feature 008).
- Denúncia aguardando o denunciante: na caixa, sem prazo da equipe e nunca vencida (D23); a apresentação "suspenso" é
  do front.
- Analista filtrando por `assignedTo` de outra pessoa: lista vazia (o escopo prevalece), sem 403.
- Responsável desativado ou bloqueado: a caixa e o detalhe mostram o id e o nome dele normalmente (só para a equipe).
- Relato cifrado adulterado ou ilegível ao abrir o detalhe: erro genérico sem conteúdo, sem `REPORT_VIEWED`, com o
  motivo técnico (sem texto do relato) no log.
- Denúncia sem chave de dados mas não marcada como expurgada (estado inconsistente): 500 genérico, motivo técnico no
  log, sem `REPORT_VIEWED`.
- Falha ao gravar o `REPORT_VIEWED`: o relato não é entregue.

## Requirements _(mandatory)_

### Functional Requirements

**Protocolo e chave (REP-01)**

- **FR-001**: O protocolo DEVE seguir `DV-XXXXX-XXXXX`, com 10 caracteres do alfabeto base32 Crockford (sem I, L, O,
  U) sorteados por gerador criptograficamente seguro; NUNCA sequencial nem derivado do id, da data ou de contador.
- **FR-002**: A chave DEVE ter 28 caracteres do alfabeto base32 Crockford (140 bits de entropia, acima do mínimo de
  128), sorteados por gerador criptograficamente seguro e entregues em 7 grupos de 4 separados por hífen
  (`XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`, 34 caracteres com os hífens) para facilitar a anotação (Q2 = A).
- **FR-003**: A API DEVE guardar só o hash argon2id da forma canônica da chave (maiúsculas, sem hífens nem espaços),
  com parâmetros de custo definidos no plano; a chave em claro NUNCA é gravada, registrada em log ou na trilha, nem
  devolvida depois da resposta do envio. Prevalece a constituição (princípio I) e as decisões D05 e D32 sobre o texto
  do REP-01 ("mesmo algoritmo das senhas"), que deve ser corrigido no backlog.
- **FR-004**: Protocolo repetido (violação da unicidade no banco) DEVE gerar outro protocolo e tentar de novo, até 3
  tentativas no total, sem repetir a cifragem do relato; esgotadas, 409 com o código estável `PROTOCOL_UNAVAILABLE`
  (D56) sem gravação parcial (constituição, princípio VI).

**Envio (REP-02)**

- **FR-005**: DEVE existir uma rota pública de envio, `POST /api/public/v1/reports`, sem parâmetro de caminho nem de
  query, que aceita exatamente: `reporterType` (`EMPLOYEE`, `PARTNER`, `THIRD_PARTY`), `categoryCode` (código de
  categoria ativa) e os campos do relato `description` (obrigatório, 100 a 10.000 caracteres, não só espaços),
  `occurredOn` (data `AAAA-MM-DD` ou mês `AAAA-MM`), `location`, `affectedSystems`, `howKnown`, `evidenceNotes` (até
  2.000 caracteres cada), `dataTypes` (só `PERSONAL`, `FINANCIAL`, `CREDENTIALS`, `OTHER`, sem repetição) e
  `involved` (até 20 itens, cada um com `name` e/ou `role` de até 200 caracteres cada; Q1 = B).
- **FR-006**: Qualquer outro campo (inclusive identificação do denunciante e anexos, enquanto IDV-01 e ATT não
  existirem) DEVE ser recusado com 400; a resposta de validação DEVE listar caminho e código de cada problema e NUNCA
  repetir o valor recebido.
- **FR-007**: A ordem do processamento DEVE ser: validar; gerar o id da denúncia na aplicação; obter a chave de dados
  da denúncia; cifrar o relato inteiro (formato `ReportContentV1`, preso a `reports.content_enc:<id>`); gerar protocolo,
  chave e hash; e só então abrir a transação. Nenhuma chamada ao cofre de chaves dentro da transação.
- **FR-008**: Na transação, DEVEM ser gravados juntos, ou nada: a denúncia (status `RECEIVED`, categoria, tipo de
  denunciante, `has_identity` falso, chave de dados embrulhada, relato cifrado, hash da chave, `due_at` pelo cálculo de
  prazos da feature 008 a partir do momento do recebimento), o histórico inicial (`RECEIVED`, ator denunciante, sem
  usuário) e o registro `REPORT_CREATED`.
- **FR-009**: A resposta de sucesso DEVE ser 201, sem cache, com exatamente `protocol`, `accessKey` (única vez em que
  aparece) e `receivedOn` (só a data, `AAAA-MM-DD`, do momento do recebimento no fuso fixo `America/Sao_Paulo`;
  Q3 = A), no formato que o wizard do front já valida.
- **FR-010**: A rota DEVE seguir as convenções da área pública: nenhum IP, user-agent, cabeçalho, cookie ou
  fingerprint registrado em log, banco ou trilha; nenhum cookie emitido; corpo da requisição fora dos logs.

**Listagem (REP-03)**

- **FR-011**: DEVE existir `GET /api/admin/v1/reports`, exigindo a habilidade de listar (`ReportsPolicy.list`), com o
  escopo de quem pede (atribuição e bloqueio por conflito) aplicado na mesma consulta, antes dos filtros e da
  paginação; sem a habilidade, 403 com `ACCESS_DENIED`.
- **FR-012**: A listagem DEVE aceitar os filtros opcionais `status`, `categoryId`, `priority`, `assignedTo` (`me` ou
  id de pessoa), `overdue` (booleano), e a paginação `after` (cursor) e `limit`; valor inválido dá 400 sem eco.
- **FR-013**: Cada item DEVE trazer só metadados em claro: id, protocolo, categoria (id, código e nome), tipo de
  denunciante, status, prioridade (ou nulo), responsável (id e nome, ou nulo), `receivedAt`, `dueAt` (ou nulo) e
  `overdue` (prazo da equipe já passou). NADA do relato é lido nem decifrado na listagem.
- **FR-014**: A ordem padrão DEVE ser: vencidas primeiro, depois por `dueAt` crescente, sem prazo por último, com
  desempate estável; o cursor DEVE ser estável para essa ordem (sem OFFSET).
- **FR-015**: Toda listagem respondida DEVE registrar `REPORT_LIST_VIEWED` com os filtros usados (só enums, ids,
  booleanos e o marcador `me`) e a quantidade de itens devolvidos.

**Detalhe (REP-04)**

- **FR-016**: DEVE existir `GET /api/admin/v1/reports/:id`, exigindo a habilidade de leitura (`ReportsPolicy.readAny`)
  na rota e, antes de qualquer outra consulta, a resolução de acesso da feature 007 com conteúdo
  (`reports.read`): 404 igual para fora do escopo e inexistente (auditado), 410 para expurgada dentro do escopo, 400
  para id malformado.
- **FR-017**: A resposta DEVE trazer os metadados de FR-013 mais `hasIdentity`, desfecho e data de encerramento
  (quando houver) e o relato decifrado com os campos do `ReportContentV1` preenchidos; NUNCA a identidade do
  denunciante (só pelo fluxo de IDV-05), o hash da chave ou a chave de dados.
- **FR-018**: Toda abertura com sucesso, inclusive repetida, DEVE registrar `REPORT_VIEWED` com o id da denúncia; se o
  registro falhar, o relato NÃO é entregue.
- **FR-019**: O DPO DEVE ler o detalhe de qualquer denúncia fora de bloqueio por conflito (D20); Administrador e
  Auditor só leem se acumularem um perfil que lê (D21).

**Testes (REP-01, REP-05 e princípio VII)**

- **FR-020**: Testes escritos antes e falhando primeiro para: formato, alfabeto e entropia de protocolo e chave; nova
  tentativa em colisão; hash que confirma a chave certa e recusa outra; cada limite e recusa do envio; ordem cifragem →
  transação e atomicidade; trilha com IP e user-agent nulos mesmo com `X-Forwarded-For`; escopo da listagem por perfil
  e filtros; ordem e cursor; 404/410/403 do detalhe; um `REPORT_VIEWED` por abertura.
- **FR-021**: Um teste ponta a ponta DEVE enviar uma denúncia com textos-marcador (inclusive curtos, como `XQZ`) em
  todos os campos de texto e provar que nenhum aparece em linhas de log, na metadata da trilha, em respostas de erro
  forçado nem em qualquer tabela consultada diretamente.

### Privacy & Security _(mandatory)_

- **Personal or sensitive data handled**: o relato (descrição, data ou mês do fato, local, sistemas afetados, tipos de
  dados vazados, envolvidos com nome e papel, como soube, evidências) — pode conter dados pessoais de terceiros e é o
  objeto da apuração; vai inteiro cifrado, para que nem a lista de campos preenchidos fique visível. Em claro ficam só
  tipo de denunciante e categoria (filtro e estatística), status, prazos, prioridade e responsável (SLA e trabalho da
  equipe) e o protocolo (aleatório, não descreve pessoa nem fato). Nenhum dado de identificação do denunciante é
  coletado nesta feature (a identificação opcional é recusada até IDV-01).
- **Anonymity impact**: uma rota pública (`POST /api/public/v1/reports`): sem parâmetro de caminho nem query; nenhum
  IP, user-agent, cabeçalho, cookie ou fingerprint em log, banco ou trilha (a trilha sai com ator denunciante e IP e
  user-agent nulos, D46); nenhum cookie emitido; resposta `no-store`. Protocolo e chave nunca vão na URL: a chave sai
  só no corpo da resposta de criação, uma única vez, e no banco fica só o hash argon2id da forma canônica (D05). Nada
  que ligue a denúncia a quem enviou (horário exato do recebimento fica, D25). As rotas administrativas não expõem o
  denunciante (só `hasIdentity`).
- **Encryption**: o relato inteiro em `reports.content_enc` (formato `ReportContentV1`, AES-256-GCM preso a
  `reports.content_enc:<id>`), com chave de dados própria da denúncia embrulhada pela `report-kek` (D08); chave de
  dados só em memória, só durante a cifragem e a leitura do detalhe; cofre chamado antes da transação. A chave do
  denunciante não é cifrada: é guardada só como hash argon2id (irreversível).
- **Access**: envio público, sem conta (D05, D16). Listagem com `reports.list` (Gestor e DPO: todas menos as
  bloqueadas por conflito; Analista: só as atribuídas a ele, menos as bloqueadas), escopo no `WHERE` (D60). Detalhe
  com `reports.read` pela resolução única (D59: 404 igual para fora do escopo e inexistente; 410 só no escopo); DPO lê
  sem tratar (D20); Administrador e Auditor só com perfil acumulado (D21). Negações como `ACCESS_DENIED` (D61, D62).
- **Audit events**: `REPORT_CREATED` (id da denúncia; ator denunciante, IP e user-agent nulos; sem metadata —
  nem protocolo, nem categoria, nem texto), `REPORT_LIST_VIEWED` (filtros como enums, ids, booleanos e `me`, mais a
  quantidade), `REPORT_VIEWED` (id da denúncia, a cada abertura), `ACCESS_DENIED` (pela feature 007, com `reason`).
  Nenhum texto do relato, protocolo ou chave na metadata (D45).
- **Retention**: o relato cifrado e a chave de dados seguem o expurgo por crypto-shredding ao fim do prazo conforme o
  desfecho (D14, D65; cálculo e execução em RET): sem a chave de dados, o relato fica ilegível e o detalhe responde 410
  no escopo; ficam os metadados estatísticos (categoria, tipo de denunciante, datas, status, desfecho). O hash da chave
  permanece sem valor para leitura (o acompanhamento de denúncia expurgada é recusado pela PUB-01). Backups fora do
  alcance do expurgo (D26, RIPD).

### Key Entities

- **Denúncia**: protocolo, hash da chave, tipo de denunciante, categoria, status, prioridade, responsável, se tem
  identificação, chave de dados embrulhada, relato cifrado, recebimento, prazo da equipe, encerramento, desfecho,
  expurgo. Já existe; esta feature passa a criá-la e lê-la.
- **Relato (`ReportContentV1`)**: conteúdo versionado que vai cifrado. Já existe; o schema de entrada do envio
  acrescenta as regras do formulário (descrição mínima, não vazio).
- **Histórico de status**: transição inicial `RECEIVED` com ator denunciante. Já existe; esta feature grava o primeiro.
- **Protocolo e chave**: credencial do denunciante; o protocolo fica em claro e único, a chave só como hash.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: O corpo montado pelo wizard do front é aceito sem mudança e a resposta passa no validador do front
  (`protocol` e `accessKey` preenchidos, `receivedOn` no formato `AAAA-MM-DD`) em 100% dos envios válidos testados.
- **SC-002**: Em 100% dos envios testados (inclusive com `X-Forwarded-For`, `User-Agent` e cookies), a trilha, os logs
  e o banco não guardam IP, user-agent, cabeçalho ou cookie, e nenhuma resposta emite cookie.
- **SC-003**: Em 10.000 protocolos e chaves gerados, 100% seguem formato e alfabeto, nenhum protocolo se repete por
  sorteio; 1.000 protocolos gerados em sequência não formam sequência monotônica e nenhum deriva do id da denúncia
  nem da data.
- **SC-004**: Nenhum texto-marcador (inclusive de 3 caracteres) do relato aparece em logs, trilha, respostas de erro
  ou tabelas em claro, em 100% das varreduras.
- **SC-005**: Para os 5 perfis, a listagem e o detalhe respondem exatamente conforme a matriz (conjunto visível, 403,
  404 igual, 410) em 100% das combinações testadas, e cada abertura bem-sucedida gera exatamente um `REPORT_VIEWED`.
- **SC-006**: O denunciante recebe protocolo e chave em até 2 segundos em 95% dos envios no ambiente de referência
  (medido fora do CI); a
  caixa com 1.000 denúncias devolve a primeira página em até 1 segundo.
- **SC-007**: 100% dos envios recusados ou com falha deixam o banco e a trilha sem nenhum registro novo.

## Assumptions

- **Hash da chave**: argon2id (constituição, princípio I; D05; D32 manteve argon2id para a chave do denunciante); o
  texto do REP-01 que fala em "mesmo algoritmo das senhas" está desatualizado desde a D32 e deve ser corrigido no
  backlog. A biblioteca de argon2id ainda não está nas dependências: a escolha é do plano.
- **Forma canônica da chave**: o hash é calculado sobre a chave em maiúsculas, sem hífens nem espaços, porque a tela
  de acompanhamento do front envia a chave como digitada. **Dependência da PUB-01**: a consulta DEVE normalizar a
  entrada do mesmo jeito antes de verificar o hash (registrar no backlog da PUB-01).
- **Dependência do front (Q1 = B)**: o wizard (`maxlength` de nome e papel do envolvido) e o simulador passam de 2.000
  para 200; até o front ajustar, um nome ou papel entre 201 e 2.000 caracteres seria recusado pela API com 400.
- **Datas para o denunciante (Q3 = A)**: `receivedOn` e as demais datas mostradas ao denunciante e nas exportações
  usam o fuso fixo `America/Sao_Paulo`; no banco, horários continuam exatos em `timestamptz`.
- **Formato do 201**: segue o simulador do front (`protocol`, `accessKey`, `receivedOn`); os valores do simulador
  (`DV-SIMUL-ADO00`, `SIMULADA-…`) são sentinelas e não contrato. O front não depende dos códigos de cada problema de
  validação (só do formato `{ path, code, message }`), então os códigos reais podem diferir dos do simulador.
- **Regras mais estritas que as do simulador e compatíveis com o front**: repetição em `dataTypes`, data de calendário
  real em `occurredOn`, texto opcional vazio, envolvido sem nome nem papel e descrição só de espaços são recusados pela
  API; o front já impede todos esses casos antes de enviar. A regra "data do fato não pode ser futura" fica no front
  (o REP-02 não a pede à API).
- **Categoria**: o envio aceita só código de categoria ativa; inativa ou inexistente dá o mesmo 400.
- **Prazo inicial**: calculado com os parâmetros de SLA vigentes no envio, a partir do momento do recebimento gravado.
- **Ordem da caixa**: "vencidas primeiro, depois por prazo" equivale a prazo crescente com os sem prazo no fim (as
  vencidas são justamente as de menor prazo), o que permite cursor estável; o cursor da TRV-08 é estendido para essa
  ordem no plano.
- **Dependência de case-management (premissas)**: triagem, atribuição, prioridade, bloqueio por conflito e mudança de
  status ainda não têm rotas (CASE-01 a CASE-05). Nesta feature, toda denúncia nasce `RECEIVED`, sem prioridade e sem
  responsável; os filtros de prioridade e responsável, o escopo do Analista e o bloqueio por conflito são provados com
  dados preparados diretamente nos testes. O histórico visível (CASE-07) não faz parte do detalhe.
- **Expurgo**: nenhuma denúncia é expurgada nesta feature; o 410 é provado com dado preparado (sem chave de dados e
  com data de expurgo), como na feature 007.
- **Metadata de `REPORT_LIST_VIEWED`**: o formato atual na trilha ainda não tem prioridade, vencidas e `me`; o plano o
  amplia, mantendo só enums, ids e booleanos. `REPORT_CREATED` e `REPORT_VIEWED` seguem sem metadata.
- **Spam, limite de envios e duplicatas**: fora do escopo (D15); o front evita o clique duplo.
- **Permissões no front**: o detalhe não devolve as ações permitidas; o front usa o catálogo de habilidades do
  `GET /me` (D55) para mostrar o DPO em modo somente leitura.
