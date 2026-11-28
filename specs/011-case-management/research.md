# Research: Gestão do caso pela equipe

Decisões técnicas da feature 011, conferidas em 2026-11-28 no código das features 001 a 010 (`ReportAccessService`,
`report-scope.ts`, `ReportsPolicy`, `abilities.ts`, `policy-abilities.ts`, `computeDeadlines`, `SettingsService`,
`ReportsQueryService`, `ReportSubmissionService`, `DataKeyService`, `RecordCipher`, `encryption-context.ts`,
`audit-metadata.schemas.ts`, `UsersRepository`, `public-status.ts`, fábricas de teste), no schema atual (`reports`,
`report_status_history`, `report_assignments`, `report_access_blocks`, `internal_notes`, `messages`) e no que o front
pede (`canal-denuncias-web/docs/tarefas/06-*.md`, `07-backoffice-triagem-e-tratativa.md`, pontos 4 e 5 do README;
`specs/007-backoffice-report-inbox/research.md` R6, R13). As decisões novas viram linhas no `docs/adr/README.md` a
partir de D80 (conferir na primeira tarefa).

## R1. Tabela de transições e habilidade por transição

**Decision**: `src/modules/case-management/report-state-machine.ts`, função pura, sem banco nem relógio:

| De                                         | Para                  | Habilidade       | Exige                                |
| ------------------------------------------ | --------------------- | ---------------- | ------------------------------------ |
| `RECEIVED`                                 | `IN_TRIAGE`           | `reports.triage` | —                                    |
| `IN_TRIAGE`                                | `UNDER_INVESTIGATION` | `reports.triage` | responsável (`ASSIGNEE_REQUIRED`)    |
| `IN_TRIAGE`                                | `INVALID`             | `reports.triage` | justificativa                        |
| `UNDER_INVESTIGATION`                      | `AWAITING_REPORTER`   | `reports.treat`  | — nesta feature (R3)                 |
| `AWAITING_REPORTER`                        | `UNDER_INVESTIGATION` | `reports.treat`  | — (ou ator denunciante, pela MSG-01) |
| `UNDER_INVESTIGATION`, `AWAITING_REPORTER` | `CONCLUDED`           | `reports.treat`  | desfecho e justificativa             |
| `CONCLUDED`, `INVALID`                     | `ARCHIVED`            | `reports.triage` | —                                    |

- API: `transitionRule(from, to)` → regra ou `null`; `transitionsFrom(from)` → regras; tipos
  `TransitionRequirement = 'JUSTIFICATION' | 'OUTCOME'` (do pedido) e `TransitionPrecondition = 'ASSIGNEE'` (do estado).
- A rota declara `@Can(ReportsPolicy, 'treatAny')` (Gestora e Analista; o DPO recebe 403 na rota). O serviço chama
  `resolve(user, id, 'reports.treat')` (Analista não atribuída ou bloqueado → 404) e depois
  `authorize(ReportsPolicy, rule.ability === 'reports.triage' ? 'triage' : 'treat', user, facts)` (Analista pedindo
  triagem → 403 com `ACCESS_DENIED` pelo assinante). Nenhuma habilidade ou método de política novo.
- Ordem das recusas: 400 de schema → `resolve` (404) → transição fora da tabela (409 `INVALID_TRANSITION`) → habilidade
  (403) → requisitos do pedido (400 `JUSTIFICATION_REQUIRED`, `OUTCOME_REQUIRED`, `OUTCOME_NOT_ALLOWED`) → pré-condições
  do estado (400 `ASSIGNEE_REQUIRED`) → gravação condicionada (409 `REPORT_CHANGED`).
- A Gestora também retoma `AWAITING_REPORTER → UNDER_INVESTIGATION` (o backlog cita só "responsável"): a habilidade
  `reports.treat` já inclui a Gestora em todas as denúncias, e criar exceção na tabela seria uma regra a mais.

**Rationale**: uma tabela só serve à validação, ao `allowedTransitions` do detalhe (R7) e ao teste exaustivo dos 49 pares.
A habilidade na regra, e não o perfil, segue a D55/D60.

**Alternatives considered**: método de política por transição (multiplica métodos e entradas no mapa sem ganho);
`@Can(ReportsPolicy, 'triageAny')` na rota (impediria a Analista).

## R2. Gravação condicionada e concorrência

**Decision**: transição otimista, uma única instrução.

1. Fora da transação: `resolve`, leitura do estado (`status`, `assigned_to_id`, `wrapped_dek` só se houver
   justificativa), validação (R1), leitura do snapshot de parâmetros, cálculo de prazos e expurgo, `newRecordId()` do
   histórico e cifragem da justificativa com a DEK (Vault fora da transação).
2. Na transação: `UPDATE reports SET status, due_at, reply_due_at, outcome, closed_at, retention_until, updated_at
WHERE id = $id AND status = $from <AND escopo> <AND pré-condições> RETURNING …`. O escopo de quem pede é o mesmo da
   função única (`report-scope.ts`): um novo intérprete `scopePredicateSql(scope, alias, params)` gera o `NOT EXISTS`
   do bloqueio ativo e, para alcance `assigned`, `assigned_to_id = :actor` — o mesmo texto que o `scopeReportsFor` usa
   (refatorado para chamá-lo; o teste de concordância cobre os três intérpretes). **Altera a D60** ("dois intérpretes"
   passa a "três"; a D81 registra). Pré-condição `ASSIGNEE` entra como
   `assigned_to_id IS NOT NULL`.
3. `affected = 0` → 409 `REPORT_CHANGED` (status mudou, atribuição ou bloqueio mudou, pré-condição sumiu), nada
   gravado. Senão: `INSERT` no histórico e `AuditService.record(REPORT_STATUS_CHANGED, …, manager)`.
4. `from` opcional no corpo: se vier e for diferente do status lido no passo 1 → 409 `REPORT_CHANGED` sem tentar.

- Escritas que mexem em mais de uma tabela (atribuição, bloqueio) travam a linha da denúncia com
  `SELECT … FOR UPDATE` no início da transação e conferem de novo status e escopo; a transição não trava (a instrução
  condicionada já serializa). Ordem de travas: denúncia → pessoa (`FOR SHARE`), nunca o contrário; a desativação da
  feature 005 trava só a pessoa (`FOR UPDATE`) e conta denúncias sem travar, então não há ciclo.
- Prioridade: `UPDATE … SET priority = $p WHERE id = $id AND status IN (abertos) AND priority IS DISTINCT FROM $p
RETURNING old.priority` (PostgreSQL 18, como no `SettingsService`); 0 linhas → relê para distinguir "mesmo valor"
  (200 sem trilha) de "encerrada" (409 `REPORT_CLOSED`).

**Rationale**: atende ao critério do backlog (`UPDATE … WHERE status = :de`, uma vence e a outra recebe 409) e fecha
as corridas de escopo (Analista desatribuída ou bloqueada entre o `resolve` e a gravação) sem trava longa. Um código
único de corrida (`REPORT_CHANGED`) basta ao front, que mostra a mensagem genérica de 409 e recarrega o detalhe.

**Alternatives considered**: `SELECT … FOR UPDATE` também na transição (segura, mas não dá o 409 determinístico pedido:
a segunda esperaria e poderia aplicar uma transição válida a partir do novo status); coluna de versão com `If-Match`
(o front não usa ETag; `from` resolve o caso da tela desatualizada com o que já existe).

## R3. Pré-condição de mensagem para `AWAITING_REPORTER` (Q1 = C)

**Decision**: nesta feature, `UNDER_INVESTIGATION → AWAITING_REPORTER` não exige mensagem (a mensagem da equipe só
existe com a MSG-03). A MSG-03 acrescenta a pré-condição `REPORTER_MESSAGE` (mensagem da equipe criada depois da última
entrada em `UNDER_INVESTIGATION`, conferida também no `WHERE` da gravação), o código 400 `REPORTER_MESSAGE_REQUIRED` e
o valor `'REPORTER_MESSAGE'` em `unmet`; os três são acréscimos compatíveis. Registrado na D82 e nos backlogs 09 e 10.

**Rationale**: decisão do usuário; a transição não fica inutilizável até a feature de mensagens.

**Alternatives considered**: exigir já a mensagem em `messages` (transição inútil até a MSG-03); mensagem no corpo da
transição (adiantaria parte da MSG-03).

## R4. Prazos, encerramento e expurgo (CASE-01, RET-01, D65)

**Decision**:

- `now` = `REPORTS_CLOCK.now()`; `computeDeadlines({ status: to, since: now, settings: slaSettings(snapshot) })` grava
  `due_at` e `reply_due_at` (o CHECK D78 garante a equivalência). Ao sair de `AWAITING_REPORTER`, `since` = retomada
  (D23). `ARCHIVED`: `due_at` e `reply_due_at` nulos, desfecho, `closed_at` e `retention_until` mantidos.
- Encerramento (`CONCLUDED`, `INVALID`): `closed_at = now` e `retention_until = retentionUntil(...)` de
  `src/modules/retention/retention-policy.ts` (RET-01): função pura `retentionUntil({ closedAt, status, outcome,
snapshot })` com `INVALID → retention.invalidDays`, `UNSUBSTANTIATED → retention.unsubstantiatedDays`,
  `SUBSTANTIATED | PARTIALLY_SUBSTANTIATED → retention.substantiatedDays`, dias corridos em UTC (como o `sla.ts`).
- Um único `SettingsService.snapshot()` por transição (parâmetro inválido → erro genérico, nada gravado). "Lido no
  momento do encerramento" vale com o cache do `SettingsService`: uma alteração feita em outra instância pode levar até
  30 s para valer (D65 aceita); na mesma instância vale na hora (o `update` invalida). Os testes invalidam o cache.
- CHECKs novos em `reports` (migration R9): `closed_at` presente se, e somente se, status em `CONCLUDED`, `INVALID`,
  `ARCHIVED`; `retention_until` presente em toda encerrada; `due_at` nulo fora de `RECEIVED`, `IN_TRIAGE`,
  `UNDER_INVESTIGATION`.

**Rationale**: os valores gravados são a fonte do SLA, do acompanhamento e do expurgo; os CHECKs impedem que um bug
deixe denúncia encerrada sem data de expurgo (nunca seria expurgada).

**Alternatives considered**: deixar RET-01 para a feature de retenção (a CASE-01 exige `retention_until` ao encerrar);
gravar `retention_until` também ao arquivar (o prazo conta do encerramento, não do arquivamento).

## R5. Atribuição (CASE-03) e analistas elegíveis

**Decision**:

- `PUT /reports/:id/assignee` (`{ userId }`), `DELETE /reports/:id/assignee`, `GET /reports/:id/assignable-users`, todas
  `@Can(ReportsPolicy, 'triageAny')` + `resolve(…, 'reports.triage')` + `authorize('triage')`.
- Transação: `SELECT status, assigned_to_id FROM reports WHERE id = $1 FOR UPDATE` → aberta? (senão 409
  `REPORT_CLOSED`) → mesma pessoa? (200 sem nada) → `SELECT u.status, EXISTS(perfil ANALYST), EXISTS(bloqueio ativo)
FROM users u WHERE id = $2 FOR SHARE OF u` → inexistente, não `ACTIVE` ou sem perfil → 409 `ASSIGNEE_NOT_ELIGIBLE`;
  bloqueada → 409 `ASSIGNEE_BLOCKED` → fecha a aberta (`released_at = now`, `released_by_id = quem age`), insere a nova,
  `UPDATE reports SET assigned_to_id`, trilha `REPORT_UNASSIGNED` (anterior) e `REPORT_ASSIGNED`.
- `DELETE`: mesma trava; sem responsável → 200 sem nada; senão fecha e zera, `REPORT_UNASSIGNED`.
- Banco: índice único parcial `report_assignments (report_id) WHERE released_at IS NULL`; coluna
  `released_by_id` (FK `users`) com CHECK `(released_at IS NULL) = (released_by_id IS NULL)`.
- Elegíveis: pessoas `ACTIVE` com perfil `ANALYST` e sem bloqueio ativo na denúncia, `{ id, name }` ordenadas por nome,
  no máximo 500 (`LIMIT 500`), sem paginação (exceção justificada: equipe pequena e lista para um seletor). Sem trilha
  (nomes da equipe não são dado da denúncia; negações entram como `ACCESS_DENIED`).
- Ao atribuir com a denúncia em `UNDER_INVESTIGATION` ou `AWAITING_REPORTER`, nada muda no status nem no prazo.

**Rationale**: a trava `FOR SHARE` sobre a pessoa é a premissa registrada na R4 da feature 005 (a desativação conta as
abertas com `FOR UPDATE` na pessoa); o índice parcial impede duas atribuições abertas; `released_by_id` dá o autor da
retirada à linha do tempo.

**Alternatives considered**: liberar `GET /users` filtrado para a Gestora (abre a lista inteira de pessoas e e-mails a
um perfil que não administra usuários).

## R6. Conflito de interesse (CASE-05)

**Decision**:

- `report_access_blocks` passa a ter `id` (PK, UUID v7 gerado na aplicação antes de cifrar o motivo), `released_at`,
  `released_by_id`; índice único parcial `(report_id, user_id) WHERE released_at IS NULL`; CHECK de coerência do
  encerramento. Desbloquear = `UPDATE … SET released_at, released_by_id WHERE report_id AND user_id AND released_at IS
NULL` (conferindo `affected`), nunca `DELETE`.
- Contexto de cifragem do motivo passa a `report_access_blocks.reason_enc:<blockId>` (um id; `ID_COUNT` deixa de ter a
  entrada). Não há motivo gravado em nenhum ambiente (nenhuma rota escrevia), então a troca não quebra dado existente.
- `FACTS_SQL` (`ReportAccessService`) e `scopeReportsFor` passam a considerar só bloqueios ativos (`released_at IS
NULL`); o teste exaustivo de concordância ganha bloqueios encerrados.
- `POST /reports/:id/access-blocks` (`{ userId, reason }`, motivo obrigatório, 1–2.000, não só espaços) e `DELETE
/reports/:id/access-blocks/:userId`: `triageAny` + `resolve(…, 'reports.triage')` + `authorize('triage')` (o
  `resolve` já nega quem está bloqueado: FR-019 sai de graça). `GET /reports/:id/access-blocks`: idem, devolve os
  ativos com motivo decifrado e grava `REPORT_ACCESS_BLOCKS_VIEWED` (ação nova, `{ count }`) antes da resposta.
- `POST /reports/:id/access-blocks/me` (`{ reason? }`): `readAny` + `resolve(…, 'reports.read')`; 204. Pessoa com
  alcance de leitura (Gestora, Analista atribuída, DPO).
- Transação do bloqueio: trava a denúncia (`FOR UPDATE`) → pessoa existe? (senão 409 `BLOCK_TARGET_INVALID`) → já
  bloqueada? (409 `ALREADY_BLOCKED`; o índice único é a garantia final, violação vira 409) → insere → se é a
  responsável, fecha a atribuição e zera `assigned_to_id` (com `REPORT_UNASSIGNED`) → `REPORT_ACCESS_BLOCKED` (`userId`,
  `self`). Motivo cifrado antes da transação (DEK obtida pelo `wrapped_dek` lido depois do `resolve`).
- Bloqueio permitido em qualquer status (o conflito vale também para ler denúncia encerrada); denúncia expurgada → 410
  (precisa da chave para o motivo; na autodeclaração sem motivo, também 410, por simplicidade e porque não há mais o
  que ler).

**Rationale**: a linha do tempo (CASE-07) precisa dos períodos de bloqueio; apagar a linha perderia o histórico. O
padrão é o mesmo de `report_assignments`.

**Alternatives considered**: tabela separada de eventos de bloqueio (duas fontes para a mesma regra); manter a PK
composta e reabrir a linha no rebloqueio (perde o período anterior); devolver o motivo na linha do tempo (exporia a
Analista e o DPO a dado sobre colegas sem necessidade).

## R7. Estado do caso e `allowedTransitions` (pedido 5 do front)

**Decision**:

```text
CaseTransition = {
  to: ReportStatus,
  requires: Array<'JUSTIFICATION' | 'OUTCOME'>,      // o que o pedido precisa trazer
  unmet: Array<'ASSIGNEE'>       // pré-condições ainda não atendidas (vazio = pode pedir já); a MSG-03 acrescenta 'REPORTER_MESSAGE'
}
ReportCaseState = {
  id, status, outcome, priority, assignedTo: { id, name } | null,
  dueAt, replyDueAt, overdue, closedAt, retentionUntil,
  allowedTransitions: CaseTransition[]
}
```

- `allowedTransitions` = regras de `transitionsFrom(status)` cuja habilidade a pessoa exerce sobre aquela denúncia
  (`allowsReport(reportScope(user, ability), facts)`), com `unmet` calculado pelos mesmos predicados da gravação
  (`assigned_to_id IS NOT NULL`). DPO: lista vazia.
- `src/modules/case-management/case-state.ts` só tem **funções puras e o SQL das colunas do estado** (sem provider
  Nest, sem importar módulo): `allowedTransitions(user, facts, row)`, `toCaseState(row, user, facts, now)` e a constante
  `CASE_STATE_COLUMNS`. O `ReportsQueryService` (detalhe) e os serviços do caso importam o arquivo direto; assim o
  `CaseManagementModule` importa o `ReportsModule` (pelo `REPORTS_CLOCK`) sem ciclo.
- O detalhe (`GET /reports/:id`) ganha `replyDueAt`, `retentionUntil` e `allowedTransitions` (aditivo; o front
  regenera o cliente). Toda escrita do caso responde 200 com `ReportCaseState` (o front pode trocar o cabeçalho do
  detalhe sem reler o relato, que gravaria outro `REPORT_VIEWED`).

**Rationale**: as regras ficam num lugar só (ponto 5 do README do front) e o front explica por que um botão está
desabilitado sem copiar a tabela.

**Alternatives considered**: devolver o `ReportDetail` inteiro nas escritas (decifra o relato e grava `REPORT_VIEWED`
a cada clique); só a lista de status (o front teria de copiar os requisitos).

## R8. Notas internas e linha do tempo

**Decision**:

- Notas: `POST` (`treatAny` + `resolve('reports.treat', { content: true })` + `authorize('treat')`), corpo `{ body }`
  1–5.000, não só espaços; id por `newRecordId()`, cifra com `internal_notes.body_enc:<id>` antes da transação; trilha
  `INTERNAL_NOTE_CREATED` (`INTERNAL_NOTE`, id da nota, metadata `{ reportId }`). `GET` (`readAny` +
  `resolve('reports.read', { content: true })` + `authorize('read')`), `paginate()` por id (ordem de criação),
  `pageQueryShape`; decifra a página com uma DEK; `INTERNAL_NOTES_VIEWED` (`REPORT`, id da denúncia, `{ count }`) antes
  da resposta. Notas permitidas em qualquer status não expurgado.
- Linha do tempo: `GET /reports/:id/history` (`readAny` + `resolve('reports.read', { content: true })` +
  `authorize('read')`), três consultas (histórico de status, atribuições, bloqueios) com nomes por `LEFT JOIN users`,
  juntadas e ordenadas por instante e id na aplicação; justificativas decifradas com uma DEK por pedido; `REPORT_VIEWED`
  (sem metadata, como no detalhe) antes da resposta. Sem paginação (exceção justificada: poucas dezenas de eventos por
  denúncia; teto de 1.000 eventos com 500 genérico e log só com o id se for excedido).
- Eventos:

```text
HistoryEvent =
  | { type: 'STATUS_CHANGED', at, actor, from: ReportStatus | null, to, outcome, justification: string | null }
  | { type: 'ASSIGNED',       at, actor, user: { id, name } }
  | { type: 'UNASSIGNED',     at, actor, user: { id, name } }       // actor = released_by (obrigatório)
  | { type: 'ACCESS_BLOCKED', at, actor, user: { id, name }, self: boolean }
  | { type: 'ACCESS_UNBLOCKED', at, actor, user: { id, name } }
actor = { type: 'STAFF', user: { id, name } } | { type: 'REPORTER' } | { type: 'SYSTEM' }
```

**Rationale**: o backlog pede uma linha do tempo única; a leitura decifra justificativas, então é auditada.
**Alternatives considered**: paginação composta sobre três tabelas (complexidade sem volume que a justifique).

## R9. Migration `CaseManagement`

**Decision**: migration à mão `src/database/migrations/1796400000000-CaseManagement.ts`:

- `report_assignments`: `released_by_id uuid` + FK; preenchimento defensivo antes do CHECK (linha encerrada sem autor
  recebe `assigned_by_id`; não há nenhuma em dev, nenhuma rota encerrava); CHECK `CHK_report_assignments_release`;
  índice único parcial
  `UQ_report_assignments_open`.
- `report_access_blocks`: `id uuid NOT NULL DEFAULT uuidv7()`, troca de PK (drop da composta, PK em `id`),
  `released_at`, `released_by_id` + FK; CHECK `CHK_report_access_blocks_release`; índice único parcial
  `UQ_report_access_blocks_active (report_id, user_id) WHERE released_at IS NULL`; índice `(user_id)` mantido.
- `reports`: CHECKs `CHK_reports_closed_at_when_closed`, `CHK_reports_retention_when_closed`,
  `CHK_reports_due_at_open`, com preenchimento defensivo antes (encerradas sem `closed_at` recebem o instante da última
  entrada no status encerrado ou `updated_at`; sem `retention_until`, o cálculo do R4 em SQL só nesta migration;
  `due_at` fora dos status com prazo vira nulo).
- `down()` desfaz tudo (rebloqueios duplicados de `(report_id, user_id)` são removidos, mantendo o ativo ou o mais
  recente, antes de recriar a PK composta). Nenhum enum recriado. Entidades atualizadas; `migration:generate` sem
  diferença.

## R10. Trilha e catálogo

**Decision**: metadata nova ou ajustada em `audit-metadata.schemas.ts`:

- `REPORT_ACCESS_BLOCKED`: `{ userId: uuid, self: boolean }`; `REPORT_ACCESS_UNBLOCKED`: `{ userId: uuid }`.
- `INTERNAL_NOTE_CREATED`: `{ reportId: uuid }`; `INTERNAL_NOTES_VIEWED`: `{ count }`.
- Nova ação `REPORT_ACCESS_BLOCKS_VIEWED` (`REPORT`, `{ count }`).
- `REPORT_STATUS_CHANGED`, `REPORT_PRIORITY_CHANGED`, `REPORT_ASSIGNED`, `REPORT_UNASSIGNED` como estão.
- Nenhuma habilidade nova; nenhum método de política novo (`triage`, `treat`, `read` e os `*Any` existem).
- Interface interna para a MSG-01: `CaseTransitions.apply(manager, { reportId, to, actor: { type: 'REPORTER' } |
{ type: 'STAFF', user }, outcome?, justificationEnc? })`, exportada pelo `CaseManagementModule`; com ator
  denunciante, só `AWAITING_REPORTER → UNDER_INVESTIGATION`, sem habilidade e sem escopo (a guarda do denunciante já
  prendeu a denúncia), e a trilha herda o ator do contexto (D46). Coberto por teste com fixture `@PublicApi` (só de
  teste, `test/support/fixtures/`) que chama o `apply` com ator denunciante: histórico `REPORTER` sem usuário, trilha com
  ator denunciante, IP e user-agent nulos; qualquer outra transição com ator denunciante → erro interno.

## R11. Gancho de teste para a corrida de escopo

**Decision**: o `TransitionService` lê o estado por um provider injetável `CASE_STATE_READER` (padrão: a leitura real).
O e2e de concorrência sobrescreve o provider (`overrideProvider`) por um que chama a leitura real e, antes de devolver,
executa um SQL do teste (retirar a atribuição, bloquear a analista, mudar o status) numa conexão própria. A gravação
condicionada que vem depois precisa responder 409 `REPORT_CHANGED` sem gravar histórico nem trilha. As duas transições
simultâneas usam `Promise.all` de duas requisições reais (20 repetições), sem gancho.
