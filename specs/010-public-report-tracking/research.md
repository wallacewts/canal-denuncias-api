# Research: Acompanhamento público da denúncia por protocolo e chave

Decisões técnicas da feature 010, conferidas em 2026-11-28 no código das features 001 a 009 (`AccessKeyHasher`,
`canonicalAccessKey`, `ReportCredentials`, `toReporterDate`, `REPORTS_CLOCK`, `AuditService`, `AuditContextInterceptor`,
`RedisThrottlerStorage`, `AuthThrottleGuard`, `hmac-keys.ts`, `env.schema.ts`, `computeDeadlines`, fábricas de teste e
o teste de tempo da feature 007), no pacote `@nestjs/authentication` 0.1.8 instalado (`JwtSigner`, `JwtVerifier`), no
schema atual (`reports`, `report_status_history`) e no contrato do front (`tracking.types.ts`, `tracking.api.ts`,
`normalize-protocol.ts`, `tools/mock-api/server.mjs`, `specs/003-report-tracking/contracts/*.md`). As decisões novas
viram linhas no `docs/adr/README.md` a partir do próximo número livre (hoje D74), conferido na primeira tarefa.

## R1. Credencial do denunciante

O backlog pede um token de 15 minutos, `sub` = id da denúncia, audiência `reporter`, segredo próprio de 32 bytes ou
mais, entregue no corpo e guardado pelo portal só em memória (D39). A variável `REPORTER_TOKEN_SECRET` já é exigida e
validada (mínimo 32 bytes, diferente de `SESSION_SECRET` e de `AUTH_HMAC_SECRET`) desde a feature 001.

**Decision**: JWT compacto HS256 emitido e verificado pelas classes `JwtSigner` e `JwtVerifier` do
`@nestjs/authentication` 0.1.8 (já instalado em versão exata, D53), construídas diretamente num provider do módulo
`public-tracking`, **sem** ligar a opção `accessToken` do `AuthenticationModule` e **sem** `JwtBearerProvider`.

- Assinatura: chave `REPORTER_TOKEN_SECRET`, `alg` HS256, `issuer` `canal-denuncias-api`, `audience` `reporter`,
  cabeçalho `typ` `reporter+jwt`, `ttl` de 15 minutos fixo no código (`reporter-token-policy.ts`, como
  `session-policy.ts` faz para a equipe; o backlog fixa o valor). O `JwtSigner` acrescenta `iat`, `exp` e `jti`
  aleatório; a aplicação passa só `sub`.
- Verificação: `algorithms: ['HS256']`, mesmo `issuer`, `audience` e `type`, `required: ['sub', 'exp', 'iat', 'jti']`,
  tolerância 0, `now` do `REPORTS_CLOCK`. Qualquer `JwtError` vira o mesmo 401; `sub` precisa ser UUID.
- `expiresAt` = `new Date(exp * 1000).toISOString()` (segundos inteiros, idêntico ao `exp` da credencial).
- Guard próprio, `ReporterTokenGuard` (`CanActivate`), aplicado por um decorator `ReporterRoute()` só nas rotas do
  denunciante; lê só o cabeçalho `Authorization` (esquema `Bearer`, sem cookie), verifica, confere a denúncia (existe e
  não expurgada) e a revogação (R6) e põe `{ reportId, jti, exp }` na requisição. O controller nunca recebe id da URL.

**Rationale**: zero dependência nova; implementação mantida pelo mesmo pacote já auditado para a equipe, com amarração
algoritmo × chave contra confusão de chave, recusa de `none` e checagem de claims. Não ligar a opção `accessToken`
garante que a área administrativa continua só com a sessão por cookie (D53, AGENTS.md): nenhum provider de Bearer
existe no guard global, então a credencial do denunciante numa rota administrativa é ignorada e dá 401 como sem
identidade.

**Alternatives considered**:

- `@nestjs/jwt` ou `jose`: dependência nova sem ganho sobre o pacote já fixado.
- `JwtBearerProvider` no `AuthenticationModule`: registraria Bearer no guard global, que também atende a área
  administrativa (contra D53).
- Token opaco aleatório guardado no Redis (chave = HMAC do token): revogação natural e sem o id da denúncia no cliente,
  mas cria estado no servidor para toda leitura e foge do texto do backlog (`sub`, audiência, segredo). Fica como
  alternativa se o usuário não aceitar o id na credencial (pergunta Q5).
- HMAC escrito à mão com `node:crypto`: formato caseiro (princípio III pede não ter criptografia caseira).

**Nota de anonimato**: o id é UUID v7 e embute o instante de criação em milissegundos. A credencial só existe na memória
do portal e no cabeçalho das rotas `/me/*` do próprio denunciante e nunca vai a log (o logger já descarta cabeçalhos);
quem a tem já tem o acesso. Risco baixo, registrado na spec e levado ao usuário.

## R2. Verificação em tempo constante e resposta única

Critérios: protocolo inexistente também verifica um hash fictício; erro sempre 401 genérico, inclusive denúncia
expurgada; o pedido da feature exige respostas iguais e no mesmo tempo para protocolo inexistente e chave errada.

**Decision**: um único caminho, com o mesmo trabalho para todo desfecho que passe na validação.

1. Schema `strictObject({ protocol: text({ max: 40 }), accessKey: text({ max: 80 }) })` (só tipo e tamanho; 400 sem eco).
   Formato do protocolo **não** é validado no schema: um 400 por formato daria uma resposta diferente.
2. `canonicalProtocol()` (novo, em `src/modules/reports/protocol.ts`, ao lado de `canonicalAccessKey`): maiúsculas, sem
   espaços nem hífens; com `DV` + 10 caracteres alfanuméricos, devolve `DV-XXXXX-XXXXX`; senão, o texto compacto (como o
   `normalizeProtocol` do portal).
3. Uma consulta: `SELECT id, access_key_hash, shredded_at FROM reports WHERE protocol = $1` (com `addSelect` do hash, que
   fica fora das leituras padrão). Protocolo fora do formato faz a mesma consulta e simplesmente não encontra.
4. Uma verificação argon2id, sempre: `AccessKeyHasher.verify(canonicalAccessKey(chave), hash)` com o hash real ou, sem
   denúncia, com um **hash fictício** gerado na inicialização do módulo (`onModuleInit`) com os mesmos parâmetros (m=19
   MiB, t=2, p=1) sobre uma chave aleatória descartada. Denúncia expurgada também verifica o hash real (o resultado é
   ignorado). Concedido = encontrou, não expurgada e hash confere.
5. Uma transação com um registro na trilha: `REPORTER_ACCESS_GRANTED` (`REPORT`, id) ou `REPORTER_ACCESS_DENIED` (sem
   recurso, sem metadata), pelo `AuditService.record()` com o `EntityManager` da transação. Falha na trilha → 500
   genérico e nenhuma credencial entregue.
6. Concedido: assina a credencial (HMAC, microssegundos) e responde 200 `{ token, expiresAt }`. Negado: `DomainError`
   401 com mensagem fixa ("Protocolo ou chave inválidos."), sem `code` próprio, os mesmos cabeçalhos.

Teste de tempo em `test/public-tracking/access-denied.timing-spec.ts` (roda em `npm run test:timing`): 40 amostras
alternadas de protocolo inexistente, chave errada e denúncia expurgada; diferença das medianas < 10% da menor (piso de
1 ms), como `test/access-control/report-not-found.timing-spec.ts`. Teste e2e compara status, corpo sem `requestId` e
cabeçalhos dos quatro casos de recusa, e conta as consultas SQL por caso (mesma quantidade e mesma forma).

**Rationale**: o custo dominante é o argon2id (~100 ms); executá-lo em todo caminho elimina o oráculo de tempo. A
escrita na trilha em todo desfecho iguala o trabalho do banco e é a mesma técnica do login da equipe (D57) e do 404 da
feature 007 (D59). O hash fictício pré-calculado evita custo extra na primeira requisição e tem parâmetros idênticos.

**Alternatives considered**: comparar com `timingSafeEqual` sem argon2 quando não há denúncia (tempo muito menor:
oráculo); 400 para protocolo malformado (resposta diferente); não auditar recusas (trilha perde a prova de tentativas e
o trabalho do banco fica diferente).

## R3. Limite de tentativas sem identificar a pessoa

O AGENTS.md manda "rota nova de entrada passa pelo `AuthThrottleGuard`", mas esse guard conta por IP (`req.ip`), o que o
princípio I proíbe na área pública. Além disso, o proxy do portal remove `X-Forwarded-For` (D38): para a API, todos os
denunciantes têm o IP do proxy, então um limite por IP seria, na prática, global.

**Decision**: `TrackingThrottleGuard` próprio (`src/modules/public-tracking/tracking-throttle.guard.ts`), aplicado só em
`POST /tracking/sessions`, sobre o `RedisThrottlerStorage` existente (prefixo `tracking`), com dois contadores de janela
fixa incrementados a cada tentativa:

- **Por protocolo**: chave `protocol:<HMAC-SHA-256(chave 'throttle-protocol', canonicalProtocol(protocolo))>`. Nova
  finalidade `throttle-protocol` em `HMAC_PURPOSES` (`src/infra/auth/hmac-keys.ts`), derivada como as outras. Corpo sem
  protocolo em texto conta numa chave fixa de "sem protocolo".
- **Global**: chave `global`.
- Números por ambiente, com padrões: `TRACKING_RATE_LIMIT_PROTOCOL_LIMIT` 10, `TRACKING_RATE_LIMIT_PROTOCOL_WINDOW_SECONDS`
  900, `TRACKING_RATE_LIMIT_GLOBAL_LIMIT` 300, `TRACKING_RATE_LIMIT_GLOBAL_WINDOW_SECONDS` 60
  (`src/modules/public-tracking/tracking-rate-limits.ts`, provider `TRACKING_RATE_LIMITS` substituível nos testes com
  prefixo exclusivo, como o `AUTH_RATE_LIMITS`).
- Estourou qualquer um: 429 `TOO_MANY_ATTEMPTS` (mesmo `DomainError` e mensagem do `AuthThrottleGuard`) com
  `Retry-After` = maior tempo restante entre os contadores estourados. O guard roda antes do pipe e do serviço: nem
  validação, nem argon2id, nem trilha.
- Redis indisponível → 503 genérico (falha fechada).
- Sem bloqueio progressivo: a janela não cresce, para quem conhece um protocolo não conseguir trancar o denunciante por
  horas.

**Rationale**: a chave tem 140 bits, então adivinhá-la é inviável; o limite protege contra negação de serviço pelo custo
do argon2id (19 MiB por verificação) e contra enumeração em massa. Contar por protocolo derivado com chave secreta não
identifica pessoa e trata igualmente protocolo existente e inexistente (o contador é criado para qualquer texto). O
global limita o custo total. Usar o storage direto, em vez de throttlers nomeados no `ThrottlerModule`, evita que o
`AuthThrottleGuard` (que aplica todos os throttlers configurados) passe a contar a rota pública por IP, ou o login por
protocolo.

**Alternatives considered**: `AuthThrottleGuard` (IP: proibido); throttlers nomeados no `ThrottlerModule` com
`@SkipThrottle` cruzado (acoplamento frágil entre áreas); limite só global (um atacante bloqueia todo mundo com pouco
esforço; o por protocolo absorve a maior parte do abuso dirigido); limite no nginx por IP (fica como recomendação de
infraestrutura em memória, fora desta feature, e o IP nunca chega à API).

**Risco aceito**: o limite global pode ser esgotado de propósito (negação de serviço do acompanhamento por até 1
minuto por janela). O padrão alto (300/min) e a janela curta reduzem o efeito; os números ficam no ambiente.

## R4. Status público, desfecho, `canReply` e linha do tempo

**Decision**: funções puras em `src/modules/public-tracking/public-status.ts`:

- `toPublicStatus(status, outcome)`: `RECEIVED` → `RECEIVED`; `IN_TRIAGE`, `UNDER_INVESTIGATION` → `IN_REVIEW`;
  `AWAITING_REPORTER` → `AWAITING_REPORTER`; `INVALID` → `CLOSED`; `CONCLUDED` → `CONCLUDED`; `ARCHIVED` → `CONCLUDED`
  com desfecho, `CLOSED` sem (o CHECK `report_outcome_only_when_closed` garante desfecho só em `CONCLUDED`/`ARCHIVED`, e
  a máquina de estados do CASE-01 só arquiva a partir de `CONCLUDED` ou `INVALID`). `switch` exaustivo com `never`.
- `publicOutcome(publicStatus, outcome)`: desfecho só em `CONCLUDED`; senão `null`.
- `reporterCanReply(publicStatus)`: verdadeiro em `RECEIVED`, `IN_REVIEW`, `AWAITING_REPORTER`. Exportado para a MSG-01
  usar a mesma regra (409 em denúncia encerrada).
- `buildTimeline(history)`: histórico em `ORDER BY created_at, id`; cada linha vira `{ on: toReporterDate(createdAt),
status }`, em que `status` é o público de `toStatus` (linhas `ARCHIVED` herdam o status público anterior); entradas
  consecutivas com o mesmo status público são descartadas (fica a primeira).

**Rationale**: o backlog (aprovado com o front) fixa os códigos; o mapeamento literal de `ARCHIVED` → `CONCLUDED`
mostraria uma denúncia inválida arquivada como "Concluída" sem desfecho, o que confunde o denunciante e contradiz
`canReply`/`outcome`. Herdar o status anterior é a leitura coerente; o front não muda (só recebe códigos). Colapsar
repetições evita expor transições internas (triagem → investigação viraria duas "Em análise").

**Alternatives considered**: mapeamento literal do backlog (inconsistente para `INVALID` → `ARCHIVED`); uma entrada por
linha do histórico (revela mudanças internas).

## R5. Prazo de resposta do denunciante gravado

Nenhuma coluna guarda hoje o prazo de resposta (o `computeDeadlines` devolve `reporterReplyDueAt`, mas ninguém grava).
Calcular na leitura (última entrada `AWAITING_REPORTER` + parâmetro atual) faria o prazo mudar quando o parâmetro
mudasse, contra a regra "prazo gravado não é recalculado" (D65, feature 008); o CASE-08 também precisa consultar
"aguardando com prazo vencido" no banco.

**Decision**: coluna `reports.reply_due_at timestamptz NULL`, com CHECK `CHK_reports_reply_due_at_awaiting`:
`("status" = 'AWAITING_REPORTER') = ("reply_due_at" IS NOT NULL)`. Migration à mão `ReporterTracking` com `down()`. Antes
do CHECK, preenchimento defensivo de linhas já em `AWAITING_REPORTER` (hoje nenhuma rota cria esse status; só dados de
teste em bancos descartáveis): `created_at` da última linha de histórico para `AWAITING_REPORTER` (ou `received_at`) +
`reporter.replyDeadlineDays` dias. A PUB-03 só lê; a CASE-01 passa a gravar `reply_due_at` com
`computeDeadlines(...).reporterReplyDueAt` e a limpar ao sair do status (critério acrescentado ao backlog
`docs/tarefas/09-case-management.md`). A fábrica `createBareReport`/`createEncryptedReport` preenche `reply_due_at`
quando o status for `AWAITING_REPORTER`.

**Rationale**: o banco como última linha de defesa (princípio VI) garante que não exista denúncia aguardando sem prazo
nem prazo fora desse status; o valor gravado é estável.

**Alternatives considered**: calcular na leitura (instável, contra D65); CHECK só de mão única
(`reply_due_at IS NULL OR status = 'AWAITING_REPORTER'`), que permitiria denúncia aguardando sem prazo; adiar o campo para
a feature de case-management e devolver sempre `null` (o contrato da PUB-03 ficaria sem o dado que o front já mostra).

## R6. Encerramento do acesso (PUB-04)

**Decision**: `DELETE /api/public/v1/tracking/sessions/current` com `ReporterRoute()`. Grava no Redis
`tracking:revoked:<jti>` com `SET ... PX <exp*1000 - agora> NX` e responde 204. O `ReporterTokenGuard` faz `EXISTS` dessa
chave em toda requisição; existindo → 401 genérico. Redis indisponível na guarda ou no encerramento → 503 genérico
(falha fechada). Não há registro na trilha (não lê nem escreve dado sensível).

**Rationale**: `jti` é aleatório e não identifica ninguém; a marca vive no máximo 15 minutos e some sozinha. O Redis já
existe (TRV-05) e é o storage indicado no backlog.

**Alternatives considered**: tabela no Postgres (escrita e limpeza para algo efêmero); revogar todas as credenciais da
denúncia (o backlog pede o token atual; outra aba ou outro dispositivo do denunciante continua até expirar).

## R7. Andamento: leitura e trilha

**Decision**: `ReporterTrackingService.report(reportId)`: uma consulta da denúncia (status, desfecho, `reply_due_at`,
`received_at`, categoria `code`/`name` por join) e uma do histórico (`to_status`, `created_at`, ordenado), sem coluna
cifrada nem chamada ao Vault; monta a resposta com as funções de R4 e `toReporterDate`; grava `REPORTER_REPORT_VIEWED`
(`REPORT`, id) pelo `AuditService.record()` **antes** de responder (falha → 500, sem andamento). O guard já recusou
denúncia expurgada.

**Rationale**: igual ao detalhe da feature 009 (sem registro, sem dado); nenhuma leitura de conteúdo (minimização).

## R8. Contrato e convivência com o front

**Decision**: respostas exatamente nos formatos que `toAccessGrant` e `toTrackingReport` do portal validam (chaves
exatas), conferidas por um e2e que importa `tracking.types.ts` do repositório do front, como o teste de contrato da 009
faz com o `toReceipt` (pulado se o repositório não estiver montado). Schemas zod → OpenAPI (`toOpenApiSchema`) e
`npm run openapi:export`.

- `POST /tracking/sessions` responde **200** (o simulador também; nenhum recurso é criado no servidor).
- 401 com mensagem fixa e 429 `TOO_MANY_ATTEMPTS` com `Retry-After`: o front trata 400, 401 e 429 com a mesma mensagem
  genérica.
- A tela do front chama `GET`/`POST /me/messages`, que só virão com a feature de mensagens (MSG-01, MSG-02).
- A tela do front não chama `DELETE /tracking/sessions/current` (PACC-04 fora do escopo dela); adoção posterior sem
  quebra.

## R9. Relógio e testes de expiração

**Decision**: `JwtSigner` e `JwtVerifier` recebem `now: () => clock.now().getTime()` do `REPORTS_CLOCK` (exportado pelo
`ReportsModule`); os e2e de expiração avançam o relógio de teste em vez de esperar. O TTL da revogação usa o mesmo
relógio para calcular o restante.

## R10. Logs e não vazamento

O logger já descarta IP, cabeçalhos (inclusive `Authorization`), query e corpo (`src/config/logger.config.ts`). Teste
e2e com `LogCapture`: protocolo, chave (inclusive trecho curto, ex. 3 caracteres do protocolo), credencial e qualquer IP
de `X-Forwarded-For` ausentes de logs, `audit_logs` e corpos de erro; chaves do Redis do limite sem protocolo em claro.
Nenhuma mudança em `src/common/http` prevista.

## Decisões novas (resumo para o `docs/adr/README.md`)

| #   | Tema                                | Decisão                                                                                                                                                                                                                                                                  |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D74 | Credencial do denunciante           | JWT HS256 por `JwtSigner`/`JwtVerifier` do `@nestjs/authentication` 0.1.8, sem `accessToken` no módulo nem Bearer no guard global; `REPORTER_TOKEN_SECRET`, `aud` `reporter`, `typ` `reporter+jwt`, 15 min sem renovação; guard próprio só nas rotas do denunciante (R1) |
| D75 | Acesso em tempo constante           | Mesmo trabalho em todo desfecho: 1 consulta, 1 argon2id (hash fictício pré-calculado sem denúncia), 1 registro na trilha; 401 único para inexistente, malformado, chave errada e expurgada; teste em `test:timing` (R2)                                                  |
| D76 | Limite de tentativas do denunciante | Sem IP: por protocolo (HMAC com finalidade `throttle-protocol`) e global, janela fixa no Redis, números `TRACKING_RATE_LIMIT_*`; 429 `TOO_MANY_ATTEMPTS` com `Retry-After`, sem argon2id e sem trilha; exceção ao `AuthThrottleGuard` na área pública (R3)               |
| D77 | Status público e linha do tempo     | Mapeamento do PUB-03 com `ARCHIVED` herdando o status público anterior (`CONCLUDED` com desfecho, `CLOSED` sem); linha do tempo só com datas e sem repetição consecutiva; `reporterCanReply` compartilhado com a MSG-01 (R4)                                             |
| D78 | Prazo de resposta gravado           | `reports.reply_due_at` com CHECK de equivalência com `AWAITING_REPORTER`; gravado pela CASE-01 a partir do `computeDeadlines`, só lido pela PUB-03 (R5)                                                                                                                  |
| D79 | Encerramento do acesso              | Revogação por `jti` no Redis até a expiração; guard confere a cada requisição e falha fechado (503) sem Redis (R6)                                                                                                                                                       |
