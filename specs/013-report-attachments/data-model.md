# Data Model: Anexos de evidência

Uma migration (`AttachmentsIntake`, R11). Depois dela, `migration:generate` deve continuar sem diferença (remover
duplicatas de enum geradas pelo TypeORM: `actor_type`, `scan_status`).

## `attachments` (existe) — muda

| Coluna              | Tipo                    | Regra                                                                                                                                                   |
| ------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | uuid (PK)               | `newRecordId()` antes da cifragem (AAD `attachments.object:<id>` e `attachments.original_name_enc:<id>`)                                                |
| `report_id`         | uuid FK → `reports`     | `ON DELETE CASCADE`; índice `(report_id, created_at)` (**novo**, substitui `(report_id)`)                                                               |
| `message_id`        | uuid, nulo              | FK composta `(message_id, report_id) → messages (id, report_id)` `ON DELETE CASCADE` (**nova**)                                                         |
| `uploaded_by_type`  | `actor_type`            | CHECK `attachment_uploader_type` (existe): `REPORTER` ou `STAFF`                                                                                        |
| `uploaded_by_id`    | uuid FK → `users`, nulo | **nova**; presente se, e somente se, `STAFF` (CHECK `attachment_uploader_consistency`)                                                                  |
| `reporter_seq`      | smallint, nulo          | **nova**; só `REPORTER`: 1, 2, … por denúncia (`max + 1` com a denúncia travada), `UNIQUE (report_id, reporter_seq)`; nome mostrado `anexo-<seq>.<ext>` |
| `storage_key`       | varchar, único          | `randomUUID()` (v4); CHECK `attachment_storage_key_format` (UUID) (**novo**)                                                                            |
| `original_name_enc` | bytea, **passa a nulo** | só `STAFF`: `RecordCipher.sealText` do nome higienizado; `REPORTER`: nulo, o nome enviado nunca é guardado (Q4)                                         |
| `mime_type`         | varchar(100)            | CHECK `attachment_mime_allowed`: `application/pdf`, `image/png`, `image/jpeg`, `text/plain` (**novo**)                                                  |
| `size_bytes`        | int                     | tamanho do conteúdo guardado (depois da remoção de metadados); CHECK `> 0` (existe) e `<= 26214400` (**novo**)                                          |
| `ciphertext_hash`   | varchar(64)             | sha256 hex do objeto cifrado; CHECK `attachment_hash_format` (**novo**)                                                                                 |
| `scan_status`       | `scan_status`           | padrão passa a `CLEAN`; CHECK `attachment_scan_clean` (**novo**): só arquivo limpo é gravado                                                            |
| `created_at`        | timestamptz             | `REPORTS_CLOCK` depois da trava (o denunciante só vê a data)                                                                                            |

CHECK `attachment_uploader_consistency` (**substitui** a regra só do tipo): `REPORTER` ⇔ `uploaded_by_id` nulo,
`reporter_seq` presente e `original_name_enc` nulo; `STAFF` ⇔ `uploaded_by_id` e `original_name_enc` presentes e
`reporter_seq` nulo.

Regras da aplicação (com a denúncia travada, `lockReport`):

- denunciante só envia se `reporterCanReply(toPublicStatus(status, outcome))`; equipe só se `isOpen(status)`; senão 409
  `REPORT_CLOSED`;
- no máximo `attachments.reporterMaxFiles` (padrão 5) anexos `REPORTER` e 50 anexos `STAFF` por denúncia; senão 409
  `ATTACHMENT_LIMIT_REACHED`;
- `message_id` do denunciante só de mensagem `REPORTER`; da equipe só de mensagem `STAFF`; senão 400
  `ATTACHMENT_MESSAGE_INVALID` (a FK composta garante a mesma denúncia);
- a linha só é gravada depois de o objeto existir no storage; anexos não são editados nem apagados pela API (somem com
  a denúncia).

Visíveis ao denunciante: `uploaded_by_type = 'REPORTER' OR message_id IS NOT NULL`.

## `messages` (existe) — muda

- `UNIQUE (id, report_id)` (**novo**, alvo da FK composta de `attachments`).

## `settings` (existe) — nova linha

| Chave                          | Unidade | Limites | Padrão | Quem edita                     |
| ------------------------------ | ------- | ------- | ------ | ------------------------------ |
| `attachments.reporterMaxFiles` | `COUNT` | 1 a 20  | 5      | `settings.sla` (Administrador) |

CHECK `CHK_settings_attachments_range` (`key NOT LIKE 'attachments.%' OR value BETWEEN 1 AND 20`). O catálogo
`settings-catalog.ts` ganha a unidade `COUNT`.

## Objeto no storage

- chave = `storage_key` (UUID v4 sem relação com a denúncia); corpo = STREAM v1 (D40) com AAD
  `attachments.object:<id do anexo>`; nenhum metadado S3 além do tamanho.
- existe só com linha correspondente ou com o job `attachment-orphan-check` agendado (R9).

## Job `attachment-orphan-check` (fila `attachments`)

| Campo        | Tipo | Regra                                                      |
| ------------ | ---- | ---------------------------------------------------------- |
| `storageKey` | uuid | única informação; `jobId = attachment-orphan:<storageKey>` |

## Trilha (catálogo existente + 1 ação)

| Ação                          | Recurso      | resourceId  | Metadata (strictObject)                                                                                         |
| ----------------------------- | ------------ | ----------- | --------------------------------------------------------------------------------------------------------------- |
| `ATTACHMENT_UPLOADED`         | `ATTACHMENT` | id do anexo | `{ reportId, messageId?, mimeType: enum(4), sizeBytes: int }`                                                   |
| `ATTACHMENT_REJECTED`         | `REPORT`     | id denúncia | `{ reason: enum(TOO_LARGE, TYPE_NOT_ALLOWED, INFECTED, EMPTY, LIMIT_REACHED, REPORT_CLOSED, INVALID_MESSAGE) }` |
| `ATTACHMENT_DOWNLOADED`       | `ATTACHMENT` | id do anexo | `{ reportId }`                                                                                                  |
| `ATTACHMENT_INTEGRITY_FAILED` | `ATTACHMENT` | id do anexo | `{ reportId }` (resultado `FAILURE`)                                                                            |
| `ATTACHMENTS_VIEWED` (nova)   | `REPORT`     | id denúncia | `{ count: int }`                                                                                                |

Ator sempre pelo contexto (D46): denunciante sem IP nem user-agent; equipe com a identidade da sessão.

## Projeções (contrato)

- **PublicAttachment**: `{ id (opaco), name (`anexo-N.ext` do denunciante; nome da equipe), mimeType, sizeBytes, author: 'REPORTER'|'TEAM', messageId (id público da
mensagem) | null, sentOn (AAAA-MM-DD) }`.
- **StaffAttachment**: `{ id (uuid), name (idem), mimeType, sizeBytes, uploadedBy: { type: 'REPORTER' } | { type: 'STAFF', user: { id,
name } }, messageId (uuid) | null, scanStatus: 'CLEAN', createdAt (ISO com fuso) }`.
