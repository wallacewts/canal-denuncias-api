# Contrato: mensagens (MSG-01 a MSG-04)

Erros no formato `ApiError` (D56): `{ statusCode, error, message, requestId, code?, details? }`; nos 400 de validação,
`message` é a lista `{ path, code, message }`, sem valores recebidos. Toda resposta, inclusive de erro,
`Cache-Control: no-store`.

## Área pública (denunciante)

Só com `Authorization: Bearer <credencial>` (feature 010); nenhum cookie, nenhum parâmetro de caminho nem de query; a
denúncia vem da credencial. Sem credencial válida (ausente, expirada, encerrada, denúncia expurgada): 401
`REPORTER_UNAUTHORIZED`, igual para todo motivo. Sem Redis: 503 sem `code`. Nada de IP, user-agent ou cabeçalho em log,
trilha ou banco.

```text
PublicMessage = {
  id: string,                       // opaco e estável (22 caracteres base64url); não é o id interno
  author: 'REPORTER' | 'TEAM',      // rótulo "Equipe de apuração" no front
  body: string,
  sentOn: string                    // AAAA-MM-DD (America/Sao_Paulo), sem hora, para as duas partes
}
```

### `GET /api/public/v1/me/messages`

200 `{ items: PublicMessage[] }`, conversa inteira em ordem cronológica, sem paginação (teto de 2.000; acima, 500
genérico). Marca como lidas as mensagens da equipe ainda não lidas. Trilha: `MESSAGES_VIEWED` (`REPORT`, id da denúncia,
`{ count, marked }`, ator denunciante sem IP) antes da resposta. Denúncia encerrada: 200 normal.

### `POST /api/public/v1/me/messages`

Corpo (`strictObject`): `{ body: string }` com 1 a 5.000 caracteres, não só espaços.

| Status | `code`                  | Quando                                                                                          |
| ------ | ----------------------- | ----------------------------------------------------------------------------------------------- |
| 201    | —                       | `PublicMessage` (`author: 'REPORTER'`); em `AWAITING_REPORTER`, a denúncia volta a investigação |
| 400    | —                       | corpo inválido (sem eco)                                                                        |
| 401    | `REPORTER_UNAUTHORIZED` | credencial                                                                                      |
| 409    | `REPORT_CLOSED`         | denúncia encerrada (`canReply` falso); nada gravado                                             |
| 409    | `MESSAGE_LIMIT_REACHED` | 500 mensagens do denunciante nesta denúncia                                                     |
| 429    | `TOO_MANY_MESSAGES`     | limite de frequência (por denúncia ou global), com `Retry-After` em segundos; sem trilha        |
| 503    | —                       | Redis ou cofre de chaves indisponível; nada gravado                                             |

Trilha: `MESSAGE_SENT` (`MESSAGE`, id interno da mensagem, `{ reportId }`, ator denunciante sem IP) e, na volta de
`AWAITING_REPORTER`, `REPORT_STATUS_CHANGED` (`{ from: 'AWAITING_REPORTER', to: 'UNDER_INVESTIGATION' }`, ator
denunciante), na mesma transação.

## Área administrativa

Sessão com MFA verificado (401 sem ela); sem a habilidade da rota, 403 com `ACCESS_DENIED`. `:id` inválido → 400;
inexistente ou fora do escopo (inclusive bloqueio por conflito) → o mesmo 404 da feature 007; expurgada → 410
`REPORT_SHREDDED`.

```text
StaffMessage = {
  id: uuid,
  author: { type: 'STAFF', user: { id: uuid, name: string } } | { type: 'REPORTER' },
  body: string,
  createdAt: string,               // ISO 8601 exato (UTC)
  read: boolean                    // lida pelo outro lado (sem o instante)
}
```

### `POST /api/admin/v1/reports/:id/messages` — `@Can(ReportsPolicy, 'treatAny')`

Corpo (`strictObject`): `{ body: string }` com 1 a 5.000 caracteres, não só espaços. 201 `StaffMessage`
(`read: false`). 403 para DPO e Administrador sem perfil de tratamento; 404 para Analista não atribuída; 409
`REPORT_CLOSED` em denúncia encerrada; 503 com o cofre indisponível. Trilha: `MESSAGE_SENT` (`MESSAGE`, id,
`{ reportId }`, ator da equipe).

### `GET /api/admin/v1/reports/:id/messages?after=&limit=` — `@Can(ReportsPolicy, 'readAny')`

200 `Page<StaffMessage>` (`{ items, nextCursor }`, cursor opaco, ordem de criação). Quem pode tratar a denúncia
(responsável, Gestora) marca como lidas as mensagens do denunciante da página; o DPO não marca. A resposta mostra o estado
depois da marcação. Trilha: `MESSAGES_VIEWED` (`REPORT`, id, `{ count, marked }`) antes da resposta.

## Acréscimos ao contrato da feature 011 (D82)

- `CaseTransition.unmet`: `Array<'ASSIGNEE' | 'REPORTER_MESSAGE'>`. Em `UNDER_INVESTIGATION`, a transição para
  `AWAITING_REPORTER` traz `unmet: ['REPORTER_MESSAGE']` até existir mensagem da equipe posterior à última entrada em
  investigação (detalhe `GET /reports/:id` e todas as respostas `ReportCaseState`).
- `POST /reports/:id/transitions`: 400 `REPORTER_MESSAGE_REQUIRED` (depois de `ASSIGNEE_REQUIRED` na ordem das recusas);
  se a condição deixar de valer entre a leitura e a gravação, 409 `REPORT_CHANGED`.
