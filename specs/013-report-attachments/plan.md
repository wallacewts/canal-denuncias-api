# Implementation Plan: Anexos de evidência

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-28 | **Spec**:
[spec.md](spec.md)

**Input**: Feature specification from `specs/013-report-attachments/spec.md`

## Summary

ATT-01 a ATT-05 (ATT-03 confirmada, Q1) sobre o que as features 001, 002, 007, 010 e 012 entregaram
(`StorageService`, `createEncryptStream`/`createDecryptStream`, `DataKeyService.withReportKey`, `RecordCipher`,
`ReportAccessService`, `ReporterRoute`, `reporterCanReply`, `lockReport`, `messagePublicId`, `RedisThrottlerStorage`,
`jobPayloadSchema`/`addValidatedJob`, `toReporterDate`):

- **Pipeline único** (`AttachmentIngestService`): multer em memória com limite de leitura e teto de simultâneos →
  pré-checagem (status, quantidade, mensagem) → tipo pelo conteúdo (`file-type`; texto por regra) → ClamAV
  (`zINSTREAM`, cliente próprio, falha fechada) → metadados (`sharp` para imagens, `pdf-lib` reconstruindo só as
  páginas) → job de órfão → cifragem em fluxo com a DEK da denúncia e `put` no S3 com chave UUID v4 → transação com
  `lockReport`, reconferência e `INSERT` `CLEAN` → trilha; falha depois do `put` apaga o objeto.
- **Denunciante** envia (`POST /me/attachments`, limite por denúncia com HMAC e global), lista (`GET /me/attachments`) e
  baixa (`GET /me/attachments/:attachmentId/content`, id opaco por HMAC, só a data, anexos internos da equipe
  invisíveis).
- **Equipe** lista (`GET /reports/:id/attachments`) e baixa (`GET /reports/:id/attachments/:attachmentId/content`,
  `resolve` antes de tudo), com hash conferido antes de enviar e decifragem em fluxo; envia
  (`POST /reports/:id/attachments`).
- **Expurgo e órfãos**: `deleteAllForReport` idempotente exportado para o RET-02; job `attachment-orphan-check` na fila
  nova `attachments` (primeiro processador BullMQ da API).

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes — TypeORM 1.x, zod 4, `@nestjs/platform-express` (multer 2.5 em memória),
`@nestjs/authorization` 0.1.4, `@nestjs/swagger`, `@nestjs/bullmq`/`bullmq`, `ioredis`, `@aws-sdk/client-s3` e
`lib-storage`, `nestjs-pino`, `node:crypto` pelo `CryptoModule`, `node:net` (cliente do clamd). **Novas, em versão
exata**: `sharp` (imagens; binário pré-compilado `linuxmusl-x64`), `pdf-lib` 1.17.1 (PDF; plano B `@cantoo/pdf-lib`),
`file-type` 22.3.0 (hoje transitiva do `@nestjs/common`, passa a direta). Nenhum pacote oficial do Nest cobre remoção de
metadados nem antivírus (avaliados: `@nestjs/storage`, já descartado na D29; `ParseFilePipe`/`FileTypeValidator`, R1).

**Storage**: PostgreSQL 18 — `attachments` (migration `AttachmentsIntake`, R11), `messages` (UNIQUE composto),
`settings` (nova chave). SeaweedFS/S3 — objetos cifrados (STREAM v1). Redis — contadores do limite (prefixo
`reporter-attachments`) e fila `attachments`. Vault Transit só para a DEK da denúncia (fora da transação). ClamAV
(`clamd` na rede interna).

**Testing**: Vitest. Unitários (tipo e texto, nome higienizado, `sharp`/`pdf-lib` com amostras geradas no teste, cliente
clamd contra servidor falso, `Content-Disposition`, id público, limites e ambiente, metadata da trilha, catálogo de
parâmetros); e2e com Postgres, Vault (`vault: 'api'`), Redis e SeaweedFS reais, `clamd` falso
(`test/support/fake-clamd.ts`), sessões reais por perfil, acesso real do denunciante; suíte opcional contra o ClamAV real
(`CLAMAV_REAL=1`, profile `av`). Amostras: JPEG com GPS gerado pelo próprio `sharp` com `withExif`, PDF com autor e
revisão incremental gerado pelo `pdf-lib`, EICAR montado em memória no teste (não versionado), executável mínimo (cabeçalho
`MZ`/ELF).

**Target Platform**: container Linux (`node:26-alpine`, sem root), on-premise.

**Project Type**: web-service (API NestJS).

**Performance Goals**: arquivo de 10 MB aceito em até 10 s (SC-008); uma chamada ao Vault por envio e por download;
crescimento de memória abaixo de 4 × (3 × 10 MB + 100 MB de decodificação de imagem até 24 MP) = 520 MB (SC-006).

**Constraints**:

- Rotas públicas sem IP, user-agent, cookie ou cabeçalho em log, trilha ou banco; só `:attachmentId` (opaco) no caminho;
  nenhum horário nem id interno na resposta.
- Rotas administrativas por id: `resolve` antes de tudo, `authorize` depois (D59, D62).
- Arquivo nunca em claro em disco, log, trilha, Redis ou fila; nome só cifrado.
- Vault, antivírus e storage antes da transação; trilha na mesma transação; leituras auditadas antes da resposta.
- Nenhuma habilidade, perfil ou método de política novo.
- Stack de dev compartilhado: nada de parar/recriar containers (só subir o `clamav` se precisar), nunca `down -v`, uma
  suíte e2e por vez pela trava, commits pela trava de git com caminhos explícitos; ADR, `AGENTS.md` e backlogs relidos
  antes de cada edição pontual (outro agente edita em paralelo); no `openapi:export`, só as mudanças das rotas de anexo.

**Scale/Scope**: 3 rotas públicas, 3 administrativas, 1 migration, 1 fila e 1 processador, 3 dependências,
6 user stories.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] **I. Anonimato**: rotas públicas só com a credencial no cabeçalho; `:attachmentId` é o id opaco (HMAC), não o UUID
      v7; nada de IP, user-agent ou cookie; equipe só como `TEAM`; só datas; metadados que identificam (GPS, aparelho,
      autor) removidos antes de guardar; limite sem dado da pessoa (HMAC do id da denúncia e global). A trilha guarda o
      instante exato (D25). Nome do arquivo do denunciante descartado (`anexo-N.ext`, Q4).
- [x] **II. Minimização**: em claro só tipo, tamanho, hash, chave aleatória e ids; nome cifrado; varredura sem nome de
      assinatura; trilha só com ids, enums e inteiros; recusas não guardam nada no storage.
- [x] **III. Criptografia**: objeto com a DEK da denúncia (`createEncryptStream`, AAD `attachments.object:<id>`), nome com
      `RecordCipher.sealText` (AAD `attachments.original_name_enc:<id>`), id por `newRecordId()` antes; Vault antes da
      transação; nada de `createCipheriv` fora do `CryptoModule`; arquivo em claro só em memória durante o envio e o
      download.
- [x] **IV. Acesso**: `@Can` em toda rota administrativa (`readAny`, `treatAny`); `resolve` com escopo e conflito antes de
      qualquer consulta ao anexo (por isso a rota aninhada, divergência registrada); denunciante só a própria denúncia,
      anexos internos invisíveis.
- [x] **V. Auditoria**: `ATTACHMENT_UPLOADED` na transação; `ATTACHMENT_REJECTED`, `ATTACHMENT_DOWNLOADED`,
      `ATTACHMENTS_VIEWED` e `ATTACHMENT_INTEGRITY_FAILED` antes da resposta; nada altera `audit_logs`.
- [x] **VI. Banco**: CHECKs de autor, tipo, tamanho, hash, chave e varredura; FK composta mensagem-denúncia; CHECK do
      parâmetro; quantidade conferida sob trava; violação → 409.
- [x] **VII. Testes**: toda regra com teste escrito antes e falhando primeiro (FR-029), incluindo os quatro testes do
      backlog (GPS, `.exe` renomeado, EICAR, objeto sem o texto original).
- [x] **VIII. Qualidade**: três dependências novas justificadas (nenhum pacote oficial cobre), versões exatas, imagem sem
      root conferida com o `sharp` (Trivy); `openapi/` regenerado.
- [x] **IX. Simplicidade**: só o backlog (ATT-01 a ATT-05). Acréscimos: listas (sem elas o download não tem ids),
      id público opaco (exigência da D87 para não expor o instante), limite de frequência (**nova decisão sobre abuso**,
      restrita como D76 e D90), teto de simultâneos e job de órfão (exigidos por "sem estourar a memória" e "limpeza
      garantida"). Decisões no ADR antes do código (T001).

**Re-check após o design**: todos ✅. Duas exceções ao `paginate()` e o limite de frequência no Complexity Tracking.

## Decisões do usuário (2026-11-28)

- **Q1**: a ATT-03 (US6) entra. **Q2**: o denunciante vê só os anexos da equipe ligados a mensagem da equipe. **Q3**:
  quantidade em `settings` (5, de 1 a 20), tamanho no ambiente (10 MB, teto 25). **Q4**: anexos do denunciante sem o
  nome original (`anexo-N.ext`); os da equipe com o nome cifrado. **Q5**: anexo sozinho não muda o status. **Q6**: 10 a
  cada 15 min por denúncia, 30/min no total, 4 simultâneos (terceira exceção à D15).
- Correções do analyze aplicadas: H1 (`limitInputPixels` 24 MP, SC-006 reescrito, medição obrigatória na T021), M1
  (pré-checagem no FR-001), M2 (`ATTACHMENTS_VIEWED` na lista pública), M3 (anexo inexistente na denúncia do escopo:
  404 sem `ACCESS_DENIED`), M4 (memória do upload medida em teste obrigatório), M5 (T013 relendo o catálogo), L1
  (arquivo vazio), L2 (teste do teto 100), L4 (worker no processo da API na D100).

## Decisões novas (registrar no `docs/adr/README.md` na T001)

O ADR terminava em D91 no início desta feature; a D92 (CAT-05) e a D93 (CASE-09) foram registradas em paralelo, então
as decisões desta feature vão de D94 a D100 (decisão do usuário).

| #    | Tema                           | Decisão (resumo)                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D94  | Recebimento de anexos          | Um arquivo por requisição, multer em memória com limite de leitura (`MAX_ATTACHMENT_BYTES`, teto 25 MiB), sem disco; teto de processamentos simultâneos por instância (503 `ATTACHMENTS_BUSY`); ordem: pré-checagem → tipo → antivírus no original → metadados → cifra em fluxo → storage → linha `CLEAN` (R1, R5)                                                                                                                   |
| D95  | Tipo e metadados               | `file-type` com lista PDF/PNG/JPEG e texto UTF-8 sem byte nulo; `sharp` reencode com orientação aplicada e sem metadados; PDF reconstruído só com as páginas pelo `pdf-lib` (sem `/Info`, XMP, revisões, anotações, formulários, scripts e embutidos); PDF cifrado ou imagem não processável → 415 (R2, R3)                                                                                                                          |
| D96  | Antivírus                      | Cliente próprio do `clamd` (`zINSTREAM` sobre `node:net`), no próprio envio, antes de qualquer decodificador; infectado → 422; indisponível, lento ou resposta inesperada → 503 (falha fechada); testes com `clamd` falso e suíte opcional com o real (R4)                                                                                                                                                                           |
| D97  | Limites de anexos              | Quantidade do denunciante em `settings` (`attachments.reporterMaxFiles`, unidade nova `COUNT`, 1 a 20, padrão 5); tamanho no ambiente (proxy e multer); equipe 50 fixo; limite de frequência do denunciante por denúncia (HMAC `throttle-report-attachment`, 10/15 min) e global (30/min), 429 `TOO_MANY_ATTACHMENTS` sem trilha — terceira exceção restrita à D15 (R6)                                                              |
| D98  | Anexos para o denunciante      | Id público opaco (HMAC `public-attachment-id`, 22 caracteres), autor em código, só a data; nome do arquivo do denunciante descartado (`anexo-N.ext`, N por denúncia em `reporter_seq`), nome da equipe cifrado; vê os próprios e os da equipe ligados a mensagem da equipe (os demais são internos); listas `{ items }` sem paginação com teto 100 e `ATTACHMENTS_VIEWED`; nenhum campo novo em `/me/report` nem `/me/messages` (R8) |
| D99  | Download e integridade         | Rota da equipe aninhada na denúncia (`/reports/:id/attachments/:attachmentId/content`) para o `resolve` vir antes; hash do cifrado conferido numa primeira leitura antes de qualquer cabeçalho (500 + `ATTACHMENT_INTEGRITY_FAILED`); segunda leitura decifrada em fluxo; `application/octet-stream`, `attachment` com nome higienizado (RFC 6266/8187) (R7, R10)                                                                    |
| D100 | Limpeza e expurgo dos arquivos | Job `attachment-orphan-check` (só a chave do objeto) agendado antes do `put` na fila nova `attachments` (primeiro processador; roda no processo da API, em toda instância); sem fila, 503; `deleteAllForReport` idempotente, sem decifrar, exportado para o RET-02 (R9)                                                                                                                                                              |

## Project Structure

### Documentation (this feature)

```text
specs/013-report-attachments/
├── plan.md, research.md (R1–R12), data-model.md, quickstart.md
├── contracts/anexos-api.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/
├── config/env.schema.ts                          # MAX_ATTACHMENT_BYTES (teto), CLAMAV_TIMEOUT_MS, ATTACHMENT_INGEST_CONCURRENCY,
│                                                 # ATTACHMENT_ORPHAN_CHECK_DELAY_SECONDS, REPORTER_ATTACHMENT_RATE_LIMIT_*
├── infra/auth/hmac-keys.ts                       # + 'public-attachment-id', 'throttle-report-attachment'
├── infra/queue/queue.module.ts                   # + QUEUES.attachments
├── infra/antivirus/clamav.client.ts, antivirus.module.ts   # zINSTREAM, falha fechada
├── database/migrations/<ts>-AttachmentsIntake.ts
├── modules/audit/audit-action.enum.ts            # + ATTACHMENTS_VIEWED
├── modules/audit/audit-metadata.schemas.ts       # ATTACHMENT_* e ATTACHMENTS_VIEWED
├── modules/catalog/settings-catalog.ts           # + unidade COUNT, attachments.reporterMaxFiles
└── modules/attachments/
    ├── attachments.module.ts
    ├── entities/attachment.entity.ts             # uploadedById, CHECKs, índice, FK composta
    ├── attachments-policy.ts                     # ALLOWED_TYPES, STAFF_ATTACHMENT_CAP, LIST_CAP
    ├── content-type.ts                           # detecção pelo conteúdo + regra do texto
    ├── metadata-scrubber.ts                      # sharp / pdf-lib
    ├── file-name.ts                              # sanitizeFileName, contentDisposition
    ├── attachment-public-id.ts                   # HMAC public-attachment-id
    ├── ingest-slot.interceptor.ts, upload-errors.ts, upload-options.ts   # semáforo, multer → erros de domínio
    ├── reporter-attachment-rate-limits.ts, reporter-attachment-throttle.guard.ts, reporter-attachment-route.ts
    ├── attachment-ingest.service.ts              # pipeline único (ATT-01)
    ├── attachment-download.service.ts            # hash + decifragem em fluxo (ATT-04)
    ├── attachments.service.ts                    # listas, deleteAllForReport (ATT-05)
    ├── attachment-orphan.processor.ts            # WorkerHost da fila attachments
    ├── attachments.schemas.ts, attachments.responses.ts
    ├── reporter-attachments.controller.ts        # @PublicApi('me')
    └── staff-attachments.controller.ts           # @AdminApi('reports')

test/attachments/{reporter-upload,staff-download,reporter-download,staff-upload,cleanup,rate-limit,no-leak,
                  clamav-real}.e2e-spec.ts, support.ts, samples.ts
test/support/fake-clamd.ts, test/support/test-env.ts, test/support/factories.ts (createAttachment)
test/openapi/attachments-contract.e2e-spec.ts, test/conventions/* (multer sem disco; rota pública com :attachmentId)
openapi/public.json, openapi/admin.json, .env.example, docker-compose.dev.yml (CLAMAV_TIMEOUT_MS), Dockerfile (sharp)
docs/adr/README.md, docs/tarefas/{README,11-attachments,14-retention}.md, AGENTS.md, README.md
```

**Structure Decision**: projeto único; domínio em `src/modules/attachments/` (o módulo já existe com a entidade);
cliente do antivírus em `src/infra/antivirus/` (infraestrutura, como Vault e storage).

## Complexity Tracking

| Violation                                                                         | Why Needed                                                                                           | Simpler Alternative Rejected Because                                                              |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Listas de anexos (`/me/attachments`, `/reports/:id/attachments`) sem `paginate()` | No máximo 70 anexos por denúncia (20 + 50), teto 100; o portal e o BREP-05 mostram a lista inteira   | Paginação sem ganho para dezenas de itens e com mais estado no front                              |
| Limite de frequência no envio do denunciante (D15)                                | Recusas não contam na quantidade e podem ser repetidas; cada uma custa antivírus, cofre e storage    | Só a quantidade não impede repetição de arquivos recusados; teto de simultâneos não limita volume |
| Arquivo inteiro em memória durante o envio                                        | Remover metadados exige o arquivo completo e disco é proibido para dado em claro                     | Fluxo direto até o storage não permite limpar metadados antes de gravar                           |
| Três dependências novas (`sharp`, `pdf-lib`, `file-type`)                         | Remoção de metadados e tipo pelo conteúdo exigidos pelo backlog; nenhum pacote oficial do Nest cobre | Implementar parser de imagem/PDF próprio (mais risco que bibliotecas consolidadas)                |
