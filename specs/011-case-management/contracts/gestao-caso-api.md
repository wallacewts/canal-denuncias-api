# Contrato: gestão do caso (CASE-01 a CASE-07 e CASE-09)

Área administrativa: sessão com MFA verificado (401 sem ela); sem a habilidade da rota, 403 com `ACCESS_DENIED`.
Erros no formato `ApiError` (D56): `{ statusCode, error, message, requestId, code?, details? }`; nos 400 de validação,
`message` é a lista `{ path, code, message }`, sem valores recebidos. Toda resposta `Cache-Control: no-store`. Datas
ISO 8601 exatas (UTC). `:id` inválido → 400 sem trilha; denúncia inexistente ou fora do escopo → o mesmo 404 da
feature 007 (`ACCESS_DENIED` com `reason`); expurgada no escopo, nas rotas que cifram ou decifram → 410
`REPORT_SHREDDED`.

## Tipos

```text
CaseTransition = {
  to: ReportStatus,
  requires: Array<'JUSTIFICATION' | 'OUTCOME'>,     // campos que o pedido precisa trazer
  unmet: Array<'ASSIGNEE'>      // pré-condições ainda não atendidas; vazio = pode pedir
                                // a partir da MSG-03: também 'REPORTER_MESSAGE' (acréscimo)
}

ReportCaseState = {
  id: uuid,
  status: ReportStatus,
  outcome: ReportOutcome | null,
  priority: Priority | null,
  assignedTo: { id: uuid, name: string } | null,
  dueAt: string | null,           // prazo da equipe
  replyDueAt: string | null,      // prazo de resposta do denunciante (só AWAITING_REPORTER)
  overdue: boolean,               // dueAt < agora
  closedAt: string | null,
  retentionUntil: string | null,  // data de expurgo (encerradas)
  allowedTransitions: CaseTransition[]   // para quem pede; DPO: []
}
```

`ReportDetail` (`GET /reports/:id`, feature 009) ganha `replyDueAt`, `retentionUntil` e `allowedTransitions` (aditivo).

## `POST /api/admin/v1/reports/:id/transitions` — `@Can(ReportsPolicy, 'treatAny')`

Corpo (`strictObject`):

```text
{
  to: ReportStatus,
  outcome?: ReportOutcome,          // só com to = CONCLUDED
  justification?: string,           // 1–2.000, não só espaços; obrigatória em → INVALID e → CONCLUDED
  from?: ReportStatus               // status que a tela mostrava; diferente do atual → 409 REPORT_CHANGED
}
```

**200**: `ReportCaseState`.

| Status | `code`                   | Quando                                                                                     |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------ |
| 400    | (validação)              | campo a mais, enum inválido, texto vazio/só espaços/longo                                  |
| 400    | `JUSTIFICATION_REQUIRED` | → INVALID ou → CONCLUDED sem justificativa                                                 |
| 400    | `OUTCOME_REQUIRED`       | → CONCLUDED sem desfecho                                                                   |
| 400    | `OUTCOME_NOT_ALLOWED`    | desfecho em transição para outro status                                                    |
| 400    | `ASSIGNEE_REQUIRED`      | IN_TRIAGE → UNDER_INVESTIGATION sem responsável                                            |
| 403    | —                        | sem `reports.treat` (DPO, Administrador puro) ou transição de triagem sem `reports.triage` |
| 404    | —                        | inexistente, não atribuída (Analista) ou bloqueado                                         |
| 409    | `INVALID_TRANSITION`     | par fora da tabela (`details: { from, to }`, só códigos)                                   |
| 409    | `REPORT_CHANGED`         | `from` diferente do atual, ou corrida perdida (status, atribuição ou bloqueio mudou)       |
| 410    | `REPORT_SHREDDED`        | expurgada, com justificativa                                                               |
| 503    | —                        | cofre indisponível ao cifrar a justificativa (também no `openapi/admin.json`, CASE-09)     |

A partir da MSG-03: 400 `REPORTER_MESSAGE_REQUIRED` em `UNDER_INVESTIGATION → AWAITING_REPORTER` sem mensagem da
equipe (hoje a transição não exige mensagem, D82).

Trilha: `REPORT_STATUS_CHANGED` (`REPORT`, id, `{ from, to, outcome? }`).

## `PUT /api/admin/v1/reports/:id/assignee` — `@Can(ReportsPolicy, 'triageAny')`

Corpo `{ userId: uuid }`. **200**: `ReportCaseState` (também quando já era a responsável, sem gravar).

| Status | `code`                  | Quando                                                    |
| ------ | ----------------------- | --------------------------------------------------------- |
| 409    | `REPORT_CLOSED`         | CONCLUDED, INVALID ou ARCHIVED                            |
| 409    | `ASSIGNEE_NOT_ELIGIBLE` | pessoa inexistente, não ativa ou sem o perfil de Analista |
| 409    | `ASSIGNEE_BLOCKED`      | pessoa com bloqueio ativo nesta denúncia                  |

Trilha: `REPORT_UNASSIGNED` (anterior, `{ userId }`) e `REPORT_ASSIGNED` (`{ userId }`).

## `DELETE /api/admin/v1/reports/:id/assignee` — `@Can(ReportsPolicy, 'triageAny')`

**200**: `ReportCaseState` (sem responsável: nada gravado). 409 `REPORT_CLOSED`. Trilha: `REPORT_UNASSIGNED`.

## `GET /api/admin/v1/reports/:id/assignable-users` — `@Can(ReportsPolicy, 'triageAny')`

**200**: `{ items: Array<{ id: uuid, name: string }> }`, pessoas ativas com perfil de Analista e sem bloqueio ativo na
denúncia, por nome, no máximo 500. Sem trilha.

## `PUT /api/admin/v1/reports/:id/priority` — `@Can(ReportsPolicy, 'triageAny')`

Corpo `{ priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' }`. **200**: `ReportCaseState`. 409 `REPORT_CLOSED`.
Trilha (só quando muda): `REPORT_PRIORITY_CHANGED` (`{ from?, to }`).

## Conflito de interesse

### `GET /api/admin/v1/reports/:id/access-blocks` — `@Can(ReportsPolicy, 'triageAny')`

**200**:

```text
{ items: Array<{
    user: { id: uuid, name: string },
    createdBy: { id: uuid, name: string },
    createdAt: string,
    self: boolean,
    reason: string | null          // decifrado; nulo na autodeclaração sem motivo
} > }
```

Só bloqueios ativos. Trilha: `REPORT_ACCESS_BLOCKS_VIEWED` (`REPORT`, id, `{ count }`) antes da resposta. 410 se
expurgada.

### `GET /api/admin/v1/reports/:id/blockable-users` — `@Can(ReportsPolicy, 'triageAny')` (CASE-09, D93)

Quem a Gestora pode bloquear por conflito nesta denúncia (para escolher no `POST /access-blocks`). **200**:

```text
{ items: Array<{
    id: uuid,
    name: string,
    roles: Array<'COMPLIANCE_MANAGER' | 'ANALYST' | 'DPO'>   // só os perfis que leem denúncias, ao menos um
} > }
```

Pessoas ativas com perfil que lê denúncias (Analista, Gestora, DPO; os perfis de `reports.read` no catálogo), sem
bloqueio ativo nesta denúncia, por nome, no máximo 500 (sem paginação). A própria Gestora aparece (bloquear a si mesma
pelo `POST` responde 204). Mesmo escopo da lista dos bloqueios: 400 id inválido, 403 sem `reports.triage` (Analista,
DPO, Administrador, Auditor), 404 inexistente ou fora do escopo (inclusive a Gestora bloqueada na denúncia), 410 se
expurgada. Trilha: `REPORT_ACCESS_BLOCKS_VIEWED` (`REPORT`, id, `{ count }` = bloqueios ativos) antes da resposta, porque
a lista revela por exclusão quem está bloqueado.

### `POST /api/admin/v1/reports/:id/access-blocks` — `@Can(ReportsPolicy, 'triageAny')`

Corpo `{ userId: uuid, reason: string }` (1–2.000, não só espaços). **201**: `ReportCaseState` (a atribuição já
desfeita se a pessoa era a responsável; se a pessoa bloqueada é quem pede, **204** sem corpo, porque perde o acesso).

| Status | `code`                 | Quando                                                                                                        |
| ------ | ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| 409    | `BLOCK_TARGET_INVALID` | pessoa inexistente, não `ACTIVE` ou sem perfil que lê denúncias (só Administrador/Auditor; D119, feature 017) |
| 409    | `ALREADY_BLOCKED`      | já há bloqueio ativo para a pessoa                                                                            |
| 410    | `REPORT_SHREDDED`      | expurgada                                                                                                     |
| 503    | —                      | cofre de chaves indisponível ao cifrar o motivo (genérico, nada gravado; feature 017)                         |

Trilha: `REPORT_UNASSIGNED` (se era a responsável) e `REPORT_ACCESS_BLOCKED` (`{ userId, self }`).

### `DELETE /api/admin/v1/reports/:id/access-blocks/:userId` — `@Can(ReportsPolicy, 'triageAny')`

**200**: `ReportCaseState`. 409 `NOT_BLOCKED` sem bloqueio ativo. Quem está bloqueado na denúncia recebe 404 (não a
alcança). Trilha: `REPORT_ACCESS_UNBLOCKED` (`{ userId }`).

### `POST /api/admin/v1/reports/:id/access-blocks/me` — `@Can(ReportsPolicy, 'readAny')`

Corpo `{ reason?: string }` (1–2.000, não só espaços, se vier). **204**. A próxima requisição da pessoa à denúncia
recebe 404 e a denúncia some da caixa dela. Trilha: `REPORT_UNASSIGNED` (se era a responsável) e
`REPORT_ACCESS_BLOCKED` (`{ userId, self: true }`). 410 se expurgada.

## Notas internas

### `POST /api/admin/v1/reports/:id/notes` — `@Can(ReportsPolicy, 'treatAny')`

Corpo `{ body: string }` (1–5.000, não só espaços). **201**:

```text
InternalNote = { id: uuid, author: { id: uuid, name: string }, createdAt: string, body: string }
```

Trilha: `INTERNAL_NOTE_CREATED` (`INTERNAL_NOTE`, id da nota, `{ reportId }`). 403 para o DPO; 410 se expurgada.

### `GET /api/admin/v1/reports/:id/notes?after=&limit=` — `@Can(ReportsPolicy, 'readAny')`

**200**: `{ items: InternalNote[], nextCursor: string | null }`, em ordem de criação, `limit` 1–100 (padrão do
`pageQueryShape`). Trilha: `INTERNAL_NOTES_VIEWED` (`REPORT`, id, `{ count }`) antes da resposta. 410 se expurgada.

## `GET /api/admin/v1/reports/:id/history` — `@Can(ReportsPolicy, 'readAny')`

**200**:

```text
{ items: HistoryEvent[] }   // ordem cronológica, sem paginação
HistoryEvent =
  | { type: 'STATUS_CHANGED',   at, actor, from: ReportStatus | null, to: ReportStatus,
      outcome: ReportOutcome | null, justification: string | null }
  | { type: 'ASSIGNED',         at, actor, user: { id, name } }
  | { type: 'UNASSIGNED',       at, actor, user: { id, name } }
  | { type: 'ACCESS_BLOCKED',   at, actor, user: { id, name }, self: boolean }
  | { type: 'ACCESS_UNBLOCKED', at, actor, user: { id, name } }
Actor = { type: 'STAFF', user: { id, name } } | { type: 'REPORTER' } | { type: 'SYSTEM' }
```

Nunca o motivo do bloqueio nem dado do denunciante. Trilha: `REPORT_VIEWED` (`REPORT`, id) antes da resposta. 410 se
expurgada.

## Interface interna para a MSG-01

```ts
CaseTransitions.apply(manager: EntityManager, input: {
  reportId: string;
  to: ReportStatus;
  actor: { type: 'REPORTER' } | { type: 'STAFF'; user: StaffUser };
  outcome?: ReportOutcome;
  justificationEnc?: { historyId: string; sealed: Buffer };   // já cifrada fora da transação
  expectedFrom: ReportStatus;
}): Promise<ReportCaseRow>   // lança DomainConflictError('REPORT_CHANGED') se a gravação condicionada não pegar
```

Com ator denunciante só `AWAITING_REPORTER → UNDER_INVESTIGATION`; sem habilidade nem escopo (a guarda do denunciante
prende a denúncia); trilha com ator do contexto (rota pública → denunciante sem IP, D46).
