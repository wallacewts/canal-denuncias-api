# Research: Acompanhamento público da denúncia por protocolo e chave

Decisões técnicas da feature 010, conferidas em 2026-11-28 no código das features 001 a 009 (`AccessKeyHasher`,
`canonicalAccessKey`, `ReportCredentials`, `toReporterDate`, `REPORTS_CLOCK`, `AuditService`, `AuditContextInterceptor`,
`RedisThrottlerStorage`, `RedisConnection`, `AuthThrottleGuard`, `hmac-keys.ts`, `env.schema.ts`, `computeDeadlines`,
fábricas de teste e o teste de tempo da feature 007), no schema atual (`reports`, `report_status_history`), no contrato
do front (`tracking.types.ts`, `tracking.api.ts`, `normalize-protocol.ts`, `tools/mock-api/server.mjs`,
`specs/003-report-tracking/contracts/*.md`) e nas respostas do usuário (Q1 a Q5, 2026-11-28). As decisões novas viram
linhas no `docs/adr/README.md` a partir do próximo número livre (hoje D74), conferido na primeira tarefa.

## R1. Credencial do denunciante: valor opaco no Redis (Q5)

O backlog previa um token assinado com `sub` = id da denúncia. O id é UUID v7 e embute o instante exato do envio; uma
credencial vazada poderia ser cruzada com logs de rede pelo horário. Decisão do usuário: credencial opaca.

**Decision**:

- Emissão: `randomBytes(32).toString('base64url')` (256 bits, 43 caracteres `[A-Za-z0-9_-]`).
- Armazenamento: Redis (`RedisConnection` existente), chave `tracking:session:<HMAC-SHA-256 hex(chave 'reporter-session',
token)>`, valor = id da denúncia, `SET … PX <ttl> NX`, TTL de 15 minutos, sem renovação (nenhuma leitura estende).
  Nova finalidade `reporter-session` em `HMAC_PURPOSES` (`src/infra/auth/hmac-keys.ts`). O token em claro nunca é
  gravado, registrado ou devolvido de novo.
- Validade em `src/modules/public-tracking/reporter-session-policy.ts` (`REPORTER_SESSION_TTL_MS = 15 min`), injetada
  pelo provider `REPORTER_SESSION_TTL` para os testes encurtarem (expiração real do Redis, sem relógio falso).
- `expiresAt` = `REPORTS_CLOCK.now() + TTL`, ISO 8601 em UTC.
- Guarda `ReporterSessionGuard` (`CanActivate`), aplicada pelo decorator `ReporterRoute()`: lê só `Authorization`
  (esquema `Bearer`, sem cookie); formato fora de `^[A-Za-z0-9_-]{43}$` → 401 sem consultar nada; senão `GET` da chave;
  sem valor → 401; com valor, confere a denúncia (existe e `shredded_at` nulo) → senão 401; põe
  `{ reportId, tokenKey }` na requisição (o `tokenKey` é o HMAC, para o encerramento). Erro do Redis → 503.
- O segredo `REPORTER_TOKEN_SECRET` deixa de existir (schema do ambiente, `.env.example`, Compose, CI, ambiente de teste,
  contrato de variáveis). O schema do ambiente é `z.object` (descarta variáveis a mais), então um ambiente que ainda a
  defina continua subindo.

**Rationale**: nenhuma informação da denúncia ou do horário sai do servidor; revogação vira `DEL`; não há segredo de
assinatura a girar. O HMAC impede que quem lê o Redis use as chaves como credenciais. A área administrativa continua só
com a sessão por cookie (D53): nenhum provider de Bearer é registrado no guard global.

**Alternatives considered**: JWT HS256 com `JwtSigner`/`JwtVerifier` (proposta anterior, recusada pelo usuário por
expor o UUID v7); guardar o token em claro como chave (quem lê o Redis teria credenciais válidas); tabela no Postgres
(escrita e limpeza para algo efêmero).

**Risco aceito**: quem lê o Redis vê os ids das denúncias com acesso aberto e o tempo restante (horário aproximado do
acesso); a trilha já guarda o horário exato do acesso concedido (D25).

## R2. Verificação em tempo constante e resposta única

**Decision**: um único caminho, com o mesmo trabalho para todo pedido que passe no limite e na validação.

1. Schema `strictObject({ protocol: requiredText(40), accessKey: requiredText(80) })`, com `text({ min: 1, max })` e
   `refine` de "não só espaços" (mensagem fixa, sem valor). Formato do protocolo **não** é validado no schema.
2. `canonicalProtocol()` em `src/modules/reports/protocol.ts`: maiúsculas, sem espaços nem hífens; com `DV` + 10
   caracteres alfanuméricos, devolve `DV-XXXXX-XXXXX`; senão, o texto compacto.
3. Uma consulta: `id`, `access_key_hash` (por `addSelect`), `shredded_at` por `protocol`.
4. Uma verificação argon2id, sempre, contra o hash real ou um **hash fictício** gerado no `onModuleInit` com os mesmos
   parâmetros. Concedido = encontrou, não expurgada e hash confere.
5. Uma transação com um registro na trilha: `REPORTER_ACCESS_GRANTED` (`REPORT`, id) ou `REPORTER_ACCESS_DENIED`
   (`REPORT`, sem id, sem metadata). Falha na trilha → 500 genérico, nenhuma credencial.
6. Concedido: grava a credencial no Redis (R1) e responde 200 `{ token, expiresAt }`. Redis indisponível → 503 (a trilha
   já registrou o acesso concedido; nenhuma credencial é entregue). Negado: `DomainError` 401 `INVALID_CREDENTIALS` com
   mensagem fixa.

Teste de tempo `test/public-tracking/access-denied.timing-spec.ts` (`npm run test:timing`): 40 amostras alternadas de
inexistente, chave errada e expurgada; diferença das medianas < 10% da menor (piso de 1 ms). E2e compara status, corpo
sem `requestId` e cabeçalhos (exceto `Date` e o identificador da requisição) dos quatro casos e conta as consultas SQL.

**Rationale**: o argon2id (~100 ms) domina; executá-lo sempre elimina o oráculo de tempo. A escrita na trilha em todo
desfecho iguala o trabalho do banco (técnica do D57 e do D59).

**Alternatives considered**: pular o argon2id sem denúncia (oráculo); 400 para protocolo malformado (resposta
diferente); não auditar recusas.

## R3. Limite de tentativas sem identificar a pessoa (Q3)

O AGENTS.md manda "rota nova de entrada passa pelo `AuthThrottleGuard`", que conta por IP: proibido na área pública
(princípio I). Atrás do proxy do portal, o IP é sempre o do proxy (D38).

**Decision**: `TrackingThrottleGuard` próprio, só em `POST /tracking/sessions`, sobre o `RedisThrottlerStorage`
(prefixo `tracking`), com dois contadores de janela fixa incrementados a cada tentativa:

- **Por protocolo**: `protocol:<HMAC-SHA-256(chave 'throttle-protocol', canonicalProtocol(protocolo))>`; corpo sem
  protocolo em texto conta em `protocol:none`.
- **Global**: `global`.
- Padrões: `TRACKING_RATE_LIMIT_PROTOCOL_LIMIT` 10, `TRACKING_RATE_LIMIT_PROTOCOL_WINDOW_SECONDS` 900,
  `TRACKING_RATE_LIMIT_GLOBAL_LIMIT` 60, `TRACKING_RATE_LIMIT_GLOBAL_WINDOW_SECONDS` 60
  (`tracking-rate-limits.ts`, provider `TRACKING_RATE_LIMITS` substituível nos testes com prefixo exclusivo).
- Estourou qualquer um: 429 `TOO_MANY_ATTEMPTS` com `Retry-After` (maior tempo restante), antes do pipe e do serviço.
- Redis indisponível → 503. Sem bloqueio progressivo.

**É a nova decisão sobre abuso que o princípio IX exige** ("Spam/abuso … fora do escopo até nova decisão"), restrita à
rota de entrada do acompanhamento; o envio de denúncias continua sem limite (D15).

**Risco aceito (trilha)**: cada tentativa que passa no limite grava um `REPORTER_ACCESS_DENIED`. Com 60 por minuto,
um ataque contínuo grava no máximo cerca de 86 mil registros por dia (~31 milhões por ano), guardados por 5 anos (D49).
O limite global também pode ser esgotado de propósito, bloqueando o acompanhamento por até 1 minuto por janela.

**Alternatives considered**: `AuthThrottleGuard` (IP: proibido); throttlers nomeados no `ThrottlerModule` (o
`AuthThrottleGuard` aplicaria todos); só global; limite no nginx por IP (recomendação de infraestrutura, fora daqui).

## R4. Status público, desfecho, `canReply` e linha do tempo (Q1)

**Decision**: funções puras em `src/modules/public-tracking/public-status.ts`:

- `toPublicStatus(status, outcome)`: `RECEIVED` → `RECEIVED`; `IN_TRIAGE`, `UNDER_INVESTIGATION` → `IN_REVIEW`;
  `AWAITING_REPORTER` → `AWAITING_REPORTER`; `INVALID` → `CLOSED`; `CONCLUDED` → `CONCLUDED`; `ARCHIVED` → `CONCLUDED`
  com desfecho, `CLOSED` sem. `switch` exaustivo.
- `publicOutcome(publicStatus, outcome)`: desfecho só em `CONCLUDED`.
- `reporterCanReply(publicStatus)`: `RECEIVED`, `IN_REVIEW`, `AWAITING_REPORTER`. Exportado para a MSG-01.
- `buildTimeline(history)`: ordem `(created_at, id)`; `ARCHIVED` herda o status público anterior; repetições
  consecutivas descartadas; `{ on: toReporterDate(createdAt), status }`.

**Rationale**: o mapeamento literal mostraria uma denúncia inválida arquivada como "Concluída" sem desfecho. Colapsar
repetições evita expor transições internas.

## R5. Prazo de resposta gravado e desfecho obrigatório (Q2, achado D1)

**Decision**: migration à mão `ReporterTracking`:

- `reports.reply_due_at timestamptz NULL` e CHECK `CHK_reports_reply_due_at_awaiting`:
  `("status" = 'AWAITING_REPORTER') = ("reply_due_at" IS NOT NULL)`. Antes do CHECK, preenchimento defensivo de linhas já
  em `AWAITING_REPORTER`: `created_at` da última linha de histórico para o status (ou `received_at`) +
  `reporter.replyDeadlineDays` dias, lido da tabela `settings` por SQL **só nesta migration** (os módulos continuam lendo
  só pelo `SettingsService`; comentário no arquivo).
- CHECK `CHK_reports_concluded_has_outcome`: `"status" <> 'CONCLUDED' OR "outcome" IS NOT NULL`. Conferido em
  2026-11-28: nenhuma linha viola no banco de desenvolvimento (só uma denúncia `RECEIVED`); se um banco tiver dado que
  viole, a migration falha com a mensagem do CHECK e a regra fica para a CASE-01.
- `down()` remove os dois CHECKs e a coluna.

A PUB-03 só lê; a CASE-01 grava `reply_due_at` com `computeDeadlines(...).reporterReplyDueAt` e limpa ao sair do status
(critério no backlog `09-case-management.md`). As fábricas preenchem `reply_due_at` em `AWAITING_REPORTER`.

**Alternatives considered**: calcular na leitura (instável, contra D65); CHECK de mão única.

## R6. Encerramento do acesso (PUB-04, Q4)

**Decision**: `DELETE /api/public/v1/tracking/sessions/current` com `ReporterRoute()`: `DEL` da chave do token usado, 204. Redis indisponível → 503. Sem trilha. Outra credencial da mesma denúncia continua até expirar.

## R7. Andamento: leitura e trilha

**Decision**: `ReporterTrackingService.report(reportId)`: uma consulta da denúncia com a categoria e uma do histórico,
sem coluna cifrada nem Vault; `REPORTER_REPORT_VIEWED` (`REPORT`, id) antes de responder (falha → 500).

## R8. Contrato e convivência com o front

- Respostas exatamente nos formatos de `toAccessGrant` e `toTrackingReport` do portal, conferidos por e2e que importa
  `tracking.types.ts` (pulado sem o repositório do front).
- `POST /tracking/sessions` responde 200, como o simulador.
- OpenAPI: esquema de segurança `bearer` (`addBearerAuth` com `bearerFormat: 'opaque'`, nome `reporter`) em
  `src/scripts/export-openapi.ts` e `src/app.setup.ts`, aplicado pelo `ReporterRoute()` (`@ApiBearerAuth('reporter')`);
  `@ApiErrors` documenta 400/401/429 e `@ApiResponse` os 503 (o mapa de `ApiErrors` não tem 503 e `src/common/http`
  não muda).
- A tela do front chama `GET`/`POST /me/messages`, que só virão com MSG-01/MSG-02, e não chama o encerramento.

## R9. Testes de expiração

O TTL é do Redis (tempo real). Os e2e de expiração sobem o app com `REPORTER_SESSION_TTL` curto (por exemplo 1,5 s) e
esperam a expiração; `expiresAt` é conferido pelo `REPORTS_CLOCK` de teste.

## R10. Logs e não vazamento

O logger já descarta IP, cabeçalhos (inclusive `Authorization`), query e corpo. E2e com `LogCapture`: protocolo, chave
(inclusive trechos de 3 caracteres), credencial e IPs de `X-Forwarded-For` ausentes de logs, `audit_logs`, corpos de
erro e chaves do Redis.

## Decisões novas (resumo para o `docs/adr/README.md`)

| #   | Tema                                | Decisão                                                                                                                                                                                                                                    |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D74 | Credencial do denunciante           | Valor aleatório opaco de 256 bits em base64url; no Redis só o HMAC (finalidade `reporter-session`) → id da denúncia, TTL de 15 min sem renovação; guard próprio só nas rotas do denunciante; sem JWT e sem `REPORTER_TOKEN_SECRET` (R1)    |
| D75 | Acesso em tempo constante           | 1 consulta, 1 argon2id (hash fictício pré-calculado) e 1 registro na trilha em todo pedido que passa no limite e na validação; 401 único; `test:timing` (R2)                                                                               |
| D76 | Limite de tentativas do denunciante | Sem IP: por protocolo (HMAC `throttle-protocol`, 10/15 min) e global (60/min), janela fixa no Redis, sem progressão; 429 `TOO_MANY_ATTEMPTS`; nova decisão sobre abuso do princípio IX, só na rota de entrada; risco da trilha aceito (R3) |
| D77 | Status público e linha do tempo     | `ARCHIVED` herda o status público anterior (`CONCLUDED` com desfecho, `CLOSED` sem); linha do tempo só com datas, sem repetição consecutiva; `reporterCanReply` para a MSG-01 (R4)                                                         |
| D78 | Prazo de resposta e desfecho        | `reports.reply_due_at` com CHECK de equivalência com `AWAITING_REPORTER`, gravado pela CASE-01; CHECK de desfecho obrigatório em `CONCLUDED` (R5)                                                                                          |
| D79 | Encerramento do acesso              | `DELETE /tracking/sessions/current` apaga a chave da credencial; sem Redis, 503 na abertura, guarda e encerramento (R6)                                                                                                                    |
