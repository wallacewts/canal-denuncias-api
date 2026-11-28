# Feature Specification: Anexos de evidência

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-28

**Status**: Approved (decisões do usuário em 2026-11-28: Q1 a Q6 e correções do analyze)

**Input**: User description: "Próximo item do backlog: `docs/tarefas/11-attachments.md` (ATT-01, ATT-02, ATT-04 e
ATT-05; conferir a ATT-03). Os critérios de aceite e as decisões do `docs/adr/README.md` valem como requisitos — em
especial D04, D08, D17, D25, D29, D40, D44 a D46, D56, D59 a D62, D64, D65, D69, D74, D76, D79, D87 e D90. O que as
features 001 a 012 entregaram (`createEncryptStream`/`createDecryptStream`, `DataKeyService.withReportKey`,
`StorageService`, `jobPayloadSchema`/`addValidatedJob`, `ReporterRoute`, `reporterCanReply`, `ReportAccessService.resolve`,
`lockReport`, `toReporterDate`, o id público opaco das mensagens, o limite de envio do denunciante) só é referenciado. O
contrato deve servir ao wizard (PNEW-07), ao acompanhamento (PTRK-03) e ao detalhe do backoffice (BREP-05); divergências
entram no relatório. Pontos de atenção: arquivo sempre cifrado no storage e nunca em claro em disco, log ou trilha;
remoção de metadados; antivírus antes de liberar; limites de tamanho, quantidade e tipo pelo conteúdo; nome original
cifrado; download da equipe só no escopo e auditado; anonimato do envio público; upload sem estourar a memória; expurgo
junto com a denúncia."

## Escopo

A feature recebe arquivos de evidência do denunciante (logo depois do envio da denúncia e pelo acompanhamento) e,
da equipe (ATT-03); verifica o tipo real, procura vírus, remove metadados, cifra com a chave da denúncia e
guarda no storage com nome aleatório. A equipe lista e baixa os anexos da denúncia dentro do seu escopo; o denunciante
lista e baixa os da própria denúncia. A remoção dos arquivos fica pronta para o expurgo (RET-02).

**Tarefas do backlog cobertas**: ATT-01 a ATT-05 (ATT-03 confirmada pelo usuário, Q1).

**Situação da ATT-03**: não foi feita (não há rota nem serviço; só a entidade e as ações da trilha do esquema inicial) e
não mudou no backlog; o BREP-05 do front depende dela (upload pela equipe). Entra aqui como história própria (US6, P3)
(confirmada pelo usuário).

**O que já existe e não é reespecificado**:

- **Cifragem de arquivos (feature 002, D40)**: formato STREAM v1 por blocos com AAD por anexo
  (`attachments.object:<id>`), sha256 do cifrado calculado na escrita; DEK da denúncia só dentro do `withReportKey`.
- **Storage (feature 001, D17, D29)**: S3-compatível em streaming (multipart), chave escolhida por quem chama, bucket
  sem dado em claro.
- **Acompanhamento (feature 010, D74 a D79)**: credencial opaca no `Authorization`, guarda das rotas do denunciante (401
  único, 503 sem Redis), denúncia só do servidor, `reporterCanReply`.
- **Mensagens (feature 012, D87 a D91)**: id público opaco por HMAC, autor em código (`REPORTER`/`TEAM`), só a data para o
  denunciante, limite de envio por derivação secreta da denúncia e global.
- **Acesso por registro (feature 007)**: `reports.read` (inclui o DPO), `reports.treat`; 404 igual para inexistente e fora
  do escopo; 410 para expurgada.
- **Tabela `attachments` (esquema inicial)**: denúncia, mensagem opcional, tipo de quem enviou, chave do storage
  (única), nome cifrado, tipo, tamanho, hash do cifrado, estado da varredura; ações `ATTACHMENT_UPLOADED`,
  `ATTACHMENT_REJECTED`, `ATTACHMENT_DOWNLOADED`, `ATTACHMENT_INTEGRITY_FAILED` e o tipo de recurso `attachment` já no
  catálogo da trilha (sem formato de metadata) e no OpenAPI administrativo.

**Fora do escopo**: exclusão de anexo por quem enviou, prévia do arquivo dentro do app, tipos além de PDF, PNG, JPEG e
TXT (ponto em aberto 6 do backlog), varredura assíncrona ou nova varredura periódica, anexos no corpo do envio da
denúncia (o envio segue só JSON), o job do expurgo (RET-02), notificações e qualquer tela do front.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - O denunciante envia um anexo (Priority: P1) 🎯 MVP

Logo depois de enviar a denúncia (o portal abre o acesso com o protocolo e a chave recém-criados) ou depois, pelo
acompanhamento, o denunciante envia um arquivo de evidência, sozinho ou ligado a uma mensagem que ele escreveu. O
arquivo só é aceito se o conteúdo for de um tipo permitido, não tiver vírus e couber nos limites; os metadados que podem
identificá-lo (GPS, autor, aparelho, software) são removidos antes de guardar.

**Why this priority**: é a única forma de o denunciante entregar prova documental; o pipeline de recebimento (ATT-01) é
a base de todas as outras histórias.

**Independent Test**: com a credencial de uma denúncia aberta, enviar arquivos válidos (foto com GPS, PDF com autor,
texto) e inválidos (executável renomeado para `.pdf`, arquivo de teste EICAR, acima do tamanho, além da quantidade);
conferir resposta, linha gravada, objeto no storage (cifrado, sem o texto original, sem GPS depois de decifrado),
trilha (ator denunciante, sem IP nem user-agent) e recusas; derrubar o antivírus e o cofre de chaves.

**Acceptance Scenarios**:

1. **Given** uma denúncia aberta e uma foto JPEG com GPS e dados do aparelho, **When** o denunciante a envia, **Then** 201
   com o anexo no formato público (id opaco, nome `anexo-1.jpg`, tipo `image/jpeg`, tamanho, autor `REPORTER`, só a
   data); o nome original não é guardado em lugar nenhum (Q4); o objeto no
   storage está cifrado e, decifrado, é uma imagem válida sem GPS nem outro metadado (EXIF, XMP, IPTC, ICC de aparelho)
   e com a orientação aplicada; a trilha ganha `ATTACHMENT_UPLOADED` com ator denunciante, sem IP, user-agent nem nome.
2. **Given** um PDF com autor, produtor, software e metadados XMP, **When** enviado, **Then** é aceito e o PDF guardado,
   decifrado, não contém nenhum desses campos nem revisões anteriores do documento.
3. **Given** um arquivo de texto UTF-8, **Then** é aceito como `text/plain`; **Given** um executável renomeado para
   `.pdf` ou enviado com `Content-Type: application/pdf`, **Then** 415 `ATTACHMENT_TYPE_NOT_ALLOWED` (o nome e o tipo
   declarados são ignorados); a trilha ganha `ATTACHMENT_REJECTED` com o motivo em código; nada vai para o storage.
4. **Given** o arquivo de teste EICAR, **Then** 422 `ATTACHMENT_INFECTED`, `ATTACHMENT_REJECTED` (motivo `INFECTED`),
   nada no storage nem no banco.
5. **Given** um arquivo acima do limite de tamanho, **Then** 413 `ATTACHMENT_TOO_LARGE`, a leitura do corpo é
   interrompida no limite (o resto não é lido para a memória) e a trilha ganha `ATTACHMENT_REJECTED` (`TOO_LARGE`).
6. **Given** a denúncia já com a quantidade máxima de anexos do denunciante, **Then** 409 `ATTACHMENT_LIMIT_REACHED`;
   **Given** denúncia encerrada (`CONCLUDED`, `INVALID`, `ARCHIVED`), **Then** 409 `REPORT_CLOSED`; nos dois casos nada no
   storage nem no banco e `ATTACHMENT_REJECTED` com o motivo.
7. **Given** um `messageId` de uma mensagem do próprio denunciante na mesma denúncia, **Then** o anexo fica ligado a ela
   e a resposta devolve o mesmo `messageId`; **Given** `messageId` inexistente, de outra denúncia ou de mensagem da
   equipe, **Then** 400 `ATTACHMENT_MESSAGE_INVALID`, nada gravado.
8. **Given** o antivírus fora do ar ou sem responder no tempo, **Then** 503 `ANTIVIRUS_UNAVAILABLE` e nada gravado
   (falha fechada); **Given** o cofre de chaves, o storage ou a fila de limpeza indisponíveis, **Then** 503 e nada fica no
   banco nem no storage sem registro.
9. **Given** uma falha depois de o objeto ser gravado e antes de a linha ser confirmada (banco, trilha), **Then** o objeto
   é apagado; se nem isso der certo, a limpeza garantida o apaga depois (US4); nunca fica objeto sem registro.
10. **Given** pedido sem arquivo, com dois arquivos, com campo desconhecido ou com corpo que não é multipart, **Then** 400
    sem repetir o nome do arquivo nem valores; **Given** credencial ausente, expirada ou de denúncia expurgada, **Then** o
    mesmo 401 da feature 010.
11. **Given** um nome de arquivo com marcadores (inclusive curtos, como `XQZ`) e conteúdo com marcadores, **When** o envio
    é aceito ou recusado, **Then** nem o nome nem o conteúdo aparecem em logs, na trilha, em respostas de erro, em
    colunas em claro, no Redis nem em arquivo temporário em disco.

---

### User Story 2 - A equipe vê e baixa os anexos da denúncia (Priority: P1) 🎯 MVP

Quem lê a denúncia vê a lista de anexos (nome, tipo, tamanho, quem enviou, resultado da varredura, instante) e baixa
cada um. O arquivo é decifrado na hora, com a integridade conferida, e o download fica registrado na trilha.

**Why this priority**: o anexo só tem valor se a equipe consegue examiná-lo; é o par do envio para o marco de produção
(BREP-05).

**Independent Test**: preparar anexos do denunciante (e da equipe, se a US6 entrar) em denúncias diferentes; listar e
baixar como Gestora, Analista atribuída, Analista não atribuída, pessoa bloqueada e DPO; adulterar o objeto no storage;
conferir conteúdo, cabeçalhos, trilha e recusas.

**Acceptance Scenarios**:

1. **Given** quem lê a denúncia (Gestora, Analista atribuída, DPO), **When** lista os anexos, **Then** recebe todos em
   ordem de envio, cada um com id, nome (`anexo-N.ext` para os do denunciante; nome original decifrado para os da
   equipe), tipo, tamanho, quem enviou (`REPORTER` sem dado, ou pessoa da equipe com id e nome), mensagem ligada (se
   houver), resultado da varredura e instante exato; a trilha ganha `ATTACHMENTS_VIEWED` antes da resposta.
2. **Given** um anexo da denúncia, **When** quem lê a baixa, **Then** 200 com o conteúdo igual ao guardado (já sem
   metadados), `Content-Disposition: attachment` com o nome higienizado, `X-Content-Type-Options: nosniff`,
   `Cache-Control: no-store`; `ATTACHMENT_DOWNLOADED` gravado antes do envio do conteúdo.
3. **Given** denúncia inexistente, fora do escopo ou pessoa bloqueada por conflito, **Then** o mesmo 404 da feature 007
   (com `ACCESS_DENIED` pelo ponto único); **Given** denúncia no escopo e anexo inexistente ou de outra denúncia (id
   válido de anexo, denúncia diferente na rota), **Then** 404 sem `ACCESS_DENIED` (quem pede já alcança a denúncia e vê
   a lista); **Given** denúncia expurgada, **Then** 410; **Given** sem sessão, **Then** 401.
4. **Given** um objeto adulterado, truncado ou trocado no storage, **When** baixado, **Then** 500 genérico, nenhum byte
   não verificado entregue, `ATTACHMENT_INTEGRITY_FAILED` na trilha.
5. **Given** downloads simultâneos de arquivos no limite de tamanho, **Then** o uso de memória do processo não cresce com
   o tamanho dos arquivos (decifragem em fluxo).

---

### User Story 3 - O denunciante vê e baixa os anexos da própria denúncia (Priority: P2)

O denunciante vê os arquivos que enviou e os que a equipe lhe enviou numa mensagem, sabendo só se cada um é dele ou da
equipe de apuração e em que dia foi enviado, e pode baixá-los.

**Why this priority**: permite conferir o que foi entregue e receber documento da equipe; não bloqueia o envio nem a
apuração.

**Independent Test**: preparar anexos do denunciante, anexos da equipe ligados a mensagem e anexos internos da equipe
(se a US6 entrar); listar e baixar pela rota pública; conferir ausência de horário, nome de pessoa e id interno; tentar
baixar anexo de outra denúncia e anexo interno.

**Acceptance Scenarios**:

1. **Given** uma denúncia com anexos, **When** o denunciante lista, **Then** recebe `{ items }` em ordem de envio, cada
   item com id opaco, nome, tipo, tamanho, autor em código (`REPORTER` ou `TEAM`), id público da mensagem ligada (o mesmo
   da conversa) ou nulo, e só a data; nenhum horário, id interno, nome de pessoa nem estado de varredura.
2. **Given** a mesma lista lida duas vezes, **Then** cada anexo tem o mesmo id opaco, igual ao devolvido no envio.
3. **Given** um id opaco de anexo da própria denúncia, **When** baixa, **Then** 200 com os mesmos cabeçalhos da US2 e
   `ATTACHMENT_DOWNLOADED` com ator denunciante, sem IP nem user-agent.
4. **Given** um id de anexo de outra denúncia, um anexo interno da equipe (sem mensagem ao denunciante) ou um id
   inexistente ou malformado, **Then** o mesmo 404, sem diferença de corpo.
5. **Given** denúncia encerrada, **Then** lista e download continuam funcionando; **Given** nenhum anexo, lista vazia.

---

### User Story 4 - Arquivos somem com a denúncia e nunca ficam órfãos (Priority: P2)

Quando a denúncia for expurgada, todos os arquivos dela são apagados do storage, de forma repetível; um arquivo que
chegou ao storage sem que o registro fosse confirmado é apagado automaticamente.

**Why this priority**: exigência de produção (RET-02 depende dela) e da garantia de limpeza da ATT-01; o expurgo por
crypto-shredding já torna os arquivos ilegíveis, então não bloqueia o MVP.

**Independent Test**: criar anexos, chamar a remoção duas vezes e conferir o storage vazio para a denúncia e as outras
intactas; simular falha depois da gravação do objeto e conferir que a verificação agendada o apaga.

**Acceptance Scenarios**:

1. **Given** uma denúncia com anexos, **When** a remoção é chamada, **Then** todos os objetos dela somem do storage e os
   de outras denúncias continuam; **When** chamada de novo (ou com objetos que já não existem), **Then** termina sem erro.
2. **Given** um objeto gravado cujo registro não foi confirmado, **When** passa o prazo da verificação, **Then** o objeto é
   apagado; **Given** um objeto com registro, **Then** nada é apagado.
3. **Given** a verificação agendada, **When** o armazenamento da fila é examinado, **Then** só há a chave aleatória do
   objeto, sem id de denúncia, nome ou conteúdo.

---

### User Story 5 - Limite de envio do denunciante (Priority: P2)

O envio de anexos pelo denunciante tem limite de frequência por denúncia e global, sem nenhum dado que identifique a
pessoa, e o processamento simultâneo de arquivos tem teto, para o servidor não ficar sem memória nem o antivírus
sobrecarregado.

**Why this priority**: recusas (vírus, tipo) não contam na quantidade guardada e podem ser repetidas sem fim; cada
envio custa antivírus, cofre e storage. Não bloqueia o fluxo principal.

**Independent Test**: com números pequenos e prefixo próprio no Redis, enviar acima do limite por denúncia e do global;
encher o teto de processamento simultâneo; conferir 429 e 503 com espera, contadores sem dado em claro e ausência de
trilha, de cofre e de antivírus nos envios recusados pelo limite.

**Acceptance Scenarios**:

1. **Given** o limite por denúncia atingido na janela, **When** o denunciante envia de novo, **Then** 429
   `TOO_MANY_ATTACHMENTS` com `Retry-After`, sem ler o arquivo, sem antivírus, sem cofre e sem trilha; outra denúncia não
   é afetada.
2. **Given** o limite global atingido, **Then** 429 para todas as denúncias até a janela virar.
3. **Given** o teto de processamento simultâneo ocupado, **Then** 503 `ATTACHMENTS_BUSY` com `Retry-After`, sem ler o
   corpo.
4. **Given** os contadores, **Then** não há IP, cabeçalho, protocolo, chave nem id da denúncia em claro.
5. **Given** o Redis indisponível, **Then** 503 e nada gravado (nunca libera).

---

### User Story 6 - A equipe anexa um arquivo à denúncia (Priority: P3)

Quem trata a denúncia anexa um arquivo pelo detalhe (evidência interna) ou ligado a uma mensagem da equipe (documento
enviado ao denunciante), pelo mesmo pipeline de recebimento.

**Why this priority**: pedida pelo BREP-05; a ATT-03 não foi feita e não mudou. Fica por último e pode ser retirada.

**Independent Test**: enviar como Gestora e Analista atribuída; tentar como DPO, Analista não atribuída, pessoa
bloqueada; conferir quem enviou, visibilidade para o denunciante (só com mensagem), trilha e recusas.

**Acceptance Scenarios**:

1. **Given** quem pode tratar a denúncia aberta, **When** envia um arquivo válido, **Then** 201 com o anexo no formato
   administrativo (quem enviou: a pessoa), mesmo pipeline e recusas da US1 (exceto o limite de frequência do
   denunciante), `ATTACHMENT_UPLOADED` com ator da equipe.
2. **Given** `messageId` de uma mensagem da equipe na mesma denúncia, **Then** o anexo fica ligado a ela e o denunciante
   passa a vê-lo (US3); **Given** sem `messageId`, **Then** o anexo é interno e o denunciante nunca o vê.
3. **Given** DPO ou Administrador sem perfil de tratamento, **Then** 403; **Given** fora do escopo, **Then** 404;
   **Given** expurgada, **Then** 410; **Given** denúncia encerrada, **Then** 409 `REPORT_CLOSED`; **Given** o teto de
   anexos da equipe, **Then** 409 `ATTACHMENT_LIMIT_REACHED`.

### Edge Cases

- Foto com orientação EXIF (retrato tirado de lado): a orientação é aplicada aos pixels antes de remover os metadados,
  para a imagem não aparecer girada.
- Imagem com dimensões gigantes num arquivo pequeno (bomba de descompressão): recusada como tipo não processável antes
  de ocupar memória acima do teto.
- PDF protegido por senha, corrompido ou que a remoção de metadados não consegue reescrever: 415
  `ATTACHMENT_TYPE_NOT_ALLOWED` (não é guardado com metadados).
- PDF com formulário, JavaScript ou arquivos embutidos: o documento é reconstruído só com as páginas; o que não for
  página (scripts, anexos embutidos, metadados do documento) é descartado.
- Texto com bytes nulos ou que não é UTF-8 válido: 415. Qualquer arquivo vazio (0 byte): 400 `ATTACHMENT_EMPTY`.
- Arquivo com conteúdo de um tipo e nome com extensão de outro (`foto.pdf` que é PNG): aceito como PNG; o nome mostrado
  termina na extensão do tipo real (`anexo-N.png` do denunciante; nome da equipe com a extensão trocada).
- Nome enviado pela equipe com caminho (`C:\Users\fulano\foto.jpg`), caracteres de controle, de direção de texto ou
  acima de 255 caracteres: só o nome final, sem esses caracteres, cortado; sem nome utilizável, "anexo" mais a extensão
  do tipo. O nome enviado pelo denunciante é descartado sem ser lido para nada além do multipart (Q4).
- Dois envios simultâneos quando falta só uma vaga na quantidade: só um é gravado; o outro recebe 409 e o objeto dele é
  apagado.
- Envio enquanto a equipe encerra a denúncia: ou o anexo entra antes do encerramento ou recebe 409 `REPORT_CLOSED`.
- Envio em `AWAITING_REPORTER` sem mensagem: o anexo é gravado e o status não muda (a resposta que devolve a denúncia à
  análise continua sendo a mensagem, Q5).
- Mensagem ligada que depois some com o expurgo: o anexo vai junto (a remoção segue a denúncia).
- Credencial que expira durante um upload longo: a guarda é conferida no início; o envio que começou termina.
- Download de anexo cuja denúncia foi expurgada entre a lista e o download: 410 (equipe) ou 401 (denunciante).
- Antivírus que responde com erro de tamanho ou de formato: tratado como indisponível (503), nunca como limpo.
- Pedido com `Cookie`, `X-Forwarded-For` ou user-agent na rota pública: nada disso é lido nem gravado.

## Requirements _(mandatory)_

### Functional Requirements

**Pipeline de recebimento (ATT-01)**

- **FR-001**: DEVE existir um único serviço de recebimento usado pelos envios do denunciante e da equipe, na ordem:
  limite de tamanho durante a leitura → pré-checagem sem trava (status, quantidade, mensagem ligada) → tipo pelo
  conteúdo → antivírus no arquivo original → remoção de metadados → cifragem em fluxo com a chave da denúncia → gravação
  no storage com chave aleatória → registro no banco com a denúncia travada e as checagens refeitas.
- **FR-002**: O tamanho DEVE ser limitado durante a leitura do corpo (padrão 10 MB por arquivo), interrompendo a leitura
  no limite; acima → 413 `ATTACHMENT_TOO_LARGE`. Um arquivo por requisição.
- **FR-003**: O tipo DEVE ser decidido só pelo conteúdo, numa lista permitida: PDF, PNG, JPEG e texto (UTF-8 válido, sem
  byte nulo, quando nenhum tipo binário é reconhecido). Extensão, nome e `Content-Type` enviados são ignorados. Fora da
  lista, ou conteúdo que não pode ser processado → 415 `ATTACHMENT_TYPE_NOT_ALLOWED`.
- **FR-004**: Imagens DEVEM ser reprocessadas, com a orientação aplicada, sem EXIF, GPS, XMP, IPTC, comentários e
  dados extras depois do fim da imagem; PDFs DEVEM ser reconstruídos sem informações do documento (autor, produtor,
  software, datas), sem metadados XMP, sem revisões anteriores e sem conteúdo fora das páginas. O tipo do resultado é
  conferido de novo.
- **FR-005**: A varredura no antivírus DEVE acontecer antes de qualquer processamento do conteúdo, de cifrar e de gravar,
  no próprio envio; infectado → 422 `ATTACHMENT_INFECTED`; antivírus indisponível, lento ou com resposta inesperada → 503
  `ANTIVIRUS_UNAVAILABLE` (falha fechada).
- **FR-006**: O arquivo limpo DEVE ser cifrado em fluxo com a chave de dados da denúncia, contexto próprio por anexo, e
  gravado com chave de storage aleatória sem relação com a denúncia ou o conteúdo. Nome (Q4): o nome enviado pelo
  denunciante NÃO DEVE ser guardado; o anexo dele aparece como `anexo-N.<ext>`, com N sequencial por denúncia entre os
  anexos do denunciante (gravado com a denúncia travada) e a extensão do tipo detectado; o nome enviado pela equipe é
  higienizado e cifrado com a mesma chave e contexto próprio. Chave obtida antes da unidade de trabalho do banco.
- **FR-007**: O arquivo NUNCA DEVE ser gravado em claro em disco (nem temporário), em log, na trilha, no Redis ou na fila;
  o processamento acontece em memória com teto por arquivo e teto de processamentos simultâneos.
- **FR-008**: A linha do anexo DEVE ser gravada, com varredura `CLEAN`, só depois de o objeto existir no storage, numa
  unidade de trabalho com a denúncia travada, conferindo de novo status e quantidade; falha depois da gravação do objeto
  apaga o objeto, e uma verificação agendada antes do upload garante a remoção se a limpeza imediata falhar (FR-021).
- **FR-009**: O registro guarda só o necessário em claro: denúncia, mensagem ligada, tipo de quem enviou, pessoa da equipe
  (só para equipe), número sequencial (só para denunciante), chave do storage, tipo do conteúdo, tamanho do conteúdo
  guardado, hash do cifrado, varredura e instante; nenhum nome, extensão enviada ou dado do arquivo em claro.

**Envio pelo denunciante (ATT-02)**

- **FR-010**: DEVE existir `POST /api/public/v1/me/attachments` (multipart: campo `file` e `messageId` opcional) só com a
  credencial do denunciante; funciona logo depois do envio da denúncia com o acesso aberto pelo portal; 201 com o anexo
  no formato público.
- **FR-011**: Denúncia que o denunciante já não pode responder (`reporterCanReply` falso) DEVE recusar com 409
  `REPORT_CLOSED`; acima da quantidade de anexos do denunciante por denúncia (padrão 5, Q3) → 409
  `ATTACHMENT_LIMIT_REACHED`; ambos conferidos com a denúncia travada.
- **FR-012**: `messageId` DEVE ser o id público de uma mensagem do próprio denunciante na mesma denúncia; senão 400
  `ATTACHMENT_MESSAGE_INVALID`.
- **FR-013**: Trilha: `ATTACHMENT_UPLOADED` (ator denunciante pelo contexto, sem IP nem user-agent; só ids, tipo e
  tamanho) na mesma unidade de trabalho; `ATTACHMENT_REJECTED` com o motivo em código nas recusas de conteúdo, tamanho,
  quantidade, status e mensagem; recusas por limite de frequência, teto de simultâneos e indisponibilidade não vão para a
  trilha.

**Download e listas (ATT-04)**

- **FR-014**: DEVE existir `GET /api/admin/v1/reports/:id/attachments` (`reports.read`, inclusive o DPO), `{ items }` em
  ordem de envio, com nome (FR-006), tipo, tamanho, quem enviou (pessoa com nome, ou denunciante), mensagem ligada,
  varredura e instante exato; `ATTACHMENTS_VIEWED` na trilha antes da resposta.
- **FR-015**: DEVE existir o download da equipe por anexo **dentro da rota da denúncia**
  (`GET /api/admin/v1/reports/:id/attachments/:attachmentId/content`, `reports.read`), com o ponto único de acesso antes
  de qualquer consulta ao anexo (divergência do caminho do backlog, ver Assumptions); denúncia inexistente ou fora do
  escopo → o 404 do ponto único (com `ACCESS_DENIED`); anexo inexistente ou de outra denúncia, com a denúncia no escopo →
  404 sem `ACCESS_DENIED`.
- **FR-016**: DEVEM existir `GET /api/public/v1/me/attachments` (`{ items }`, sem paginação, `ATTACHMENTS_VIEWED` com
  ator denunciante antes da resposta) e `GET /api/public/v1/me/attachments/:attachmentId/content`, só com a credencial;
  o denunciante vê os anexos dele e os da equipe ligados a uma mensagem da equipe (Q2); id público opaco e estável por
  anexo que não permita deduzir o instante; só a data; autor `REPORTER`/`TEAM`; anexo fora disso → 404 igual a
  inexistente.
- **FR-017**: Todo download DEVE decifrar em fluxo, conferir o hash do cifrado e a autenticação de cada bloco antes de
  entregar qualquer byte não verificado; divergência → 500 genérico e `ATTACHMENT_INTEGRITY_FAILED`.
- **FR-018**: Todo download DEVE responder `Content-Disposition: attachment` com o nome higienizado (forma ASCII e forma
  UTF-8), `Content-Type: application/octet-stream`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` e o
  tamanho; `ATTACHMENT_DOWNLOADED` gravado antes do envio do conteúdo.

**Expurgo e limpeza (ATT-05)**

- **FR-019**: DEVE existir `deleteAllForReport(reportId)`, exportado para o módulo de retenção, que apaga do storage todos
  os objetos da denúncia de forma idempotente (objeto que já não existe não é erro), sem apagar as linhas (o RET-02 apaga
  na transação dele).
- **FR-020**: A remoção NÃO DEVE depender de decifrar nada (funciona com a chave já destruída).
- **FR-021**: Antes de gravar um objeto, DEVE ser agendada uma verificação com só a chave aleatória do objeto; ao vencer,
  se não houver linha com essa chave, o objeto é apagado. Sem a fila, o envio é recusado (503) antes de gravar.

**Limites do denunciante (pontos de atenção; nova decisão sobre abuso, princípio IX)**

- **FR-022**: O envio do denunciante DEVE ter limite de frequência por denúncia e global, em janela fixa, contado antes de
  ler o arquivo, sem IP, cabeçalho, cookie, protocolo ou id da denúncia em claro; estourado → 429 `TOO_MANY_ATTACHMENTS`
  com `Retry-After`; números pelo ambiente; sem Redis, 503.
- **FR-023**: O processamento simultâneo de arquivos (envios dos dois lados) DEVE ter teto configurável; ocupado → 503
  `ATTACHMENTS_BUSY` com `Retry-After`, antes de ler o corpo.

**Envio pela equipe (ATT-03)**

- **FR-024**: DEVE existir `POST /api/admin/v1/reports/:id/attachments` (multipart: `file`, `messageId` opcional) com
  `reports.treat`, mesmo pipeline, 409 `REPORT_CLOSED` em denúncia encerrada, teto de anexos da equipe por denúncia (409
  `ATTACHMENT_LIMIT_REACHED`), `messageId` só de mensagem da equipe na mesma denúncia (400 `ATTACHMENT_MESSAGE_INVALID`),
  pessoa gravada como autora, `ATTACHMENT_UPLOADED` com ator da equipe; 201 no formato administrativo.

**Regras transversais**

- **FR-025**: Toda rota administrativa por id DEVE passar pelo ponto único de acesso antes de qualquer outra consulta e
  autorizar sobre os fatos devolvidos (feature 007); as rotas públicas novas só têm `:attachmentId` como parâmetro de
  caminho e tiram a denúncia da credencial.
- **FR-026**: Nome e conteúdo dos arquivos NUNCA DEVEM aparecer em logs, trilha, respostas de erro, colunas em claro,
  Redis ou fila; a trilha só recebe ids, enums e inteiros.
- **FR-027**: Toda resposta das rotas novas, inclusive de erro (400, 401, 404, 409, 413, 415, 422, 429, 503) e dos
  downloads, DEVE ser `no-store` (teste).
- **FR-028**: As listas sem paginação DEVEM ter teto de 100 itens (soma dos tetos de quantidade: 20 + 50); acima, 500
  genérico (teste).

**Testes (princípio VII)**

- **FR-029**: Testes escritos antes e falhando primeiro para: foto com GPS sai sem GPS; PDF sai sem autor e sem revisões;
  `.exe` renomeado para `.pdf` recusado; EICAR recusado; antivírus fora → 503 sem gravar; objeto no storage sem o texto
  original; tamanho, quantidade, status e mensagem; limpeza do objeto em falha e verificação agendada; nada em disco;
  escopo, 403, 404 (inclusive anexo de outra denúncia) e 410; integridade adulterada → 500 e trilha; cabeçalhos do
  download; formato público (id opaco e estável, só data, sem nome de pessoa, anexo interno invisível); limite de
  frequência e teto de simultâneos; remoção idempotente; trilha sem IP nem user-agent; nada de nome ou conteúdo em logs,
  trilha, erros, colunas em claro ou Redis (inclusive textos curtos); contrato do OpenAPI.

### Privacy & Security _(mandatory)_

- **Personal or sensitive data handled**: conteúdo dos arquivos (pode conter nomes, documentos, fotos de pessoas e do
  local), metadados embutidos que identificam o denunciante (GPS, aparelho, autor, software, data de criação), nome
  original do arquivo (pode conter nome de pessoa ou de usuário), instante do envio, nome da pessoa da equipe que enviou
  (só para a equipe).
- **Anonymity impact**: três rotas públicas novas sob `/api/public/v1/me/`, só com a credencial no cabeçalho, sem cookie e
  com `:attachmentId` (id opaco, não o UUID v7) como único parâmetro de caminho; nada de IP, user-agent, cookie ou
  cabeçalho em log, trilha ou banco; metadados removidos antes de guardar; o denunciante vê só datas e o código `TEAM`; o
  limite conta por derivação secreta da denúncia e no total. A trilha guarda o instante exato das ações do denunciante
  (D25, leitura só pelo Auditor). O nome do arquivo do denunciante é descartado (`anexo-N.ext`, Q4).
- **Encryption**: objeto com a DEK da denúncia (`report-kek`), STREAM v1, contexto `attachments.object:<id>`; nome dos
  anexos da equipe com a mesma DEK, contexto `attachments.original_name_enc:<id>`; id gerado antes da cifragem; uma
  chamada ao cofre por envio e por download, fora da unidade de trabalho.
- **Access**: denunciante só pela credencial (denúncia do servidor); equipe: lista e download com `reports.read` (o DPO
  lê e baixa, D20), envio com `reports.treat` (Q1); escopo e conflito pelo ponto único de acesso. Nenhum perfil,
  habilidade ou método de política novo.
- **Audit events**: `ATTACHMENT_UPLOADED` (`ATTACHMENT`, id do anexo; denúncia, mensagem, tipo, tamanho),
  `ATTACHMENT_REJECTED` (`REPORT`, id da denúncia; motivo em código), `ATTACHMENT_DOWNLOADED` (`ATTACHMENT`; denúncia),
  `ATTACHMENT_INTEGRITY_FAILED` (`ATTACHMENT`; denúncia; resultado falha), leitura das listas pública e administrativa
- **Retention**: os objetos ficam ilegíveis com a destruição da chave da denúncia (crypto-shredding) e são apagados pela
  remoção da ATT-05 chamada pelo RET-02; as linhas seguem a denúncia; contadores e verificações agendadas expiram
  sozinhos. Backups do storage seguem a D26 (registrar no RIPD).

### Key Entities

- **Anexo** (existe, muda): denúncia, mensagem ligada (da mesma denúncia), tipo de quem enviou, pessoa da equipe (só
  para equipe, novo), número sequencial (só para denunciante, novo), chave do storage aleatória, nome cifrado (só para
  equipe), tipo pelo conteúdo, tamanho, hash do cifrado, varredura (sempre `CLEAN` no que é gravado), instante.
- **Objeto no storage**: bytes cifrados (STREAM v1), sem metadado legível; existe só com linha correspondente ou com
  verificação agendada.
- **Anexo público** (projeção): id opaco, nome, tipo, tamanho, autor em código, id público da mensagem, data.
- **Anexo administrativo** (projeção): id, nome, tipo, tamanho, quem enviou, mensagem, varredura, instante exato.
- **Verificação de órfão** (job): só a chave aleatória do objeto.
- **Parâmetro** (novo): quantidade máxima de anexos do denunciante por denúncia (Q3).

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Em 100% dos arquivos de teste aceitos (fotos com GPS, PDFs com autor), o arquivo decifrado não contém GPS,
  autor, produtor, software nem revisões anteriores.
- **SC-002**: Em 100% dos testes, executáveis com extensão trocada e o arquivo EICAR são recusados e nada chega ao storage.
- **SC-003**: Em 100% das inspeções do storage, nenhum objeto contém trechos do conteúdo ou do nome originais
  (marcadores de 3 caracteres incluídos), e em nenhuma execução há arquivo em claro no disco do container.
- **SC-004**: Com o antivírus indisponível, 100% dos envios são recusados sem gravar nada.
- **SC-005**: Em 100% das falhas simuladas depois da gravação do objeto, o objeto é removido (na hora ou pela verificação
  agendada) e nenhum objeto fica sem registro.
- **SC-006**: Com o teto de 4 processamentos simultâneos ocupado por arquivos de 10 MB (inclusive imagens no limite de
  24 MP), o crescimento da memória do processo fica abaixo de 4 × (3 × 10 MB + 100 MB de decodificação) = 520 MB, medido
  em teste obrigatório.
- **SC-007**: Em 100% das respostas públicas testadas, não há horário, nome ou id de pessoa da equipe, id interno de anexo
  nem estado de varredura; anexos internos da equipe nunca aparecem.
- **SC-008**: Um arquivo de 10 MB é aceito e fica disponível para download em até 10 segundos no ambiente de referência.
- **SC-009**: As respostas reais das rotas passam, sem mudança, no schema publicado no OpenAPI em 100% dos testes de
  contrato.

## Assumptions

- **Q1 — ATT-03 (upload pela equipe)**: não foi feita e não mudou; entra nesta feature (US6, P3), decisão do usuário.
- **Q2 — Visibilidade dos anexos da equipe para o denunciante** (decisão do usuário): só os ligados a uma mensagem da
  equipe (o documento "enviado" ao denunciante); os demais são evidência interna, como as notas.
- **Q3 — Onde ficam os limites** (decisão do usuário): quantidade do denunciante por denúncia em `settings`
  (`attachments.reporterMaxFiles`, padrão 5, de 1 a 20, editada pelo Administrador) e tamanho por arquivo no ambiente
  (`MAX_ATTACHMENT_BYTES`, padrão 10 MB, teto 25 MB), porque precisa ser igual ao do proxy e ao da leitura do corpo,
  fixados na inicialização. Teto de anexos da equipe: 50 por denúncia, fixo.
- **Q4 — Nome original** (decisão do usuário): os anexos do denunciante perdem o nome original, que não é guardado, e
  aparecem como `anexo-N.ext` (N sequencial por denúncia entre os anexos do denunciante, extensão do tipo detectado),
  porque o nome pode identificar o denunciante (nome de usuário, aparelho). Os anexos da equipe mantêm o nome original
  higienizado, cifrado.
- **Q5 — Anexo sozinho em `AWAITING_REPORTER`** (decisão do usuário): não muda o status; só a mensagem devolve a
  denúncia à análise (D88). O portal envia a mensagem e depois o anexo ligado a ela.
- **Q6 — Limite de frequência do denunciante** (decisão do usuário): decisão nova sobre abuso (princípio IX, terceira
  exceção à D15), no molde da D90: por denúncia (derivação secreta) e global, janela fixa, 429 sem trilha, 10 a cada
  15 min por denúncia e 30 por minuto no total; teto de 4 processamentos simultâneos.
- **Varredura síncrona**: a varredura acontece no próprio envio (backlog), então só arquivos limpos são gravados e a
  varredura dos registros é sempre `CLEAN`; o campo continua na resposta administrativa porque o BREP-05 pede o
  resultado. Arquivos recusados não são guardados; a recusa fica só na trilha.
- **Processamento em memória**: remover metadados exige o arquivo inteiro (o PDF tem o índice no fim; a imagem é
  decodificada), e arquivo temporário em disco ficaria em claro. Então o arquivo é lido em memória até o limite (a
  leitura para no limite), com teto de processamentos simultâneos; a cifragem e a gravação seguem em fluxo. Memória
  máxima previsível = teto × (arquivo + resultado + decodificação limitada a 24 MP, SC-006).
- **Ordem antivírus → metadados**: o antivírus olha o arquivo original, antes de qualquer biblioteca abrir o conteúdo,
  para reduzir a exposição a arquivos maliciosos feitos para explorar o decodificador.
- **Caminho do download da equipe**: `GET /api/admin/v1/reports/:id/attachments/:attachmentId/content` em vez de
  `GET /api/admin/v1/attachments/:id/content` (backlog e BREP-05): com o anexo na rota da denúncia, o ponto único de
  acesso roda antes de qualquer consulta (regra da feature 007), sem um caminho em que a existência do anexo seja
  conferida antes do escopo.
- **Listas**: o backlog não define rota de lista; o BREP-05 pede "lista com nome, tipo, tamanho, quem enviou e resultado
  da varredura" e o download do portal precisa saber os ids. Listas separadas, sem mexer no detalhe da denúncia nem nas
  mensagens, porque o portal valida as respostas existentes com chaves exatas.
- **Limite do corpo no proxy**: o nginx do front usa o padrão de 1 MB; precisa subir para o tamanho máximo mais a
  sobrecarga do multipart nas rotas de anexo (registrado como divergência para o front).
- **Wizard**: os arquivos são enviados um por requisição logo depois do 201 da denúncia, com o acesso aberto pelo portal;
  a quantidade vale por denúncia (não por envio), e a falha de um arquivo não desfaz os outros.
