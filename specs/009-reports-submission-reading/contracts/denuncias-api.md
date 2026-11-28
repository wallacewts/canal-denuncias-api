# Contrato: denúncias (REP-01 a REP-04)

Erros no formato `ApiError` (D56): `{ statusCode, error, message, requestId, code?, details? }`, com `message` como lista
de `{ path, code, message }` nos 400 de validação, nunca com valores recebidos. Toda resposta `Cache-Control: no-store`.
Área administrativa: sessão com MFA verificado (401 sem ela); sem a habilidade da rota, 403 com `ACCESS_DENIED`.

## Pública

### `POST /api/public/v1/reports`

Sem parâmetro de caminho nem query, sem cookie lido ou emitido, sem identidade. Nenhum IP, user-agent ou cabeçalho
registrado; corpo fora dos logs. Limite do corpo JSON: 256 kB (413 acima).

**Corpo** (`strictObject`; campo a mais → 400 `unrecognized_keys`, inclusive identificação e anexos):

```text
{
  reporterType: 'EMPLOYEE' | 'PARTNER' | 'THIRD_PARTY',
  categoryCode: string,                 // código de categoria ativa (^[A-Z][A-Z0-9_]{1,39}$)
  description: string,                  // 100–10.000, não só espaços
  occurredOn?: string,                  // 'AAAA-MM-DD' ou 'AAAA-MM', data de calendário real
  location?: string,                    // 1–2.000, não só espaços
  affectedSystems?: string,             // idem
  dataTypes?: Array<'PERSONAL' | 'FINANCIAL' | 'CREDENTIALS' | 'OTHER'>,  // sem repetição; [] = ausente
  involved?: Array<{ name?: string; role?: string }>,                    // até 20; cada texto 1–200; ao menos um
  howKnown?: string,                    // 1–2.000, não só espaços
  evidenceNotes?: string                // idem
}
```

É exatamente o que o `toSubmission` do portal monta (opcionais vazios omitidos, textos como digitados). Diferença em
relação ao simulador do front: `involved[].name`/`role` até **200** (Q1 = B; o front ajusta wizard e simulador).

**201**:

```json
{ "protocol": "DV-7K2QM-9XR4T", "accessKey": "K7Q2-M9XR-4TPA-W3ZN-8HJC-5VDE-2FGB", "receivedOn": "2026-11-28" }
```

- `protocol`: `^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$`.
- `accessKey`: `^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){6}$` (28 caracteres + 6 hífens). Única vez em que existe
  fora da memória do envio; no banco, só o hash argon2id da forma canônica (maiúsculas, sem hífens nem espaços).
- `receivedOn`: `AAAA-MM-DD`, data do recebimento no fuso `America/Sao_Paulo`.
- Nenhum outro campo. Passa no `toReceipt` do portal.

**Erros**:

| Status | Quando                                                                                       | Corpo                                         |
| ------ | -------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 400    | validação (inclusive categoria inexistente/inativa: `path: 'categoryCode'`, `invalid_value`) | lista `{ path, code, message }`, sem valores  |
| 400    | JSON malformado ou corpo que não é objeto                                                    | mensagem genérica                             |
| 413    | corpo acima de 256 kB                                                                        | mensagem genérica                             |
| 409    | 3 colisões de protocolo seguidas (praticamente impossível; pode reenviar)                    | `code: 'PROTOCOL_UNAVAILABLE'`, mensagem fixa |
| 500    | falha de gravação                                                                            | genérico, com `requestId`                     |
| 503    | cofre de chaves indisponível                                                                 | genérico, com `requestId`                     |

Nada é gravado em nenhum erro. **Trilha** no sucesso: `REPORT_CREATED` (`REPORT`, id), ator `REPORTER`, IP e UA nulos,
sem metadata.

## Administrativa

```text
ReportSummary = {
  id: uuid,
  protocol: string,
  category: { id: uuid, code: string, name: string },
  reporterType: 'EMPLOYEE' | 'PARTNER' | 'THIRD_PARTY',
  status: ReportStatus,
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null,
  assignedTo: { id: uuid, name: string } | null,
  receivedAt: string,          // ISO 8601 exato
  dueAt: string | null,        // nulo: aguardando o denunciante (suspenso, D23) ou encerrada
  overdue: boolean             // dueAt < agora
}

ReportDetail = ReportSummary & {
  hasIdentity: boolean,
  outcome: ReportOutcome | null,   // enum de src/common/enums/report-outcome.enum.ts
  closedAt: string | null,
  content: {
    description: string,
    occurredOn?: string, location?: string, affectedSystems?: string,
    dataTypes?: Array<'PERSONAL' | 'FINANCIAL' | 'CREDENTIALS' | 'OTHER'>,
    involved?: Array<{ name?: string; role?: string }>,
    howKnown?: string, evidenceNotes?: string
  }
}
```

### `GET /api/admin/v1/reports` — `@Can(ReportsPolicy, 'list')` (`reports.list`)

Query (`strictObject`, todos opcionais): `status` (um `ReportStatus`), `categoryId` (uuid), `priority` (um `Priority`),
`assignedTo` (`me` ou uuid), `overdue` (`true`/`false`), `after` (cursor opaco), `limit` (1–100, padrão 20).

- 200 `{ items: ReportSummary[], nextCursor: string | null }`.
- Escopo no `WHERE` (`scopeReportsFor`): Gestor e DPO todas menos as bloqueadas para eles; Analista só as atribuídas a
  ele, menos as bloqueadas. Filtros em interseção com o escopo (Analista com `assignedTo` de outra pessoa → lista vazia).
- Ordem: `dueAt` crescente com nulos no fim, desempate por `id` (vencidas primeiro). Cursor estável para essa ordem.
- Nenhum campo do relato; nada é decifrado.
- Erros: 400 (filtro ou cursor inválido, sem eco), 401, 403.
- Trilha: `REPORT_LIST_VIEWED` com `filters` (`status`, `categoryId`, `priority`, `assignedToId` ou `assignedToMe`,
  `overdue`) e `count`.

### `GET /api/admin/v1/reports/:id` — `@Can(ReportsPolicy, 'readAny')` (`reports.read`)

- `:id` validado como uuid (400 sem auditoria) e então `ReportAccessService.resolve(user, id, 'reports.read',
{ content: true })` antes de qualquer outra consulta.
- 200 `ReportDetail`. Nunca identidade, hash da chave ou chave de dados.
- 404 igual para fora do escopo e inexistente (`ACCESS_DENIED` com `reason`); 410 `REPORT_SHREDDED` para expurgada no
  escopo; 403 sem `reports.read` (Administrador e Auditor sem outro perfil); 500 genérico se o conteúdo não abrir ou se
  a denúncia não tiver chave de dados sem estar expurgada (motivo só no log); 503 com o cofre fora.
- Trilha: `REPORT_VIEWED` (`REPORT`, id) a cada abertura bem-sucedida, gravado antes da resposta (sem ele, sem relato).

## Matriz por perfil (com perfil único)

| Perfil   | `GET /reports`                        | `GET /reports/:id`                       |
| -------- | ------------------------------------- | ---------------------------------------- |
| Gestor   | todas menos bloqueadas                | 200 no escopo; 404 bloqueada/inexistente |
| DPO      | todas menos bloqueadas                | 200 no escopo (somente leitura, D20)     |
| Analista | só atribuídas a ele, menos bloqueadas | 200 se atribuída; 404 caso contrário     |
| ADMIN    | 403                                   | 403                                      |
| AUDITOR  | 403                                   | 403                                      |

Perfis acumulados somam habilidades (D21).
