# Contrato: identificação opcional e revelação

Toda resposta é `no-store` (D64). Erros no formato padrão (`{ statusCode, code?, message, details? }`, D56), sem eco do
que foi enviado. Datas em ISO 8601 com o instante exato (área administrativa).

## 1. Envio com identificação (público)

`POST /api/public/v1/reports` — corpo da feature 009 com um campo opcional a mais:

```jsonc
{
  // ...campos do relato (feature 009)...
  "identity": {
    // opcional; ausente = envio anônimo, exatamente como hoje
    "name": "string", // obrigatório quando há identity; 1 a 200, não só espaços
    "jobTitle": "string", // opcional; 1 a 200, não só espaços
    "contact": "string", // opcional; 1 a 200, não só espaços
  },
}
```

- `identity` é objeto fechado: outro campo, `name` ausente, texto vazio, só espaços ou acima de 200 → 400.
- Resposta 201 **igual** à do envio anônimo: `{ protocol, accessKey, receivedOn }` (nada indica a identificação).
- 503 `IDENTITY_SERVICE_UNAVAILABLE`: serviço isolado indisponível ou lento; nada foi gravado. O front pode oferecer
  o envio sem identificação.
- O front omite `identity` quando a pessoa escolhe "Não quero me identificar"; não envia objeto vazio (400).

## 2. Pedir a revelação

`POST /api/admin/v1/reports/:id/identity-reveal-requests` — `@Can(IdentityRevealPolicy, 'requestAny')` (Gestora;
Analista responsável).

```json
{ "justification": "50 a 2.000 caracteres, não só espaços" }
```

201 → `RevealRequestSummary`:

```jsonc
{
  "id": "uuid",
  "status": "PENDING", // PENDING | APPROVED | REJECTED | EXPIRED (status efetivo)
  "requestedByMe": true,
  "createdAt": "2026-11-28T12:00:00.000Z",
  "decidedAt": null,
  "expiresAt": null,
}
```

| Status | Quando                                                                                               |
| ------ | ---------------------------------------------------------------------------------------------------- |
| 400    | id ou corpo inválido                                                                                 |
| 403    | sem `identity.request` (DPO, Auditora, Administradora) ou troca de senha pendente                    |
| 404    | denúncia inexistente ou fora do escopo (Analista não atribuída, bloqueio por conflito)               |
| 409    | `REPORT_WITHOUT_IDENTITY` (denúncia sem identificação); `REVEAL_REQUEST_PENDING` (já há um pendente) |
| 410    | `REPORT_SHREDDED`                                                                                    |

Trilha: `IDENTITY_REVEAL_REQUESTED` (`identity`, id do pedido, `{ reportId }`).

## 3. Pedidos da denúncia (para quem pede)

`GET /api/admin/v1/reports/:id/identity-reveal-requests` — `requestAny`. `{ items: RevealRequestSummary[] }`, mais
recentes primeiro, até 100, sem justificativa nem nomes. 400/403/404/410 como acima. Sem trilha (nada é decifrado).

## 4. Fila do DPO

`GET /api/admin/v1/identity-reveal-requests?status=&limit=&after=` — `@Can(IdentityRevealPolicy, 'decideAny')` (DPO).

- `status` opcional (status efetivo); `limit` 1–100 (padrão 20); `after` cursor opaco. Ordem de criação.
- Pedidos de denúncias com bloqueio por conflito do DPO não aparecem.

200 → `Page<RevealRequestForDecision>`:

```jsonc
{
  "items": [
    {
      "id": "uuid",
      "status": "PENDING",
      "report": { "id": "uuid", "protocol": "DV-XXXX-XXXXX", "category": { "code": "DATA_LEAK", "name": "..." } },
      "requestedBy": { "id": "uuid", "name": "..." },
      "createdAt": "...",
      "justification": "texto decifrado", // null se a denúncia foi expurgada
      "decidedBy": null, // { id, name } depois da decisão
      "decidedAt": null,
      "expiresAt": null,
      "canDecide": true, // false no próprio pedido ou já decidido
    },
  ],
  "nextCursor": null,
}
```

400 (filtro, limite ou cursor inválido), 401, 403 (sem `identity.approve`). Trilha: `IDENTITY_REVEAL_REQUESTS_VIEWED`
(`{ count }`) antes da resposta.

## 5. Aprovar e rejeitar

`POST /api/admin/v1/identity-reveal-requests/:id/approval` e `.../rejection` — `decideAny` (DPO). Sem corpo.

200 → `RevealRequestSummary` (`requestedByMe: false`; na aprovação, `expiresAt` = instante da aprovação +
`identityReveal.windowMinutes`, gravado).

| Status | Quando                                                                               |
| ------ | ------------------------------------------------------------------------------------ |
| 400    | id inválido                                                                          |
| 403    | sem `identity.approve`; ou o pedido é da própria pessoa (four-eyes; `ACCESS_DENIED`) |
| 404    | pedido inexistente; denúncia fora do escopo (bloqueio por conflito do DPO)           |
| 409    | `REVEAL_ALREADY_DECIDED` (não está pendente, inclusive por decisão simultânea)       |
| 410    | `REPORT_SHREDDED`                                                                    |

Trilha: `IDENTITY_REVEAL_APPROVED` (`{ reportId, expiresAt }`) ou `IDENTITY_REVEAL_REJECTED` (`{ reportId }`).

## 6. Ver a identidade

`GET /api/admin/v1/identity-reveal-requests/:id/identity` — `requestAny`. Só quem pediu.

200 (`Cache-Control: no-store`):

```jsonc
{ "name": "...", "jobTitle": "...", "contact": "...", "expiresAt": "2026-11-28T12:30:00.000Z" }
// jobTitle e contact só aparecem se informados
```

| Status | Quando                                                                                                                            |
| ------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 403    | sem `identity.request`; `REVEAL_NOT_APPROVED` (pendente ou rejeitado); `REVEAL_EXPIRED` (fora da janela; o pedido vira `EXPIRED`) |
| 404    | pedido inexistente ou de outra pessoa (inclusive o DPO que aprovou); denúncia fora do escopo vigente                              |
| 410    | `REPORT_SHREDDED`                                                                                                                 |
| 503    | `IDENTITY_SERVICE_UNAVAILABLE`                                                                                                    |

Trilha: `IDENTITY_REVEALED` (`{ reportId }`) a cada abertura, gravado antes da resposta; o serviço isolado grava
`IDENTITY_DECRYPTED`.

## 7. Para o front (divergências)

- PNEW-08 diz "nome, contato e cargo, todos opcionais": a API exige `name` quando há `identity` (IDV-01).
- BIDV-01 ("com um pedido pendente, mostra o status"): usar a rota 3; o pendente pode ser de outra pessoa
  (`requestedByMe: false`), e um novo pedido dá 409 `REVEAL_REQUEST_PENDING`.
- BIDV-02 lista "protocolo, solicitante, data e status" e abre o pedido com a justificativa: a rota 4 já traz a
  justificativa e a categoria em cada item (não há rota de detalhe do pedido).
- BIDV-03: usar `canDecide` para esconder os botões; o 403 continua possível.
- BIDV-04: a contagem regressiva usa `expiresAt` da rota 3 (ou da resposta da rota 6); a identidade não tem rota de
  cache e cada clique é uma abertura auditada.
