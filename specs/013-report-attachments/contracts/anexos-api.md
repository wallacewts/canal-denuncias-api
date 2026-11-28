# Contrato: anexos (ATT-01 a ATT-05)

Erros no formato `ApiError` (D56): `{ statusCode, error, message, requestId, code?, details? }`; nos 400 de validação,
`message` é a lista `{ path, code, message }`, sem valores recebidos (nunca o nome do arquivo). Toda resposta, inclusive
de erro e de download, `Cache-Control: no-store`. Os 5xx saem com a mensagem genérica e sem `code`, exceto
`ATTACHMENTS_BUSY` e `ANTIVIRUS_UNAVAILABLE`, que o front precisa distinguir.

## Envio (multipart, um arquivo por requisição)

`Content-Type: multipart/form-data`, partes aceitas: `file` (obrigatória, exatamente uma) e `messageId` (opcional). Parte
desconhecida, segundo arquivo ou corpo que não é multipart → 400. Nome do arquivo, extensão e `Content-Type` da parte são
ignorados para decidir o tipo.

Recusas comuns (na ordem em que são conferidas):

| Status | `code`                        | Quando                                                                   | Trilha                            |
| ------ | ----------------------------- | ------------------------------------------------------------------------ | --------------------------------- |
| 503    | `ATTACHMENTS_BUSY`            | teto de processamentos simultâneos; `Retry-After`; corpo não lido        | —                                 |
| 413    | `ATTACHMENT_TOO_LARGE`        | acima de `MAX_ATTACHMENT_BYTES` (padrão 10 MiB); `details: { maxBytes }` | `ATTACHMENT_REJECTED` `TOO_LARGE` |
| 400    | `ATTACHMENT_UPLOAD_INVALID`   | sem `file`, dois arquivos, parte extra ou corpo que não é multipart      | —                                 |
| 400    | (validação)                   | `messageId` fora do formato (lista `{ path, code, message }`)            | —                                 |
| 400    | `ATTACHMENT_EMPTY`            | arquivo de 0 byte                                                        | `EMPTY`                           |
| 409    | `REPORT_CLOSED`               | denúncia encerrada                                                       | `REPORT_CLOSED`                   |
| 409    | `ATTACHMENT_LIMIT_REACHED`    | quantidade máxima da denúncia; `details: { max }`                        | `LIMIT_REACHED`                   |
| 400    | `ATTACHMENT_MESSAGE_INVALID`  | `messageId` inexistente, de outra denúncia ou de outro autor             | `INVALID_MESSAGE`                 |
| 415    | `ATTACHMENT_TYPE_NOT_ALLOWED` | conteúdo fora de PDF/PNG/JPEG/TXT, PDF cifrado, imagem não processável   | `TYPE_NOT_ALLOWED`                |
| 422    | `ATTACHMENT_INFECTED`         | antivírus encontrou ameaça                                               | `INFECTED`                        |
| 503    | `ANTIVIRUS_UNAVAILABLE`       | antivírus fora do ar, lento ou com resposta inesperada (falha fechada)   | —                                 |
| 503    | (sem `code`)                  | cofre de chaves, storage ou fila indisponíveis                           | —                                 |

### `POST /api/public/v1/me/attachments`

Só com `Authorization: Bearer <credencial>` (feature 010). Guardas na ordem: credencial (401 `REPORTER_UNAUTHORIZED`;
sem Redis, 503) → limite (429 `TOO_MANY_ATTACHMENTS` com `Retry-After`, sem trilha) → vaga (503). `messageId`: id
público (22 caracteres) de uma mensagem do próprio denunciante. Quantidade: `attachments.reporterMaxFiles` (padrão 5)
anexos do denunciante por denúncia. Status: aceita enquanto `canReply` de `/me/report` for verdadeiro.

201 `PublicAttachment`.

```text
PublicAttachment = {
  id: string,                    // opaco e estável (22 caracteres base64url); não é o id interno
  name: string,                  // denunciante: `anexo-N.ext` (N por denúncia, extensão do tipo detectado; o nome
                                 // enviado nunca é guardado); equipe: nome original higienizado, extensão do tipo real
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg' | 'text/plain',
  sizeBytes: number,             // do arquivo guardado (sem metadados)
  author: 'REPORTER' | 'TEAM',   // rótulo "Equipe de apuração" no front
  messageId: string | null,      // id público da mensagem (o mesmo de /me/messages)
  sentOn: string                 // AAAA-MM-DD (America/Sao_Paulo), sem hora
}
```

### `POST /api/admin/v1/reports/:id/attachments` (ATT-03)

`@Can(ReportsPolicy, 'treatAny')`; `resolve` com `reports.treat` (404 igual; 410 expurgada); 403 sem `reports.treat` (DPO,
Administrador). `messageId`: UUID de mensagem da equipe da mesma denúncia (sem ele, anexo interno, invisível ao
denunciante). Teto: 50 anexos da equipe por denúncia. Sem limite de frequência (só o teto de simultâneos).

201 `StaffAttachment`.

## Listas

### `GET /api/public/v1/me/attachments`

200 `{ items: PublicAttachment[] }` em ordem de envio, sem paginação (teto 100): anexos do denunciante e anexos da
equipe ligados a uma mensagem da equipe. Grava `ATTACHMENTS_VIEWED` (ator denunciante, `{ count }`) antes da resposta.
Funciona com a denúncia encerrada.

### `GET /api/admin/v1/reports/:id/attachments`

`@Can(ReportsPolicy, 'readAny')` (inclui o DPO); `resolve` com `reports.read` e `content: true`. 200
`{ items: StaffAttachment[] }` em ordem de envio, sem paginação (teto 100). Grava `ATTACHMENTS_VIEWED`.

```text
StaffAttachment = {
  id: string,                                                       // UUID
  name: string,                                                     // mesma regra do PublicAttachment
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg' | 'text/plain',
  sizeBytes: number,
  uploadedBy: { type: 'REPORTER' } | { type: 'STAFF', user: { id: string, name: string } },
  messageId: string | null,                                         // UUID da mensagem
  scanStatus: 'CLEAN',                                              // só arquivos limpos são guardados
  createdAt: string                                                 // instante exato (ISO 8601 com fuso)
}
```

## Download

Cabeçalhos de sucesso (200): `Content-Type: application/octet-stream`, `Content-Disposition: attachment;
filename="<ASCII>"; filename*=UTF-8''<nome percent-encoded>`, `Content-Length`, `X-Content-Type-Options: nosniff`,
`Cache-Control: no-store`. O conteúdo é o arquivo guardado (sem metadados). `ATTACHMENT_DOWNLOADED` gravado antes do
conteúdo. Integridade divergente (hash do cifrado ou autenticação de bloco): 500 genérico e
`ATTACHMENT_INTEGRITY_FAILED`. O front baixa por `fetch` + `Blob` (CSP `connect-src 'self'`) e pode escolher o nome.

### `GET /api/public/v1/me/attachments/:attachmentId/content`

`:attachmentId` = id público (22 caracteres). Anexo de outra denúncia, interno da equipe, inexistente ou id malformado:
o mesmo 404 (sem `code`). 401/503 como as demais rotas do denunciante.

### `GET /api/admin/v1/reports/:id/attachments/:attachmentId/content`

**Diverge do backlog** (`GET /api/admin/v1/attachments/:id/content`): o escopo (`resolve` com `reports.read`, `content:
true`) roda antes de qualquer consulta ao anexo. Denúncia inexistente ou fora do escopo: o 404 do `resolve` (com
`ACCESS_DENIED`). Denúncia no escopo e anexo inexistente ou de outra denúncia: 404 (mensagem "Anexo não encontrado."), sem
`ACCESS_DENIED`.
`:attachmentId` que não é UUID: 400. 410 expurgada; 401 sem sessão; 403 sem `reports.read`.

## Interno (sem rota)

- `AttachmentsService.deleteAllForReport(reportId): Promise<void>` — apaga do storage todos os objetos da denúncia,
  idempotente, sem decifrar e sem apagar linhas (RET-02).
- Job `attachment-orphan-check` `{ storageKey }` na fila `attachments`.
