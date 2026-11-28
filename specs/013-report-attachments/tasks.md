---
description: 'Tarefas da feature 013: anexos de evidência (ATT-01 a ATT-05)'
---

# Tasks: Anexos de evidência

**Input**: Design documents from `specs/013-report-attachments/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R12), data-model.md, contracts/anexos-api.md, quickstart.md

**Tests**: obrigatórios para toda regra de anonimato, acesso, cifragem, auditoria, limites, antivírus e metadados
(princípio VII; FR-029): cada teste é escrito antes da implementação e falha primeiro. Testes de "não vazou" usam também
textos curtos (`XQZ`).

**Organization**: por user story. Ordem: US1 (denunciante envia; inclui o pipeline ATT-01) → US2 (equipe lista e baixa)
→ US3 (denunciante lista e baixa) → US4 (expurgo e órfãos) → US5 (limites do denunciante) → US6 (equipe envia).

**Restrições de todas as tarefas**: commit por fase ou história, pela trava de git e só com caminhos explícitos; nunca
`--no-verify`, push, `git stash`, `reset`, `checkout --` ou `restore` em arquivos alheios; ler antes de escrever e reler
`AGENTS.md`, ADR e backlogs logo antes de cada edição pontual (outro agente edita em paralelo); stack de dev compartilhado
(não parar nem recriar containers, só subir o `clamav` se precisar, nunca `down -v`, uma suíte e2e por vez pela trava);
e2e com `createTestApp({ vault: 'api' })`, sessões reais, acesso real do denunciante e `clamd` falso; limite com
prefixo próprio no Redis; rota administrativa por id com `resolve` antes de tudo e `authorize` depois; Vault, antivírus
e storage antes da transação; trilha na transação; arquivo e nome nunca em claro em disco, log, trilha, erro, Redis ou
fila; nenhuma habilidade, perfil ou método de política novo; no `openapi:export`, commitar só as mudanças das rotas de
anexo.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [x] T001 Reler `docs/adr/README.md` e registrar, depois da D93 (o hook de pre-commit realinha a tabela: reler o arquivo inteiro
      antes), com status "Decidido", as decisões D94 a D100 conforme o `plan.md` e as decisões do usuário (Q1 a Q6);
      edição pontual
- [x] T002 [P] `docs/tarefas/11-attachments.md` (rotas definitivas, códigos 409/413/415/422/429/503, listas, caminho
      aninhado do download da equipe, limites e onde ficam, visibilidade dos anexos da equipe, nota "feature 013"),
      `docs/tarefas/14-retention.md` (RET-02 usa `deleteAllForReport`) e `docs/tarefas/README.md` (tabela "Decisões
      tomadas" com as respostas do usuário; ponto em aberto 6 respondido para esta feature); edições pontuais
- [x] T003 Dependências em versão exata: `npm install --save-exact sharp pdf-lib@1.17.1 file-type@22.3.0` (pelo container
      `tools`); conferir `npm audit` e que o `sharp` traz o binário `linuxmusl-x64` sem compilar; `Dockerfile` (instalação
      com dependências opcionais da plataforma, imagem sem root) e `npm run build`; registrar a versão do `sharp` no ADR
      da T001

---

## Phase 2: Foundational (bloqueia todas as histórias)

- [x] T004 [P] Teste antes em `src/config/env.schema.spec.ts`: `MAX_ATTACHMENT_BYTES` com teto de 26.214.400;
      `CLAMAV_TIMEOUT_MS` (padrão 30.000, 1.000 a 120.000), `ATTACHMENT_INGEST_CONCURRENCY` (padrão 4, 1 a 32),
      `ATTACHMENT_ORPHAN_CHECK_DELAY_SECONDS` (padrão 3.600), `REPORTER_ATTACHMENT_RATE_LIMIT_*` (10/900, 30/60); recusa de
      zero e negativos
- [x] T005 [P] Teste antes em `src/modules/audit/audit-metadata.schemas.spec.ts` e `audit-action.enum.spec.ts`:
      `ATTACHMENT_UPLOADED` `{ reportId, messageId?, mimeType, sizeBytes }`, `ATTACHMENT_REJECTED` `{ reason }` (7 códigos),
      `ATTACHMENT_DOWNLOADED` e `ATTACHMENT_INTEGRITY_FAILED` `{ reportId }`, `ATTACHMENTS_VIEWED` `{ count }` aceitos;
      texto, nome de arquivo, campo a mais e negativos recusados
- [x] T006 [P] Teste antes em `src/modules/catalog/settings-catalog.spec.ts` (ou o existente): unidade `COUNT`,
      `attachments.reporterMaxFiles` de 1 a 20, editada com `settings.sla`; e em `src/infra/auth/hmac-keys.spec.ts`: as
      finalidades `public-attachment-id` e `throttle-report-attachment` têm chaves distintas
- [x] T007 [P] Teste antes `src/modules/attachments/content-type.spec.ts`: PDF, PNG, JPEG reconhecidos pelos bytes com
      qualquer nome; texto UTF-8 aceito; UTF-8 inválido, byte nulo, ZIP, executável PE/ELF, GIF, SVG → recusa
      `TYPE_NOT_ALLOWED`; 0 byte → `EMPTY`
- [x] T008 [P] Teste antes `src/modules/attachments/file-name.spec.ts`: caminho Windows/Unix reduzido ao nome, controle e
      U+202E removidos, NFC, extensão trocada pela do tipo real, corte em 255 mantendo a extensão, vazio → `anexo.<ext>`;
      `reporterFileName(seq, ext)` → `anexo-<seq>.<ext>`; `contentDisposition()` com `filename` ASCII e `filename*` UTF-8 percent-encoded, sem aspas nem quebra de linha
- [x] T009 [P] Teste antes `src/modules/attachments/metadata-scrubber.spec.ts` com amostras geradas no teste
      (`test/attachments/samples.ts` ou helpers locais): JPEG com EXIF/GPS/orientação → saída sem `exif`, `xmp`, `iptc`,
      `icc`, sem as coordenadas e com a orientação aplicada; PNG com chunk de texto → sem o texto; bytes depois do fim da
      imagem somem; imagem acima de 24 MP (`limitInputPixels`) → `TYPE_NOT_ALLOWED`; PDF com `/Author`, `/Producer`, XMP, revisão
      incremental com autor antigo, anotação com `/T`, JavaScript e arquivo embutido → saída sem nenhum deles, mesmo
      número de páginas; PDF cifrado ou corrompido → `TYPE_NOT_ALLOWED`; tipo da saída conferido de novo
- [x] T010 [P] Teste antes `src/infra/antivirus/clamav.client.spec.ts` contra `test/support/fake-clamd.ts` (servidor TCP
      local criado no teste): blocos `zINSTREAM` com tamanho big-endian e bloco final zero; `OK` → limpo; `FOUND` →
      infectado (sem expor a assinatura); conexão recusada, fechada no meio, erro de tamanho, resposta desconhecida e
      silêncio acima do tempo → `AntivirusUnavailableError`
- [x] T011 [P] Teste antes `src/modules/attachments/attachment-public-id.spec.ts`: determinístico, 22 caracteres
      base64url, diferente do UUID, sem prefixo comum previsível entre ids do mesmo milissegundo, muda com a chave
- [x] T012 `src/config/env.schema.ts` e `.env.example` (depois de T004); `docker-compose.dev.yml` só com
      `CLAMAV_TIMEOUT_MS` no ambiente comum (sem recriar containers agora); `test/support/test-env.ts` apontando
      `CLAMAV_HOST`/`CLAMAV_PORT` para o `clamd` falso e números folgados de limite
- [x] T013 `src/modules/audit/audit-action.enum.ts` (+ `ATTACHMENTS_VIEWED`) e `audit-metadata.schemas.ts` (depois de
      T005); `src/modules/catalog/settings-catalog.ts` (unidade `COUNT`, chave nova) e `src/infra/auth/hmac-keys.ts`
      (finalidades novas) (depois de T006)
- [x] T014 Migration `src/database/migrations/<ts>-AttachmentsIntake.ts` (R11, data-model) com `down()` funcional, e
      `src/modules/attachments/entities/attachment.entity.ts` (`uploadedById` com `Relation<User>`, `reporterSeq`,
      `originalNameEnc` nulo, CHECKs, `UNIQUE (report_id, reporter_seq)`, índice, FK composta; `messages` com `@Unique(['id','reportId'])` na entidade `Message`); remover duplicatas de enum geradas;
      `npm run dev:migrate`; `migration:generate` sem diferença; teste e2e em `test/attachments/schema.e2e-spec.ts`:
      CHECKs recusam autor inconsistente (denunciante com nome ou sem número, equipe sem nome ou com número), número
      repetido na denúncia, tipo fora da lista, `PENDING`, hash malformado, mensagem de outra denúncia
      (FK composta) e parâmetro fora de 1 a 20
- [x] T015 [P] `src/modules/attachments/content-type.ts`, `file-name.ts`, `attachment-public-id.ts`, `attachments-policy.ts`
      (`ALLOWED_TYPES`, `STAFF_ATTACHMENT_CAP = 50`, `LIST_CAP = 100`) (depois de T007, T008, T011)
- [x] T016 [P] `src/modules/attachments/metadata-scrubber.ts` (R3) (depois de T009)
- [x] T017 [P] `src/infra/antivirus/clamav.client.ts` e `antivirus.module.ts` (R4, `CLAMAV_TIMEOUT_MS`) e
      `test/support/fake-clamd.ts` reutilizável pelos e2e (modos limpo, EICAR, mudo, erro, recusa) (depois de T010)
- [x] T018 `src/infra/queue/queue.module.ts` (+ `QUEUES.attachments`) e `test/support/factories.ts` (`createAttachment`:
      objeto cifrado de verdade no storage e linha coerente, por autor, com ou sem mensagem)

**Checkpoint**: blocos puros testados, banco e configuração prontos.

---

## Phase 3: User Story 1 - O denunciante envia um anexo (P1) 🎯 MVP

**Goal**: pipeline ATT-01 completo e `POST /api/public/v1/me/attachments` (ATT-02).

**Independent Test**: spec, US1.

- [x] T019 [P] [US1] E2e `test/attachments/reporter-upload.e2e-spec.ts` (escrito antes, falhando): foto com GPS → 201 no
      formato `PublicAttachment` (chaves exatas, só a data, id opaco, `messageId: null`, `name: 'anexo-1.jpg'`; o segundo
      `anexo-2.<ext>`), `original_name_enc` nulo e o nome enviado ausente do banco inteiro, do Redis e dos logs, objeto no
      storage cifrado sem os bytes originais, decifrado sem GPS (backlog); PDF com autor → sem autor; texto → `text/plain`; `.exe`
      renomeado para `.pdf` e com `Content-Type: application/pdf` → 415 e nada no storage (backlog); EICAR com o `clamd`
      falso → 422 e nada no storage (backlog); `clamd` fora/mudo → 503 `ANTIVIRUS_UNAVAILABLE` e nada gravado; 11 MiB →
      413 com leitura interrompida; sexto arquivo → 409 `ATTACHMENT_LIMIT_REACHED` (parâmetro lido do `SettingsService`);
      denúncia `CONCLUDED`/`INVALID`/`ARCHIVED` → 409 `REPORT_CLOSED`; `AWAITING_REPORTER` aceita e não muda o status
      (Q5); `messageId` da própria mensagem → ligado; de mensagem da equipe, de outra denúncia ou inexistente → 400
      `ATTACHMENT_MESSAGE_INVALID`; sem arquivo, dois arquivos, parte extra, corpo JSON → 400 sem eco; arquivo vazio →
      400 `ATTACHMENT_EMPTY`; sem credencial → 401; Vault fora → 503 e nada gravado; `ATTACHMENT_UPLOADED` e
      `ATTACHMENT_REJECTED` com ator `REPORTER`, IP e user-agent nulos e `reason` certo; `Cache-Control: no-store` em
      todas as respostas, inclusive de erro
- [x] T020 [P] [US1] E2e `test/attachments/ingest-failures.e2e-spec.ts`: falha forçada na transação depois do `put`
      (trilha ou banco) → objeto apagado; falha também no `delete` → o job `attachment-orphan-check` está agendado com só a
      `storageKey`; fila indisponível → 503 antes do `put`; dois envios simultâneos com uma vaga → um 201 e um 409, e só
      um objeto no storage; envio simultâneo a `→ CONCLUDED` → coerente (20 repetições); nenhum arquivo novo em
      `os.tmpdir()` nem no diretório de trabalho durante os envios
- [x] T021 [P] [US1] Teste obrigatório de memória do envio `test/attachments/upload-memory.e2e-spec.ts` (H1, M4,
      SC-006): 4 envios simultâneos de JPEG de 24 MP perto de 10 MB com o `clamd` falso; crescimento do RSS abaixo de
      520 MB; quinto envio simultâneo → 503 `ATTACHMENTS_BUSY`; imagem de 25 MP → 415
- [x] T022 [US1] `src/modules/attachments/upload-options.ts` (multer `memoryStorage`, limites, `defParamCharset`),
      `upload-errors.ts` (mapeia erros do multer e do pipeline para `DomainError` com os códigos do contrato e grava
      `ATTACHMENT_REJECTED` quando couber) e `ingest-slot.interceptor.ts` (semáforo, 503 `ATTACHMENTS_BUSY`)
- [x] T023 [US1] `src/modules/attachments/attachment-ingest.service.ts` (R5): pré-checagem, tipo, antivírus, metadados,
      nome, job de órfão, um `withReportKey` com `sealText` do nome e `createEncryptStream` → `StorageService.put`,
      transação com `lockReport`, reconferência de status/quantidade/mensagem, `INSERT` `CLEAN` com `created_at` depois da
      trava, `ATTACHMENT_UPLOADED`; limpeza do objeto em falha; buffers zerados no fim
- [x] T024 [US1] `src/modules/attachments/attachments.schemas.ts` (`messageId` público opcional, 22 caracteres),
      `attachments.responses.ts` (`publicAttachmentSchema`, `staffAttachmentSchema`, listas) e
      `reporter-attachments.controller.ts` com `@Post('attachments')` (`@PublicApi('me')`, `ReporterRoute()` por ora,
      `IngestSlotInterceptor` antes do `FileInterceptor`, `@ApiConsumes('multipart/form-data')`, `@ApiErrors` do
      contrato); `attachments.module.ts` importando `PublicTrackingModule`, `MessagesModule` (ou só o `messagePublicId`),
      `CryptoModule`, `StorageModule`, `AntivirusModule`, `CatalogModule`, fila; `npm run openapi:export`

**Checkpoint**: o denunciante envia anexos com todas as recusas do backlog.

---

## Phase 4: User Story 2 - A equipe vê e baixa os anexos (P1) 🎯 MVP

**Goal**: `GET /api/admin/v1/reports/:id/attachments` e `GET /api/admin/v1/reports/:id/attachments/:attachmentId/content`.

**Independent Test**: spec, US2.

- [x] T025 [P] [US2] E2e `test/attachments/staff-download.e2e-spec.ts` (antes, falhando): Gestora, Analista atribuída e
      DPO listam (ordem, `StaffAttachment` com `uploadedBy`, `scanStatus: 'CLEAN'`, instante exato, nome decifrado) com
      `ATTACHMENTS_VIEWED` antes da resposta; baixam com conteúdo igual ao guardado, tipo `octet-stream`, `Content-Disposition` com o nome (`anexo-N.ext` do denunciante), `nosniff`,
      `no-store`, `Content-Length`, e `ATTACHMENT_DOWNLOADED` antes do conteúdo; denúncia inexistente, Analista não
      atribuída e pessoa bloqueada → o mesmo 404 com `ACCESS_DENIED` (inexistente e fora do escopo indistinguíveis);
      denúncia no escopo com anexo inexistente ou de outra denúncia → 404 com o mesmo corpo e sem `ACCESS_DENIED` (M3);
      `:attachmentId` que não é UUID → 400; mais de 100 anexos na denúncia (inseridos direto no banco) → 500 genérico
      na lista (L2); expurgada → 410; sem sessão → 401; objeto adulterado, truncado e trocado por outro
      anexo → 500 genérico, nenhum byte de conteúdo, `ATTACHMENT_INTEGRITY_FAILED`; `Cache-Control: no-store` nos erros
- [x] T026 [P] [US2] Teste de memória em `test/attachments/download-memory.e2e-spec.ts`: 8 downloads simultâneos de
      arquivos de 10 MiB; o RSS não cresce acima de um teto fixo (fluxo, sem guardar o arquivo inteiro)
- [x] T027 [US2] `src/modules/attachments/attachment-download.service.ts` (R10: primeira leitura com sha256 e tamanho,
      trilha de falha, `ATTACHMENT_DOWNLOADED`, segunda leitura com `createDecryptStream` no `withReportKey`, destruição da
      resposta e trilha em falha tardia) e `attachments.service.ts` (lista da equipe: `anexo-N.ext` do denunciante e nomes
      da equipe decifrados numa chamada ao Vault, teto 100)
- [x] T028 [US2] `src/modules/attachments/staff-attachments.controller.ts` (`@AdminApi('reports')`): `@Get(':id/attachments')`
      e `@Get(':id/attachments/:attachmentId/content')` com `@Can(ReportsPolicy, 'readAny')`, `resolve` com `reports.read` e `content: true` antes de tudo, `StreamableFile` com os cabeçalhos; `npm run openapi:export`

**Checkpoint**: a equipe examina as evidências dentro do escopo, com auditoria.

---

## Phase 5: User Story 3 - O denunciante vê e baixa os anexos (P2)

**Goal**: `GET /api/public/v1/me/attachments` e `GET /api/public/v1/me/attachments/:attachmentId/content`.

**Independent Test**: spec, US3.

- [x] T029 [P] [US3] E2e `test/attachments/reporter-download.e2e-spec.ts` (antes, falhando): lista com os anexos do
      denunciante e os da equipe ligados a mensagem da equipe (por fábrica), sem os internos; chaves exatas de
      `PublicAttachment`; nenhum horário (nenhum `T` de data-hora, fuso ou UUID no corpo), nome de pessoa, id interno nem
      `scanStatus`; ids estáveis em duas leituras e iguais ao do envio; `messageId` igual ao id público da conversa;
      `ATTACHMENTS_VIEWED` com ator `REPORTER` sem IP; download dos próprios com os cabeçalhos da US2 e
      `ATTACHMENT_DOWNLOADED` sem IP; anexo de outra denúncia, interno, inexistente e id malformado → o mesmo 404 (corpo
      igual); denúncia encerrada lista e baixa; integridade adulterada → 500 e trilha; mais de 100 visíveis → 500 (L2); `no-store` em tudo
- [x] T030 [US3] `attachments.service.ts` (lista pública com visibilidade R8, `toReporterDate`, id público, `messageId`
      público) e busca por id público em tempo constante; `reporter-attachments.controller.ts` com `@Get('attachments')` e
      `@Get('attachments/:attachmentId/content')` (`ReporterRoute()`, `:attachmentId` com schema de 22 caracteres e 404 no
      malformado); `npm run openapi:export`

---

## Phase 6: User Story 4 - Expurgo e órfãos (P2)

**Goal**: `deleteAllForReport` (ATT-05) e o processador de órfãos.

**Independent Test**: spec, US4.

- [x] T031 [P] [US4] E2e `test/attachments/cleanup.e2e-spec.ts` (antes, falhando): `deleteAllForReport` apaga todos os
      objetos da denúncia e nenhum de outra; segunda chamada e chamada com objetos já apagados terminam sem erro; funciona
      com `wrapped_dek` nulo (sem Vault: espião no `KEY_SERVICE`); as linhas continuam; o processador, chamado com a chave
      de um objeto sem linha, apaga o objeto, e com a chave de um objeto com linha, não apaga; o job no Redis só tem
      `storageKey`; trilha do processador com ator de sistema, se gravar
- [x] T032 [US4] `attachments.service.ts` (`deleteAllForReport`) exportado pelo `AttachmentsModule`;
      `attachment-orphan.processor.ts` (`WorkerHost` da fila `attachments`, `systemJob()`); conferir que o worker não
      atrapalha os outros testes (fila com prefixo de teste ou processador desligável no `createTestApp`)

---

## Phase 7: User Story 5 - Limites do denunciante (P2)

**Goal**: limite de frequência por denúncia e global; teto de simultâneos.

**Independent Test**: spec, US5.

- [x] T033 [P] [US5] Teste antes `src/modules/attachments/reporter-attachment-rate-limits.spec.ts` (leitura do ambiente) e
      e2e `test/attachments/rate-limit.e2e-spec.ts` com prefixo e números próprios: acima do limite por denúncia → 429
      `TOO_MANY_ATTACHMENTS` com `Retry-After`, sem antivírus (contador do `clamd` falso), sem Vault (espião), sem
      storage, sem trilha; outra denúncia não afetada; global → 429 para todas; chaves do Redis só `report:<hex>` e
      `global`; sem credencial → 401 sem contar; Redis fora → 503; teto de simultâneos ocupado (`clamd` falso mudo) → 503
      `ATTACHMENTS_BUSY` com `Retry-After` sem ler o corpo; `no-store` no 429 e no 503; limpeza só das próprias chaves
- [x] T034 [US5] `reporter-attachment-rate-limits.ts`, `reporter-attachment-throttle.guard.ts` (molde da D90,
      `RedisThrottlerStorage`, HMAC `throttle-report-attachment`) e `reporter-attachment-route.ts`
      (`ReporterAttachmentRoute()` = credencial + limite na ordem certa + `@ApiErrors` do 429); o `@Post('attachments')`
      passa a usá-lo; `npm run openapi:export`

---

## Phase 8: User Story 6 - A equipe anexa um arquivo (P3)

**Goal**: `POST /api/admin/v1/reports/:id/attachments` (ATT-03).

**Independent Test**: spec, US6.

- [x] T035 [P] [US6] E2e `test/attachments/staff-upload.e2e-spec.ts` (antes, falhando): Gestora e Analista atribuída →
      201 `StaffAttachment` com `uploadedBy` da pessoa e `ATTACHMENT_UPLOADED` com ator `STAFF`; com `messageId` de
      mensagem da equipe → visível ao denunciante (lista pública); sem `messageId` → invisível; `messageId` de mensagem do
      denunciante → 400; DPO e Administrador sem perfil → 403; Analista não atribuída e bloqueada → 404; expurgada → 410;
      encerrada → 409 `REPORT_CLOSED`; 51º anexo da equipe → 409; mesmas recusas de conteúdo da US1; sem limite de
      frequência (21 envios seguidos aceitos até o teto)
- [x] T036 [US6] `@Post(':id/attachments')` no `staff-attachments.controller.ts` com `@Can(ReportsPolicy, 'treatAny')`,
      `resolve` com `reports.treat`, `authorize`, `IngestSlotInterceptor` + `FileInterceptor`; o serviço de ingestão aceita
      o autor `STAFF` (pessoa, `isOpen`, teto 50, mensagem `STAFF`, nome higienizado e cifrado); `npm run openapi:export`

---

## Phase 9: Polish

- [x] T037 [P] E2e `test/attachments/no-leak.e2e-spec.ts`: nome e conteúdo com marcadores (longos e `XQZ`) em todas as
      rotas, em sucesso e em erro forçado (400, 409, 413, 415, 422, 429, 503, Vault fora); nada em logs capturados,
      `audit_logs.metadata`, corpos de erro, chaves e jobs do Redis, colunas em claro e objetos do storage; nenhum IP ou
      user-agent na trilha das rotas públicas; nenhum arquivo em disco
- [x] T038 [P] Contrato `test/openapi/attachments-contract.e2e-spec.ts`: respostas reais das rotas validadas pelo schema
      publicado; `PublicAttachment` com exatamente as chaves do contrato; corpo multipart documentado
- [x] T039 [P] Convenções (`test/conventions/*`): rotas públicas novas só com `:attachmentId` e fora de
      `PUBLIC_CACHE_ALLOWED`; administrativas com `@Can`, fora de `ANYONE_ALLOWED`; `policy-abilities` sem método novo;
      nenhum `FileInterceptor`/multer com `dest` ou `diskStorage` em `src/`
- [x] T040 [P] E2e opcional `test/attachments/clamav-real.e2e-spec.ts` (só com `CLAMAV_REAL=1`): EICAR recusado e PDF
      limpo aceito contra o ClamAV real do profile `av`; medição do SC-008 (10 MB em até 10 s) registrada na validação final
- [x] T041 [P] `AGENTS.md` e `README.md` (anexos: pipeline e ordem, multer só em memória, `clamd` com falha fechada,
      `sharp`/`pdf-lib`, id público opaco, visibilidade, rota aninhada do download, limites e onde ficam,
      `REPORTER_ATTACHMENT_RATE_LIMIT_*`, `deleteAllForReport`, job de órfão, testes com `clamd` falso); edições pontuais
- [x] T042 [P] `docs/tarefas/11-attachments.md`: critérios marcados e nota do que fica (RET-02 chama
      `deleteAllForReport`; health do ClamAV com a HLT); edição pontual
- [x] T043 Validação final: lint, typecheck, test, test:e2e (uma suíte por vez, pela trava), test:timing (isolado, pela
      trava), build, imagem Docker com `sharp` sem root e Trivy, cobertura ≥ 80% em `src/modules/attachments` e
      `src/infra/antivirus` (limiar no `vitest.config.coverage.ts`), `migration:generate` sem diferença, `openapi/` sem
      divergência (só as rotas de anexo no commit)

## Dependencies

- Setup → Foundational → US1. US2 e US3 dependem da T023/T024 (pipeline e módulo) e da T018 (fábrica); US3 reaproveita
  o serviço de download da T027. US4 depende da T018 e da T023 (job agendado). US5 depende da T024. US6 depende da T023
  e da T028 (controller administrativo). Polish por último.
- Paralelos: T002 ∥ T003; T004 a T011 entre si; T015 ∥ T016 ∥ T017; testes de cada story entre si. E2e sempre um por vez
  no stack compartilhado, pela trava.

## Implementation Strategy

MVP de produção = Setup, Foundational, US1 e US2 (o denunciante entrega a prova, a equipe examina). US3, US4 e US5
completam o marco Produção (RET-02 depende da US4). Ao fim, o front faz PNEW-07, PTRK-03 e
BREP-05 contra o contrato (`contracts/anexos-api.md`), ajusta o `client_max_body_size` do nginx e mapeia 413, 415, 422 e 503.
