# Research: Anexos de evidência

Base: `docs/tarefas/11-attachments.md` (ATT-01 a ATT-05), ADR até a D93 (D92 e D93 registradas em paralelo pela CAT-05 e
pela CASE-09; as decisões desta feature são D94 a D100), contratos das features 007, 010 e 012,
código existente (`src/modules/attachments/entities/attachment.entity.ts`, `src/infra/storage/storage.service.ts`,
`src/modules/crypto/{stream-cipher,data-key.service,encryption-context}.ts`, `src/infra/queue/*`,
`src/modules/messages/{message-public-id,reporter-message-throttle.guard}.ts`,
`src/modules/public-tracking/{reporter-session.guard,public-status}.ts`, `src/modules/case-management/case-locks.ts`,
`src/modules/catalog/settings-catalog.ts`, `src/config/env.schema.ts`, `docker-compose.dev.yml`) e o front
(`canal-denuncias-web`: PNEW-07, PTRK-03, BREP-05; simulador e tipos sem nenhuma rota de anexo; validação de chaves
exatas em `/me/report` e `/me/messages`; nginx sem `client_max_body_size`; CSP com `connect-src 'self'`, download por
`Blob`).

O que já existe: tabela `attachments` (sem uso), `ENCRYPTED_FIELDS` com `attachments.original_name_enc` e
`attachments.object`, enum `scan_status`, `MAX_ATTACHMENT_BYTES` e `CLAMAV_HOST`/`CLAMAV_PORT` no ambiente, ClamAV no
profile `av` do stack de dev, `StorageService.put/get/delete/deleteMany`, as quatro ações `ATTACHMENT_*` e o recurso
`attachment` na trilha. Nenhum processador BullMQ existe ainda (esta feature cria o primeiro).

## R1. Leitura do corpo e memória (ATT-01, FR-002, FR-007, FR-023)

**Decision**: `FileInterceptor('file', { storage: memoryStorage(), limits })` do `@nestjs/platform-express` (multer 2.5,
que já vem com o Nest), com `limits = { fileSize: MAX_ATTACHMENT_BYTES, files: 1, fields: 1, fieldSize: 64, parts: 2,
headerPairs: 20 }` e `defParamCharset: 'utf8'` (nome em UTF-8). Nada de `dest`/`diskStorage` (teste de convenção). Antes
dele, um `IngestSlotInterceptor` com semáforo em memória por instância (`ATTACHMENT_INGEST_CONCURRENCY`, padrão 4):
sem vaga → 503 `ATTACHMENTS_BUSY` com `Retry-After: 5`, sem ler o corpo; a vaga é liberada no fim da resposta (sucesso
ou erro). Erros do multer viram erros de domínio num mapeador único (`LIMIT_FILE_SIZE` → 413 `ATTACHMENT_TOO_LARGE`;
demais → 400 sem eco). Depois do uso, os buffers são zerados (`fill(0)`, mesma ressalva da D41 sobre o coletor).

Ordem fixa das guardas e interceptores na rota pública: credencial (`ReporterSessionGuard`, 401/503) → limite de
frequência (R6, 429/503) → vaga (503) → multer (413/400) → pipe do `messageId` (400) → serviço.

**Rationale**: a remoção de metadados precisa do arquivo inteiro (o índice do PDF fica no fim; a imagem é decodificada),
e arquivo temporário em disco ficaria em claro (proibido). O multer em memória interrompe a leitura no limite
(`LIMIT_FILE_SIZE`) e é o caminho oficial do Nest; com o semáforo, o pico de memória é previsível: vagas × (original +
resultado + decodificação limitada, R3). A cifragem e a gravação no storage continuam em fluxo (o `Upload` multipart já
existente). Um arquivo por requisição simplifica os limites, o progresso por arquivo do portal (PNEW-07) e a limpeza.

**Alternatives considered**: `busboy` direto em fluxo até o storage (não permite remover metadados nem verificar o tipo
do resultado antes de gravar; teria de gravar, ler de volta e regravar); arquivo temporário cifrado com chave efêmera
(complexidade e ainda grava em disco); `memfd`/tmpfs (depende do ambiente; o container roda sem root); `@nestjs/storage`
(descartado na D29); `ParseFilePipe` com `FileTypeValidator` do Nest (valida pelo `mimetype` informado ou por
`file-type` sem o caso do texto e sem o motivo em código para a trilha).

## R2. Tipo pelo conteúdo (FR-003)

**Decision**: `fileTypeFromBuffer` do `file-type` (22.3.0, já instalado como dependência do `@nestjs/common`; passa a
dependência direta com versão exata). Lista fechada `ALLOWED_TYPES`: `application/pdf` (`pdf`), `image/png` (`png`),
`image/jpeg` (`jpg`), `text/plain` (`txt`). Texto: só quando o `file-type` não reconhece nada **e** o conteúdo decodifica
com `TextDecoder('utf-8', { fatal: true })` **e** não tem byte nulo; arquivo de 0 byte → 400 (conferido no serviço; o multer aceita
arquivo vazio). Qualquer outro resultado → 415 `ATTACHMENT_TYPE_NOT_ALLOWED`. O tipo é conferido
de novo no resultado da remoção de metadados (R3). Nome, extensão e `mimetype` do multipart são ignorados.

**Rationale**: o backlog manda `file-type` e lista fechada; o texto não tem assinatura, então a regra precisa ser
explícita para um binário desconhecido não passar como texto.

**Alternatives considered**: `mmmagic`/libmagic (nativo, mais superfície); confiar na extensão (proibido pelo backlog).

## R3. Remoção de metadados (FR-004)

**Decision (imagens)**: `sharp` (versão exata; binários pré-compilados para `linuxmusl-x64`, sem compilar na imagem):
`sharp(buf, { limitInputPixels: 24_000_000, failOn: 'error', sequentialRead: true }).rotate()` (uma decodificação de
imagem por vez por instância, cache do libvips desligado e uma thread por imagem, medido no teste de memória) e reencode no mesmo
formato (`jpeg({ quality: 90 })` ou `png()`). O `sharp` não copia metadados para a saída sem `withMetadata`/`keepMetadata`
(EXIF, GPS, XMP, IPTC, ICC: converte para sRGB e descarta o perfil); o `.rotate()` aplica a orientação antes. Bytes depois
do fim da imagem (poliglotas) somem no reencode. Bomba de descompressão → `limitInputPixels` → 415. Teste confere a saída
com `sharp(out).metadata()` sem `exif`, `xmp`, `iptc`, `icc` e sem a string das coordenadas.

**Decision (PDF)**: `pdf-lib` (1.17.1, MIT, só JavaScript; plano B: o fork mantido `@cantoo/pdf-lib`, mesma API, se a
auditoria de dependências da T003 apontar problema). Carrega com `{ updateMetadata: false }` (PDF cifrado lança → 415),
cria um documento novo com `{ updateMetadata: false }` e copia **só as páginas** (`copyPages`); em cada página copiada
remove `/Metadata`, `/PieceInfo`, `/AA` e `/Annots` (comentários carregam o nome do autor, `/T`). Salva com
`useObjectStreams: false`. O documento novo não herda `/Info`, `/Metadata` XMP do catálogo, `/AcroForm`, `/Names`
(arquivos embutidos e JavaScript), `/OpenAction` nem objetos órfãos de revisões anteriores. Teste confere a saída sem
`/Author`, `/Producer`, `/Creator`, `/Metadata`, `/JavaScript`, `/EmbeddedFile` nem o texto dos marcadores de
metadados, e com o mesmo número de páginas.

**Rationale**: o backlog pede `sharp` para imagens e PDFs "limpos de autor e software"; reconstruir só com as páginas é a
forma de garantir que revisões anteriores (atualizações incrementais) não carreguem o autor antigo. Comentários e
formulários saem: perda aceitável diante do risco de identificar o denunciante (o portal avisa, PNEW-07).

**Alternatives considered**: `qpdf`/`exiftool` por linha de comando (precisam de arquivo em disco ou binário extra na
imagem; o `exiftool` não remove revisões anteriores); só apagar `/Info` (o XMP e as revisões ficam); `exifr`/`piexif`
para imagens (só JPEG e não remove poliglotas).

## R4. Antivírus (FR-005)

**Decision**: cliente próprio do `clamd` sobre `node:net` (`ClamavClient`), protocolo `zINSTREAM`: blocos de até 64 KiB
com tamanho em 4 bytes big-endian, bloco de tamanho 0 no fim; `stream: OK` → limpo; `stream: <assinatura> FOUND` →
infectado (422 `ATTACHMENT_INFECTED`); qualquer outra resposta (`INSTREAM size limit exceeded`, `ERROR`, conexão recusada
ou fechada) ou tempo acima de `CLAMAV_TIMEOUT_MS` (padrão 30 s, conexão e resposta) → 503 `ANTIVIRUS_UNAVAILABLE`. A
assinatura não vai para a trilha (texto) nem para o log. A varredura roda no arquivo **original**, antes do `sharp` e do
`pdf-lib`. Operação: `StreamMaxLength` do `clamd` ≥ `MAX_ATTACHMENT_BYTES` (padrão do ClamAV: 25 MB).

Testes: servidor `clamd` falso em `test/support/fake-clamd.ts` (TCP local; responde `FOUND` quando o fluxo contém a
assinatura EICAR, ou fica mudo, fecha ou responde erro conforme o cenário), apontado por `CLAMAV_HOST`/`CLAMAV_PORT` no
ambiente de teste; uma suíte contra o ClamAV real (`test/attachments/clamav-real.e2e-spec.ts`) só com `CLAMAV_REAL=1`,
rodada com o profile `av` do stack de dev.

**Rationale**: protocolo pequeno e estável; o cliente próprio segue a D28 (sem biblioteca que logue caminhos ou
conteúdo) e permite falha fechada explícita. Varrer antes de abrir o conteúdo reduz a exposição dos decodificadores.

**Alternatives considered**: `clamscan` (npm; usa binários locais, arquivos temporários e loga caminhos); `clamdjs`
(sem manutenção); varredura assíncrona com `scan_status = PENDING` e liberação depois (o backlog manda varrer no próprio
envio e falhar fechado).

## R5. Cifragem, gravação e registro (FR-006, FR-008, FR-009)

**Decision**: `AttachmentIngestService.ingest({ reportId, uploader, file, messageRef })`:

1. pré-checagem barata sem trava (status, quantidade, mensagem): recusa cedo com o mesmo código e trilha;
2. tipo (R2) → antivírus (R4) → metadados (R3) → nome higienizado (R7);
3. `id = newRecordId()`, `storageKey = randomUUID()` (v4: aleatório, sem instante embutido);
4. agenda a verificação de órfão (R9) — sem Redis, 503 antes de gravar;
5. **um** `withReportKey`: `RecordCipher.sealText` do nome só para anexo da equipe (`attachments.original_name_enc:<id>`) e
   `createEncryptStream(dek, encryptionContext('attachments.object', id))` com `Readable.from(resultado)` canalizado para
   `StorageService.put(storageKey, …)`; o fluxo de cifra guarda a própria cópia da chave e a zera no fim (já é assim em
   `stream-cipher.ts`);
6. transação: `lockReport` → status (denunciante: `reporterCanReply(toPublicStatus(...))`; equipe: `isOpen`) → quantidade
   (denunciante: parâmetro; equipe: 50) → mensagem (mesma denúncia e autor certo) → `INSERT` (`scan_status = 'CLEAN'`,
   `ciphertext_hash`, `size_bytes` do resultado, `created_at` do `REPORTS_CLOCK` depois da trava) →
   `ATTACHMENT_UPLOADED`;
7. falha em 6 → `StorageService.delete(storageKey)` (melhor esforço) e o erro original; sucesso → remove o job de
   verificação (melhor esforço; o job é inofensivo se ficar).

Recusas de conteúdo, tamanho, quantidade, status e mensagem gravam `ATTACHMENT_REJECTED` (`REPORT`, id da denúncia,
`reason`) numa transação própria, antes da resposta de erro; a recusa em 6 grava depois do rollback.

**Rationale**: Vault e storage fora da transação (AGENTS.md); a linha só existe depois do objeto (backlog); a trava
serializa com transições e com envios concorrentes (quantidade conferida sob trava, como o teto das mensagens).

**Alternatives considered**: linha `PENDING` antes do objeto (o backlog pede a linha só depois do objeto e `CLEAN`);
gravar o objeto dentro da transação (storage lento segurando a trava da denúncia).

## R6. Limites (FR-002, FR-011, FR-022, FR-023; Q3, Q6)

**Decision**:

- Quantidade do denunciante: parâmetro `attachments.reporterMaxFiles` no catálogo (`unit: 'COUNT'`, 1 a 20,
  `edit: 'sla'`), padrão 5 por migration, lido pelo `SettingsService`. A unidade `COUNT` é nova no catálogo (acréscimo
  compatível; a tela de parâmetros do front precisa do rótulo).
- Tamanho: `MAX_ATTACHMENT_BYTES` (já existe; padrão 10 MiB) passa a ter teto de 25 MiB (`.max(26_214_400)`), porque
  precisa ser igual ao `client_max_body_size` do proxy e ao limite do multer, fixados na inicialização.
- Equipe: `STAFF_ATTACHMENT_CAP = 50` por denúncia (constante).
- Frequência do denunciante: guarda `ReporterAttachmentThrottleGuard` no molde da D90: HMAC de finalidade nova
  `throttle-report-attachment` sobre o id da denúncia, prefixo `reporter-attachments` no Redis, janela fixa;
  `REPORTER_ATTACHMENT_RATE_LIMIT_{REPORT,GLOBAL}_{LIMIT,WINDOW_SECONDS}` (padrão 10/900 e 30/60); 429
  `TOO_MANY_ATTACHMENTS` com `Retry-After`, sem trilha; sem Redis, 503.
- Simultâneos: `ATTACHMENT_INGEST_CONCURRENCY` (padrão 4, 1 a 32), R1.

**Rationale**: a quantidade é regra de negócio editável; o tamanho é limite de infraestrutura. Recusas não contam na
quantidade e podem ser repetidas sem fim; cada uma custa antivírus — daí o limite de frequência, terceira exceção
restrita à D15 (como D76 e D90).

**Alternatives considered**: os dois em `settings` (o proxy e o multer não acompanham mudança em tempo de execução);
quantidade por envio (o wizard envia um por requisição, PNEW-07).

## R7. Nome original (FR-006; Q4)

**Decision (Q4, decisão do usuário)**: o nome enviado pelo **denunciante** é descartado: não é guardado, cifrado nem
logado; o anexo recebe `reporter_seq` (1, 2, …) gravado com a denúncia travada (`max + 1` entre os anexos `REPORTER` da
denúncia, `UNIQUE (report_id, reporter_seq)`) e aparece como `anexo-<seq>.<ext do tipo detectado>`. O nome enviado pela
**equipe** passa por `sanitizeFileName(raw, ext)`: só o último segmento depois de `/` ou `\`, normalização NFC, sem
caracteres de controle (`\p{Cc}`), de formatação e direção (`\p{Cf}`, inclui U+202E) nem `"`; espaços colapsados;
extensão trocada pela do tipo real; até 255 caracteres (corta o radical, mantém a extensão); vazio → `anexo.<ext>`; é
cifrado (`attachments.original_name_enc:<id>`). No `Content-Disposition`, `filename="<ASCII com caracteres fora trocados
por _>"` e `filename*=UTF-8''<percent-encoded>` (RFC 6266/8187).

**Rationale**: o nome do arquivo do denunciante pode identificá-lo (nome de usuário, aparelho, padrão de nomes); a
equipe não é anônima e o nome dela ajuda a identificar o documento; trocar a extensão evita que um nome engane quem
baixa.

**Alternatives considered**: guardar o nome do denunciante cifrado (backlog original; recusado pelo usuário); N calculado
na leitura por `row_number` (muda se a ordem empatar; a coluna fica estável e conferida no banco).

## R8. Ids públicos, visibilidade e listas (FR-014, FR-016, FR-028; Q2)

**Decision**: id público do anexo = HMAC da finalidade nova `public-attachment-id` sobre o id interno, 22 caracteres
base64url (mesmo formato do `messagePublicId`, D87); o UUID v7 não sai na rota pública porque embute o instante. A
busca pelo `:attachmentId` público calcula o HMAC dos anexos visíveis da denúncia da credencial (no máximo 20 + 50) e
compara em tempo constante; id malformado (regex de 22 caracteres) → o mesmo 404. `messageId` de entrada do denunciante
= id público da mensagem (`messagePublicId`), conferido entre as mensagens `REPORTER` da denúncia; o da equipe = UUID de
mensagem `STAFF` da mesma denúncia.

Visíveis ao denunciante: `uploaded_by_type = 'REPORTER' OR message_id IS NOT NULL` (anexo da equipe só se ligado a
mensagem, que é sempre da equipe pela regra acima). Listas `{ items }` sem paginação, em ordem `created_at, id`, com teto
de 100 (soma dos tetos: 20 + 50; acima, 500 genérico como a linha do tempo da 011). Leituras das listas gravam a ação
nova `ATTACHMENTS_VIEWED` (`REPORT`; `{ count }`) antes da resposta, nos dois lados (o download grava
`ATTACHMENT_DOWNLOADED`).

**Rationale**: mesma razão da D87; listas separadas porque o portal valida `/me/report` e `/me/messages` com chaves
exatas e quebraria com campo novo.

**Alternatives considered**: anexos dentro das mensagens ou do detalhe (quebra o portal); `paginate()` (dezenas de itens
no máximo, e o portal quer a lista inteira).

## R9. Limpeza garantida e expurgo (FR-019 a FR-021)

**Decision**: fila nova `attachments` (`QUEUES.attachments`), job `attachment-orphan-check` com
`jobPayloadSchema({ storageKey: z.uuid() })`, `jobId = attachment-orphan:<storageKey>`, atraso
`ATTACHMENT_ORPHAN_CHECK_DELAY_SECONDS` (padrão 3.600), agendado com `addValidatedJob` **antes** do `put`. Processador
`AttachmentOrphanProcessor` (primeiro `WorkerHost` da API; roda no próprio processo da API, em toda instância, sem serviço de worker separado —
registrado na decisão) com `systemJob()`: sem linha com a chave → `StorageService.delete`
(idempotente). `AttachmentsService.deleteAllForReport(reportId)`: lê as chaves da denúncia e chama `deleteMany`
(o `DeleteObjects` do S3 não falha para chave inexistente); não decifra nada nem apaga linhas; exportado pelo
`AttachmentsModule` para o RET-02.

**Rationale**: só a chave aleatória vai para o Redis (não é dado de denúncia); a verificação cobre a queda do processo
entre o `put` e o commit, que o `catch` não cobre.

**Alternatives considered**: varredura periódica do bucket comparando com o banco (lista o bucket inteiro); tabela de
intenção de upload (mais uma tabela e outra transação); fila `maintenance` (o `WorkerHost` consumiria também os jobs
futuros de expurgo e rewrap).

## R10. Download e integridade (FR-015, FR-017, FR-018)

**Decision**: duas leituras do objeto, sem guardar em memória:

1. `resolve` (equipe) ou credencial (denunciante) → linha do anexo na denúncia (404 igual) → primeira leitura do objeto
   calculando o sha256 e o tamanho; diferente do `ciphertext_hash` (`timingSafeEqual`) ou objeto ausente →
   `ATTACHMENT_INTEGRITY_FAILED` (resultado `FAILURE`) e 500 genérico, antes de qualquer cabeçalho de conteúdo;
2. `ATTACHMENT_DOWNLOADED` gravado; segunda leitura canalizada para `createDecryptStream` dentro do `withReportKey` (o fluxo
   guarda a própria cópia da chave) e devolvida como `StreamableFile` com `Content-Type: application/octet-stream`,
   `Content-Disposition` (R7), `Content-Length = size_bytes`; `nosniff` (helmet) e `no-store` (interceptor). Falha de tag
   na segunda leitura (objeto trocado entre as duas) destrói a resposta e grava `ATTACHMENT_INTEGRITY_FAILED`.

Rota da equipe: `GET /api/admin/v1/reports/:id/attachments/:attachmentId/content` com `@Can(ReportsPolicy, 'readAny')`,
`resolve(user, id, 'reports.read', { content: true })` antes de tudo, depois `SELECT … WHERE id = :attachmentId AND
report_id = :id`.

**Rationale**: o STREAM v1 já recusa bloco adulterado antes de liberar texto, mas a falha só aparece no meio da resposta;
conferir o hash antes permite o 500 limpo pedido pelo backlog sem guardar o arquivo em memória. A rota aninhada mantém o
`resolve` antes de qualquer consulta (D59, D62).

**Alternatives considered**: guardar o cifrado em memória e conferir antes (10 MB por download sem teto); conferir só no
fim (o 500 viria depois do conteúdo); rota plana `/attachments/:id/content` (exige consultar o anexo antes do escopo).

## R11. Banco (FR-008, FR-009; princípio VI)

**Decision**: migration `AttachmentsIntake`:

- `uploaded_by_id uuid NULL` FK → `users`, `reporter_seq smallint NULL` e `original_name_enc` passando a aceitar nulo,
  com CHECK `attachment_uploader_consistency`: `REPORTER` ⇔ `uploaded_by_id` nulo, `reporter_seq` presente e
  `original_name_enc` nulo; `STAFF` ⇔ `uploaded_by_id` e `original_name_enc` presentes e `reporter_seq` nulo; `UNIQUE
(report_id, reporter_seq)`;
- CHECK `attachment_scan_clean` (`scan_status = 'CLEAN'`) e padrão `CLEAN`;
- CHECK `attachment_mime_allowed` (os 4 tipos), `attachment_size_max` (`size_bytes <= 26214400`),
  `attachment_hash_format` (`^[0-9a-f]{64}$`), `attachment_storage_key_format` (UUID);
- `UNIQUE (id, report_id)` em `messages` e FK composta `(message_id, report_id) → messages (id, report_id) ON DELETE
CASCADE` no lugar da FK simples (mensagem ligada é sempre da mesma denúncia);
- índice `(report_id, created_at)` no lugar de `(report_id)`;
- parâmetro `attachments.reporterMaxFiles = 5` em `settings` e CHECK `CHK_settings_attachments_range` (1 a 20).

**Rationale**: regras críticas também no banco; `migration:generate` sem diferença depois.

## R12. Front e OpenAPI

**Decision**: OpenAPI com `@ApiConsumes('multipart/form-data')` e corpo `{ file: binary, messageId?: string }`; respostas
de download como `application/octet-stream` binário. Divergências levadas ao front (relatório): caminho do download da
equipe, rotas de lista, códigos 413/415/422/503 (o mapa de erros do front só conhece 0, 400, 401, 403, 404, 409, 410 e
429), `client_max_body_size` do nginx (padrão 1 MB), unidade `COUNT` nos parâmetros, `canReply` como indicação de "aceita
anexo" (sem campo novo em `/me/report`).
