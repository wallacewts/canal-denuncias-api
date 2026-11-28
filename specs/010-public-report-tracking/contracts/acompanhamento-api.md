# Contrato: acompanhamento público (PUB-01 a PUB-04)

Área pública: sem cookie lido ou emitido, sem parâmetro de caminho nem query, nenhum IP, user-agent, cabeçalho ou corpo
registrado. Toda resposta `Cache-Control: no-store`. Erros no formato `ApiError` (D56):
`{ statusCode, error, message, requestId, code?, details? }`, com `message` como lista de `{ path, code, message }` nos
400 de validação, nunca com valores recebidos.

## `POST /api/public/v1/tracking/sessions` (PUB-01)

**Corpo** (`strictObject`; campo a mais → 400):

```text
{ protocol: string,    // 1–40 caracteres, não só espaços, como digitado (normalizado no servidor)
  accessKey: string }  // 1–80 caracteres, não só espaços, como digitada (forma canônica no servidor)
```

Normalização: protocolo em maiúsculas, sem espaços e hífens, reformatado para `DV-XXXXX-XXXXX` quando tiver `DV` + 10
caracteres; chave em maiúsculas, sem hífens nem espaços (D67). Caracteres ambíguos não são trocados.

**200**:

```json
{ "token": "q3V9yJ1x…(43 caracteres base64url)", "expiresAt": "2026-11-28T14:15:00.000Z" }
```

- `token`: credencial opaca (256 bits, `^[A-Za-z0-9_-]{43}$`), válida por 15 minutos, sem renovação, só desta denúncia
  (D74). Não carrega nenhuma informação; o portal guarda só em memória (D39).
- `expiresAt`: ISO 8601 em UTC, fim da validade. Nenhum outro campo. Passa no `toAccessGrant` do portal.

**Erros**:

| Status | Quando                                                                                          | Corpo                                                                     |
| ------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 400    | corpo não é objeto, campo a mais ou ausente, tipo errado, vazio, só espaços ou acima do tamanho | lista `{ path, code, message }`, sem valores                              |
| 401    | protocolo inexistente, fora do formato, chave errada ou denúncia expurgada (sempre igual)       | `code: "INVALID_CREDENTIALS"`, `message: "Protocolo ou chave inválidos."` |
| 429    | limite por protocolo (10/15 min) ou global (60/min), igual para protocolo existente ou não      | `code: "TOO_MANY_ATTEMPTS"`, cabeçalho `Retry-After` (segundos)           |
| 500    | falha ao gravar a trilha                                                                        | genérico, com `requestId`; nenhuma credencial                             |
| 503    | Redis indisponível (limite ou gravação da credencial)                                           | genérico (todo 5xx sai sem `code`)                                        |

Toda resposta, de sucesso ou de erro (inclusive 401 da guarda, 429 e 503 que nascem antes da rota), sai com
`Cache-Control: no-store` e `Pragma: no-cache` (D64).

Em todo 401: mesmo corpo (só o `requestId` muda: ele vem em toda resposta de erro, como o `ApiError` exige), mesmos
cabeçalhos (exceto `Date` e o identificador da requisição), mesmo
trabalho (D75). **Trilha**: `REPORTER_ACCESS_GRANTED` (`REPORT`, id) no sucesso; `REPORTER_ACCESS_DENIED` (sem id) em
todo 401; nada no 400 e no 429. Ator `REPORTER`, IP e UA nulos, sem metadata.

## Guarda do denunciante (PUB-02)

Rotas: `GET /api/public/v1/me/report` e `DELETE /api/public/v1/tracking/sessions/current` (e as futuras `/me/*`).
Esquema OpenAPI `reporter` (`http`, `bearer`, `bearerFormat: opaque`).

- Cabeçalho obrigatório `Authorization: Bearer <token>`. Cookie ignorado.
- 401 genérico, igual em todos os casos (`code: "REPORTER_UNAUTHORIZED"`, `message: "Acesso não autorizado."`): sem
  cabeçalho, outro esquema, token fora do formato, desconhecido, expirado, encerrado, denúncia inexistente ou expurgada.
- 503 genérico (sem `code`) com Redis indisponível.
- A credencial não abre nenhuma rota `/api/admin/*` (401 como sem identidade); a sessão da equipe não abre esta guarda.

## `GET /api/public/v1/me/report` (PUB-03)

**200**:

```json
{
  "status": "AWAITING_REPORTER",
  "outcome": null,
  "replyDeadline": "2026-12-05",
  "category": { "code": "DATA_LEAK", "name": "Vazamento de dados" },
  "receivedOn": "2026-11-18",
  "timeline": [
    { "on": "2026-11-18", "status": "RECEIVED" },
    { "on": "2026-11-20", "status": "IN_REVIEW" },
    { "on": "2026-11-25", "status": "AWAITING_REPORTER" }
  ],
  "canReply": true
}
```

- `status`: `RECEIVED` | `IN_REVIEW` | `AWAITING_REPORTER` | `CLOSED` | `CONCLUDED` (mapeamento em
  [data-model.md](../data-model.md), D77; `ARCHIVED` sem desfecho → `CLOSED`).
- `outcome`: `SUBSTANTIATED` | `PARTIALLY_SUBSTANTIATED` | `UNSUBSTANTIATED` só em `CONCLUDED`; senão `null`.
- `replyDeadline`: `AAAA-MM-DD` só em `AWAITING_REPORTER`; senão `null`.
- `receivedOn`, `timeline[].on`: `AAAA-MM-DD` em `America/Sao_Paulo` (D69). Nenhum horário na resposta.
- `timeline`: cronológica, sem status público repetido em sequência, ao menos uma entrada.
- `canReply`: `true` em `RECEIVED`, `IN_REVIEW`, `AWAITING_REPORTER`; `false` em `CLOSED`, `CONCLUDED`.
- Exatamente essas chaves. Nunca relato, protocolo, id, prioridade, responsável, nome, status interno. Passa no
  `toTrackingReport` do portal.
- Erros: 401 (guarda), 500 (falha da trilha; sem andamento), 503 (Redis).
- **Trilha**: `REPORTER_REPORT_VIEWED` (`REPORT`, id) a cada consulta, antes da resposta.

## `DELETE /api/public/v1/tracking/sessions/current` (PUB-04)

- Guarda do denunciante. **204** sem corpo; a credencial usada é apagada do servidor e passa a receber 401 (outras
  credenciais da mesma denúncia continuam até expirar).
- Erros: 401 (guarda), 503 (Redis). Sem trilha.

## Diferenças em relação ao simulador do front (`tools/mock-api/server.mjs`)

| Ponto                         | Simulador               | API                                                              |
| ----------------------------- | ----------------------- | ---------------------------------------------------------------- |
| Status do sucesso da abertura | 200                     | 200 (igual)                                                      |
| Credencial                    | `SIMULADA.<sessão>.<n>` | opaca, 43 caracteres base64url (o portal não lê o conteúdo)      |
| Corpo de 401/429              | `ApiError` genérico     | `ApiError` com `code`; 429 com `Retry-After`                     |
| `ARCHIVED` sem desfecho       | não simulado            | `CLOSED`                                                         |
| Linha do tempo                | 1 ou 2 entradas fixas   | derivada do histórico, sem repetição consecutiva                 |
| Encerramento no servidor      | não existe              | `DELETE /tracking/sessions/current` (o front pode adotar depois) |
| `GET`/`POST /me/messages`     | simulados               | **ainda não existem** (MSG-01, MSG-02)                           |
| Redis fora                    | não simulado            | 503 genérico (o front mostra o erro padrão)                      |
