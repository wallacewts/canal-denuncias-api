# Research: Mensagens entre denunciante e equipe

Base: `docs/tarefas/10-messages.md` (MSG-01 a MSG-05, com as notas das features 010 e 011), ADR até a D86, contratos
das features 007, 010 e 011, código existente (`src/modules/messages/entities/message.entity.ts`,
`src/modules/case-management/{case-transitions,report-state-machine,case-state,case-text-cipher,case-locks}.ts`,
`src/modules/public-tracking/{reporter-session.guard,public-status,tracking-throttle.guard}.ts`) e o que o portal já
valida (`canal-denuncias-web`: `tracking-messages.types.ts`, `tools/mock-api/server.mjs`,
`specs/003-report-tracking/contracts/mock-api-tracking.md`, T045; BREP-04 em `docs/tarefas/06-…`).

Nenhuma dependência nova. Nenhuma migration: a tabela `messages`, o CHECK `message_author_consistency`, o índice
`(report_id, created_at)` e o campo `messages.body_enc` em `ENCRYPTED_FIELDS` já existem desde o esquema inicial.

## R1. Envio do denunciante e volta de `AWAITING_REPORTER` (MSG-01)

**Decision**: `ReporterMessagesService.send(reportId, body)`:

1. (guardas) credencial (`ReporterSessionGuard`, 401/503) → limite de frequência (R5, 429/503);
2. (pipe) schema `{ body: requiredText(5000) }` (400 sem eco);
3. `id = newRecordId()`; `sealed = CaseTextCipher.seal(reportId, 'messages.body_enc', id, body)` **fora** da transação
   (503 do cofre sem gravar);
4. transação: `lockReport(m, reportId)` (`FOR UPDATE`, D81) → `reporterCanReply(toPublicStatus(status, outcome))`
   falso → 409 `REPORT_CLOSED` → teto do denunciante (R5, 409 `MESSAGE_LIMIT_REACHED`) → `INSERT messages` (autor
   `REPORTER`, sem pessoa, `created_at = REPORTS_CLOCK.now()` lido **depois** da trava, nunca antes da cifragem) → se `status = AWAITING_REPORTER`,
   `CaseTransitions.apply(m, { reportId, from: AWAITING_REPORTER, to: UNDER_INVESTIGATION, actor: { type: 'REPORTER' } })`
   → `MESSAGE_SENT`;
5. 201 com a mensagem pública (R3).

`lockReport` precisa ler também `outcome` (para `toPublicStatus`): acrescentar a coluna ao `LockedReport` (só leitura,
compatível com os usos da 011).

**Rationale**: a trava da denúncia serializa o envio com as transições da equipe: uma transição concorrente
(`UPDATE … WHERE status = :de`) espera a trava; depois do commit, o status já não é `AWAITING_REPORTER` e ela recebe 409
`REPORT_CHANGED` (D81). Na ordem inversa, o envio espera a transição e lê o status novo (encerrada → 409
`REPORT_CLOSED`). Duas mensagens simultâneas são serializadas: só a primeira muda o status. A gravação condicionada do
`apply` continua valendo como segunda barreira. `reporterCanReply` é a regra única exigida pela D77 e pelo AGENTS.md.

**Alternatives considered**: sem trava, só com a gravação condicionada (a mensagem poderia entrar numa denúncia que
acabou de ser encerrada, porque o `INSERT` não depende do status); trigger no banco recusando mensagem de denunciante em
denúncia encerrada (regra duplicada fora da função única, sem ganho com a trava); cifrar dentro da transação (proibido:
Vault fora de transação).

## R2. Envio da equipe e exigência da mensagem para `AWAITING_REPORTER` (MSG-03, D82)

**Decision (envio)**: `StaffMessagesService.send(user, id, body)`: `resolve(user, id, 'reports.treat', { content: true })`
(404/410) → `authorize(ReportsPolicy, 'treat')` (403) → `newRecordId` + cifragem fora da transação → transação:
`lockReport` → `!isOpen(status)` → 409 `REPORT_CLOSED` → `INSERT` (autor `STAFF`, `author_user_id = user.id`,
`created_at` lido do relógio depois da trava) →
`MESSAGE_SENT` → 201 com a mensagem administrativa. A rota declara `@Can(ReportsPolicy, 'treatAny')`.

**Decision (exigência)**: a tabela ganha a pré-condição `'REPORTER_MESSAGE'` em
`UNDER_INVESTIGATION → AWAITING_REPORTER`. Um único fragmento SQL, em `case-state.ts` (só funções puras, sem ciclo):

```sql
EXISTS (SELECT 1 FROM messages m
         WHERE m.report_id = <alias>.id AND m.author_type = 'STAFF'
           AND m.created_at > COALESCE((SELECT max(h.created_at) FROM report_status_history h
                                         WHERE h.report_id = <alias>.id AND h.to_status = 'UNDER_INVESTIGATION'),
                                        '-infinity'::timestamptz))
```

usado em três lugares: coluna `reporter_message` do `CASE_STATE_COLUMNS` (estado do caso), a mesma coluna na consulta
do detalhe (`ReportsQueryService.detail`, que monta o `CaseRow` à mão) e `andWhere` no `CaseTransitions.apply` quando a
regra tem a pré-condição. `allowedTransitions` passa a devolver `unmet: ['REPORTER_MESSAGE']` quando a coluna é falsa;
`TransitionService` responde 400 `REPORTER_MESSAGE_REQUIRED` depois do `ASSIGNEE_REQUIRED` (ordem da D80).

**Rationale**: uma só definição evita divergência entre o que o detalhe mostra e o que a gravação aceita (mesmo motivo do
`scopePredicateSql`, D81). Comparação estrita (`>`): "depois" do backlog; nos testes o relógio (`REPORTS_CLOCK`) avança
entre a entrada em investigação e a mensagem. Sem linha de histórico (dado preparado ou antigo), `-infinity` faz qualquer
mensagem da equipe valer, em vez de travar a denúncia.

**Concorrência**: o envio da equipe trava a denúncia; uma transição para `AWAITING_REPORTER` pedida ao mesmo tempo espera
a trava e, em READ COMMITTED, reavalia o `WHERE` com a foto do início do comando, em que a mensagem ainda não existe →
409 `REPORT_CHANGED` (conservador: nunca aceita sem mensagem; a pessoa repete). A mensagem nunca é apagada, então a
exigência não deixa de valer depois de atendida, exceto por nova entrada em investigação.

**Alternatives considered**: mensagem no corpo da transição (mistura MSG-03 com CASE-02, e o front já trata as duas em
telas separadas); `>=` (aceitaria, com relógio congelado, uma mensagem anterior à volta do denunciante); guardar
`last_investigation_at` em `reports` (coluna nova e migration para algo derivável do histórico, que tem índice
`(report_id, created_at)`).

## R3. Formato público: autor, data e id opaco (MSG-02)

**Decision**: `PublicMessage = { id, author: 'REPORTER' | 'TEAM', body, sentOn }`, exatamente as chaves que o portal
valida.

- `author`: `REPORTER` para `author_type = REPORTER`, `TEAM` para `STAFF`. Nenhum id ou nome de pessoa.
- `sentOn`: `toReporterDate(created_at)` (`AAAA-MM-DD`, America/Sao_Paulo, D69) para as duas partes.
- `id`: `messagePublicId(keys, messageId)` = HMAC-SHA-256 com a chave da nova finalidade `public-message-id`
  (`src/infra/auth/hmac-keys.ts`) sobre o UUID interno, primeiros 16 bytes em base64url (22 caracteres). Estável entre
  leituras e igual no 201 do envio.

**Rationale**: o UUID v7 embute o instante em milissegundos; devolvê-lo quebraria "nenhum horário na resposta" (teste do
backlog) — mesma razão de a D74 não pôr o id da denúncia na credencial. O HMAC é determinístico (o portal compara ids
para anunciar mensagens novas), não reversível sem a chave e não exige coluna nova. Trocar o `AUTH_HMAC_SECRET` só muda os
ids públicos (o portal trata tudo como novo uma vez), sem efeito no banco.

**Alternatives considered**: devolver o UUID interno (vaza o horário); posição na conversa (instável quando duas
mensagens são gravadas fora de ordem de `created_at`); UUID v4 próprio para a rota pública (coluna nova e migration; a
constituição fixa UUID v7 para registros); sem id (o portal exige `id`).

## R4. Leitura e marcação de lidas (MSG-02, MSG-04)

**Decision (pública)**: `GET /me/messages` lê todas as mensagens da denúncia (`ORDER BY created_at, id`, `LIMIT 2001`;
acima de 2.000 → erro genérico, como a linha do tempo da 011), decifra com uma chamada ao cofre (`openMany`), e numa
transação: `UPDATE messages SET read_at = now() WHERE report_id = $1 AND author_type = 'STAFF' AND read_at IS NULL`
(contagem) e `MESSAGES_VIEWED` (`REPORT`, id da denúncia, `{ count, marked }`) antes da resposta.

**Decision (administrativa)**: `GET /reports/:id/messages?after=&limit=` com `@Can(ReportsPolicy, 'readAny')`,
`resolve(…, 'reports.read', { content: true })`, `authorize('read')`, `paginate()` em ordem de id (como as notas),
decifragem com uma chamada; se a pessoa também tem `reports.treat` sobre a denúncia (mesma função de escopo:
`allowsReport(reportScope(user, 'reports.treat'), facts)`), na transação da trilha marca como lidas as mensagens
`REPORTER` da página (`id = ANY($ids) AND read_at IS NULL`); `MESSAGES_VIEWED` com `{ count, marked }`. A resposta mostra
o estado depois da marcação.

`StaffMessage = { id, author: { type: 'STAFF', user: { id, name } } | { type: 'REPORTER' }, body, createdAt, read }`
(mesma forma de ator da linha do tempo da 011).

**Rationale**: a marcação do lado público é o critério do backlog; a do lado administrativo só por quem trata evita que
a leitura do DPO (só leitura, D20) faça a responsável perder a resposta. Expor só `read` (booleano) e não `read_at`:
para mensagens da equipe, `read_at` é o instante em que o denunciante leu, um horário de atividade dele (mesma
preocupação do MSG-02); a trilha já guarda o instante exato para o Auditor (D25).

**Alternatives considered**: paginar a rota pública (o portal valida `{ items }` com chaves exatas e precisaria mudar;
o volume por denúncia é pequeno e tem teto, R5); marcar tudo da denúncia na leitura administrativa (marcaria mensagens que
a pessoa não viu numa página posterior); `readAt` exato na resposta administrativa (minimização).

## R5. Limite de frequência e teto do denunciante

**Decision**: `ReporterMessageThrottleGuard` no molde do `TrackingThrottleGuard` (D76), depois da guarda da credencial
(precisa do id da denúncia) e antes do pipe de validação e do serviço:

- contador por denúncia: chave `report:<HMAC(throttle-report, reportId)>` (nova finalidade de HMAC), padrão 10 envios a
  cada 15 min;
- contador global: padrão 120 por minuto;
- `RedisThrottlerStorage` com prefixo `reporter-messages` (testes com prefixo aleatório próprio), janela fixa, sem
  progressão; estourado → 429 `TOO_MANY_MESSAGES` com `Retry-After`, sem trilha; Redis indisponível → 503
  (`trackingUnavailable()`, nunca libera);
- números em `REPORTER_MESSAGE_RATE_LIMIT_{REPORT_LIMIT,REPORT_WINDOW_SECONDS,GLOBAL_LIMIT,GLOBAL_WINDOW_SECONDS}` no
  `env.schema.ts` e `.env.example`; token `REPORTER_MESSAGE_RATE_LIMITS`.
- Teto: no máximo 500 mensagens `REPORTER` por denúncia (`REPORTER_MESSAGE_CAP`, constante em
  `messages-policy.ts`), contado com a denúncia travada (R1); acima → 409 `MESSAGE_LIMIT_REACHED`.

O decorator `ReporterMessageRoute()` compõe `ReporterRoute()`, a guarda do limite e o `@ApiErrors` do 429, na ordem
certa (sem credencial: 401 sem contar).

**Rationale**: pedido explícito do usuário (limite de tamanho e de frequência sem identificar o denunciante). Contar por
derivação secreta do id da denúncia não identifica a pessoa (a denúncia já é pseudônima e o id não sai em claro para o
Redis); o global protege o cofre e o banco contra muitas credenciais em paralelo. A D15 deixa abuso fora do escopo "até
nova decisão" (princípio IX): esta é a segunda decisão restrita, como a D76, e vai para o ADR antes do código. O teto
dá tamanho máximo à leitura pública sem paginação e impede que um envio automatizado lento encha a conversa.

**Alternatives considered**: contar no banco (`count(*)` das mensagens recentes na transação: não protege o cofre, que é
chamado antes da transação, e mistura número de ambiente com SQL); limitar só pelo tamanho (não impede inundação); contar
por IP (proibido, princípio I); teto contando também a equipe (um denunciante abusivo poderia calar a equipe).

## R6. Escopo, rotas e não vazamento

**Decision**: rotas públicas `@PublicApi('me')` sem parâmetro de caminho (teste de convenção); rotas administrativas
`@AdminApi('reports')` com `@Can` (`treatAny` no envio, `readAny` na leitura), `resolve` antes de tudo (D59, D62).
Nenhuma habilidade, perfil ou método de política novo. Logs: os serviços não registram corpo; o teste de não vazamento
(`XQZ` e marcador longo) cobre logs capturados, `audit_logs.metadata`, corpos de erro (400, 409, 429) e colunas em claro.
Erros com `no-store` pelo filtro global (feature 010).

## R7. Trilha e catálogo

**Decision**: formatos novos em `audit-metadata.schemas.ts`:

- `MESSAGE_SENT` (`resourceType = MESSAGE`, `resourceId` = id da mensagem): `{ reportId: uuid }`.
- `MESSAGES_VIEWED` (`resourceType = REPORT`, `resourceId` = id da denúncia): `{ count: int ≥ 0, marked: int ≥ 0 }`.

Ator sempre pelo contexto (D46): rota pública → `REPORTER` sem IP nem user-agent; administrativa → `STAFF`. A volta de
`AWAITING_REPORTER` grava também `REPORT_STATUS_CHANGED` com ator denunciante (pelo `apply`). Recusas por limite e
validação não vão para a trilha (D76); negações de acesso seguem `ACCESS_DENIED` (feature 007).

## R8. Módulos

**Decision**: `MessagesModule` importa `PublicTrackingModule` (guarda, credenciais e `TRACKING_REDIS`, que passa a ser
exportado), `CaseManagementModule` (`CaseTransitions` e `CaseTextCipher`, que passa a ser exportado), `AccessControlModule`,
`AuditModule`, `ReportsModule` (`REPORTS_CLOCK`). `CaseManagementModule` não importa `MessagesModule`: a exigência da
MSG-03 é um fragmento SQL sobre a tabela, sem provider. Sem ciclo.

## R9. Testes e ambiente compartilhado

**Decision**: e2e com `createTestApp({ vault: 'api' })`, sessões reais por perfil (`test/case-management/support.ts`) e
acesso real do denunciante (`test/public-tracking/support.ts`: envio + abertura); `createMessagesApp()` sobrescreve
`REPORTER_MESSAGE_RATE_LIMITS` com prefixo aleatório e números altos (para que as outras suítes não esbarrem no global
compartilhado nem no da API de dev em watch) e o `REPORTS_CLOCK`. A suíte do limite usa prefixo próprio e números
pequenos e limpa só as próprias chaves. Corridas com 20 repetições e as duas requisições disparadas juntas. Os testes da
011 que pedem `UNDER_INVESTIGATION → AWAITING_REPORTER` passam a preparar uma mensagem da equipe (fábrica
`createMessage`). Uma suíte e2e por vez no stack de dev; nada de parar ou recriar containers.
