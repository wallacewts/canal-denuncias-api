# Research: Retenção, expurgo e legal hold (feature 016)

Decisões novas viram as linhas D113 a D118 do `docs/adr/README.md` (antes do código, princípio IX).

## R1 · Expurgo em duas fases, idempotente (D113)

**Decisão**: o expurgo de uma denúncia tem três passos.

1. **Início** (uma instrução, sem transação explícita):
   `UPDATE reports SET shredding_started_at = COALESCE(shredding_started_at, $now) WHERE id = $1 AND shredded_at IS NULL
AND (shredding_started_at IS NOT NULL OR (retention_until <= $now AND legal_hold = false)) RETURNING id`. Nenhuma
   linha → a denúncia é pulada (hold ligado no meio, já expurgada por outra execução, prazo mudado por teste). A partir
   daqui o legal hold é recusado com 409 `REPORT_SHREDDING` (a gravação do hold é condicionada a
   `shredding_started_at IS NULL`, na mesma linha travada).
2. **Storage**: `AttachmentsService.deleteAllForReport(id)` (D100: idempotente, objeto ausente não é erro), fora de
   transação.
3. **Transação**: `SELECT ... FOR UPDATE` na denúncia; se `shredded_at` já existe ou `shredding_started_at` é nulo, sai
   sem nada (outra execução terminou). Senão, `DELETE` em `attachments` (antes das mensagens, por causa de
   `message_id`), `messages`, `internal_notes`, `report_access_blocks`, `report_legal_hold_events`;
   `IdentityVaultService.deleteAllForReport(manager, id)` (pedidos e identificação, D107); `UPDATE
report_status_history SET justification_enc = NULL`; `UPDATE reports SET content_enc = NULL, wrapped_dek = NULL,
access_key_hash = 'SHREDDED', shredded_at = $now, updated_at = now()`; `REPORT_SHREDDED` com as contagens.

A seleção de uma execução pega `shredded_at IS NULL AND retention_until IS NOT NULL AND (shredding_started_at IS NOT NULL
OR (retention_until <= $now AND NOT legal_hold))` por keyset `(retention_until, id)` em lotes de 50, com o instante
fixado no início; cada denúncia é visitada uma vez por execução (o cursor avança mesmo se ela falhar).

**Por quê**: o backlog manda apagar o storage antes da transação (as linhas guardam as chaves dos objetos e permitem
repetir). Sem o marcador de início, um hold ligado entre o passo 2 e o 3 deixaria a denúncia "protegida" sem os anexos.
Com ele, o hold só vale antes de qualquer destruição, e uma execução interrompida em qualquer ponto é retomada pela
seguinte (inclusive se o hold seria ligado depois). Destruir `wrapped_dek` (e a linha da identificação com a DEK dela)
torna irrecuperável qualquer resto cifrado: é o crypto-shredding.

**Alternativas**: S3 dentro da transação com a linha travada (rede segurando trava; se o commit falhar, um hold ligado
antes da repetição deixaria os anexos perdidos); apagar a linha da denúncia (perde a estatística e quebra o 410); marcar
com status novo (mexe na máquina de estados e nos CHECKs da 011).

## R2 · Uma execução por vez, agendamento e CLI (D114)

**Decisão**:

- Dois job schedulers do BullMQ (D30, padrão da D112) na fila `maintenance`, registrados no bootstrap de cada instância
  (idempotente, em segundo plano, Redis fora só gera log): `retention-purge` (`RETENTION_PURGE_CRON`, padrão
  `0 3 * * *`) e `retention-cleanup` (`RETENTION_CLEANUP_CRON`, padrão `30 3 * * *`), `tz` `America/Sao_Paulo`, `off`
  remove. Payload vazio.
- Processador `RetentionProcessor` (`WorkerHost`, `concurrency: 1`) no processo da API, em toda instância, com
  `systemJob` (ator sistema).
- Cada rotina pega uma trava consultiva de sessão do Postgres (`pg_try_advisory_lock`, chave fixa por rotina) numa
  conexão própria; ocupada → `{ skipped: true }` sem trilha, só log. Cobre agendada + manual, duas instâncias e job
  reprocessado por travamento.
- Comando de CLI `retention-run` (`--cleanup` para a limpeza; `--timeout <segundos>`, padrão 600): enfileira um job
  avulso na mesma fila (`attempts: 1`), espera o resultado (`QueueEvents`) e imprime uma linha JSON com os totais;
  código 0 ou 1, mensagem fixa. A CLI importa só o `QueueModule` (sem worker).

**Por quê**: o BullMQ já garante um disparo por horário em qualquer número de instâncias (D30, sem `@nestjs/locks`); a
trava no banco protege o que a fila não cobre (execução manual concorrente). Rodar o expurgo dentro da CLI exigiria
montar o `AttachmentsModule`, que traz o processador de órfãos (um worker dentro da CLI) e o resto do pipeline de
anexos; pela fila, há um único caminho de execução, o mesmo nos testes.

**Alternativas**: `@nestjs/schedule` + `@nestjs/locks` (D30 já decidiu o contrário; dependência nova); CLI executando
direto com um módulo próprio só com storage (duplicaria o `deleteAllForReport` da D100); job sem trava (manual e agendado
juntos fariam trabalho dobrado, ainda que correto pelas travas de linha).

## R3 · Legal hold (D115)

**Decisão**:

- `reports.legal_hold boolean NOT NULL DEFAULT false` (RET-03) e tabela `report_legal_hold_events` (id UUID v7 gerado na
  aplicação, `report_id`, `legal_hold` (novo estado), `actor_user_id`, `justification_enc`, `created_at`).
- `PUT /api/admin/v1/reports/:id/legal-hold` com `{ legalHold: boolean, justification }` (texto obrigatório até 2.000,
  não em branco, como as justificativas da 011): `@Can(RetentionPolicy, 'manage')`, `resolve(user, id,
'retention.manage', { content: true })` (404 fora do escopo/bloqueado, 410 expurgada), `authorize(RetentionPolicy,
'manageReport')`. Estado igual ao pedido → 200 com o estado, sem gravar (nem cifrar). Senão: justificativa cifrada pelo
  `CaseTextCipher` (AAD `report_legal_hold_events.justification_enc:<id>`) antes da transação; na transação, trava da
  denúncia, 410 se expurgada, 409 `REPORT_SHREDDING` se o expurgo começou, reconfere o estado (igual → 200 sem gravar),
  grava coluna e evento e `LEGAL_HOLD_CHANGED` (`{ legalHold }`). Resposta `{ legalHold }`.
- `GET /api/admin/v1/reports/:id/legal-hold`: mesmo acesso; estado e eventos (até 200, mais recentes primeiro, sem
  paginação) com autor (`id`, `name`) e justificativa decifrada (uma chamada ao Vault); grava `LEGAL_HOLD_VIEWED`
  (`{ count }`, ação nova) antes de responder.
- Caixa e detalhe (`reportSummarySchema`) ganham `legalHold: boolean` (selo da BCASE-08), para todos do escopo.
- Hold vale em qualquer status não expurgado (inclusive aberta).

**Por quê**: a coluna mantém a seleção do expurgo e o selo da caixa numa leitura simples (e o CHECK "expurgo só sem
hold"); o histórico guarda quem e por quê. A justificativa é pedida pelo front (BCASE-08); só o DPO a lê (é quem aplica e
retira e já lê todo o conteúdo, D20), e a leitura vai para a trilha (princípio V). `retention.manage` já é só do DPO,
com escopo e bloqueio (feature 007), e os métodos `manage`/`manageReport` da política já existem.

**Alternativas**: só a tabela de eventos com `EXISTS` (o backlog pede a coluna e o CHECK precisa dela); justificativa na
linha do tempo da 011 (todos do escopo leriam; o módulo está em mudança por outro trabalho); justificativa opcional
(diverge da BCASE-08); `409` para estado repetido (PUT idempotente é mais simples para o front).

## R4 · Próximos expurgos (D116)

**Decisão**: `GET /api/admin/v1/retention/upcoming?days=30&limit=&after=` com `@Can(RetentionPolicy, 'manage')`.
`days` inteiro de 1 a 365 (padrão 30). Filtro `shredded_at IS NULL AND retention_until IS NOT NULL AND retention_until
<= agora + days`, escopo por `scopePredicateSql(user, 'retention.manage', 'r')` no `WHERE` (bloqueio exclui). Itens
`{ id, protocol, category: { id, code, name }, status, outcome, retentionUntil, legalHold }`, ordem `retention_until,
id`, cursor composto opaco pelo `paginateByDue` generalizado (coluna como parâmetro; mesmo formato de cursor da D71),
`limit` 1..100 (padrão 20). Inclui vencidas não expurgadas e as com hold (marcadas). Sem registro na trilha (RET-04: só
metadados) e sem conteúdo.

**Por quê**: a BADM-08 precisa do id (atalho para o hold) e do estado do hold; a ordem por data é a do uso. O
`paginateByDue` já resolve keyset por instante com microssegundos; generalizar a coluna evita um terceiro paginador.

**Alternativas**: `paginate()` por id (ordem errada para a tela); `OFFSET` (proibido); excluir as com hold (o DPO perde a
visão do que está suspenso e o atalho para retirar).

## R5 · Limpeza de dados auxiliares (D117)

**Decisão**: rotina `retention-cleanup` (mesma trava e processador): `DELETE FROM sessions WHERE expires_at < $corte OR
last_active_at < $corte` (`$corte` = agora − 30 dias) e `UPDATE identity_reveal_requests SET status = 'EXPIRED' WHERE
status = 'APPROVED' AND expires_at <= $agora`, numa transação com um `RETENTION_CLEANUP_RUN` (ação nova, `{
sessionsDeleted, revealRequestsExpired }`, recurso `system`). Códigos de recuperação usados já são apagados no uso
(`PgMfaStore`, feature 006) e sessões revogadas no logout/revogação: nada a fazer, registrado aqui.

**Por quê**: o status efetivo já mostrava `EXPIRED` na leitura (D103); gravar tira o `APPROVED` vencido do banco. O
CHECK da 014 aceita `EXPIRED` com decisor e janela. Sessões com mais de 30 dias de vencidas não servem nem para a revisão
de acessos (a trilha guarda os eventos de login).

**Alternativas**: um registro de trilha por pedido expirado (ruído; o pedido já tem os eventos de decisão); apagar
sessões vencidas na hora (o backlog pede 30 dias).

## R6 · Marcador da chave, CHECKs, acompanhamento e trilha (D118)

**Decisão**:

- Marcador `SHREDDED` em `access_key_hash`; CHECK `CHK_reports_access_key_hash_argon2id` passa a `access_key_hash LIKE
'$argon2id$%' OR (shredded_at IS NOT NULL AND access_key_hash = 'SHREDDED')`.
- CHECK `CHK_reports_shredded_no_content` (migration `RetentionShreddedCheck`): expurgada ⇒ relato e DEK nulos. A
  garantia fica no banco e no serviço; as suítes simulam o expurgo pela fábrica `markShredded` (decisão do usuário
  sobre o achado F1 do analyze).
- CHECK `CHK_reports_shredding_not_held`: expurgo iniciado ⇒ sem hold e com `retention_until`.
- Índice parcial `IDX_reports_retention_pending (retention_until, id) WHERE shredded_at IS NULL` (seleção do expurgo e
  lista).
- O acompanhamento (D75) verifica a chave contra o hash fictício quando a denúncia está expurgada (mesmo custo, nunca
  tenta ler o marcador como argon2id).
- Metadata: `REPORT_SHREDDED` `{ attachments, messages, notes, revealRequests, identity }` (inteiros);
  `RETENTION_RUN` `{ shredded, failed }`; `LEGAL_HOLD_CHANGED` `{ legalHold }`; `LEGAL_HOLD_VIEWED` `{ count }`;
  `RETENTION_CLEANUP_RUN` `{ sessionsDeleted, revealRequestsExpired }`. Logs só com id da denúncia, contagens e nome do
  erro.
- Backups (D26): o expurgo não os alcança; o README de operação e o RIPD registram o risco.

**Por quê**: o banco é a última linha de defesa (princípio VI): o marcador só existe em expurgada e o expurgo não começa com
hold. O marcador não é um hash válido e não colide com o formato argon2id.

**Alternativas**: marcador no formato `$argon2id$...` (passaria no CHECK antigo, mas esconderia o estado e poderia ser
lido como hash); hash aleatório novo (indistinguível de uma denúncia viva).
