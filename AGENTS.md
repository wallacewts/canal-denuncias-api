# AGENTS.md

## NestJS

This app's version of NestJS is likely newer than what you know. https://docs.nestjs.com/llms.txt indexes its documentation, with a markdown page per chapter.

The official NestJS agent skills are installed with `npx @nestjs/skills add --agent all`, which also updates them: the mistakes agents make in Nest apps, with recipes checked on the released packages. An agent loads a skill when a task matches it.

Nest has first-party packages for these, so check them before adding another library or writing your own:

- Databases: [`@nestjs/typeorm`](https://docs.nestjs.com/data/typeorm.md), [`@nestjs/drizzle`](https://docs.nestjs.com/data/drizzle.md), [`@nestjs/mongoose`](https://docs.nestjs.com/data/mongodb.md), [`@nestjs/sequelize`](https://docs.nestjs.com/data/sequelize.md).
- OpenAPI: [`@nestjs/swagger`](https://docs.nestjs.com/openapi/introduction.md). GraphQL: [`@nestjs/graphql`](https://docs.nestjs.com/graphql/quick-start.md). WebSockets: [`@nestjs/websockets`](https://docs.nestjs.com/websockets/gateways.md). Microservices: [`@nestjs/microservices`](https://docs.nestjs.com/microservices/basics.md).
- Sign-in: [`@nestjs/authentication`](https://docs.nestjs.com/security/authentication.md). Permissions: [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization.md). Rate limiting: [`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting.md).
- Configuration: [`@nestjs/config`](https://docs.nestjs.com/application/configuration.md). Caching: [`@nestjs/cache-manager`](https://docs.nestjs.com/data/caching.md). Health checks: [`@nestjs/terminus`](https://docs.nestjs.com/reliability/terminus.md). Events inside the app: [`@nestjs/event-emitter`](https://docs.nestjs.com/application/events.md).
- Email: [`@nestjs/mail`](https://docs.nestjs.com/application/mail.md). Files, S3 included: [`@nestjs/storage`](https://docs.nestjs.com/application/file-storage.md). Translations: [`@nestjs/i18n`](https://docs.nestjs.com/application/i18n.md).
- Retries, timeouts and circuit breakers: [`@nestjs/resilience`](https://docs.nestjs.com/reliability/resilience.md).
- Idempotency keys: [`@nestjs/idempotency`](https://docs.nestjs.com/reliability/idempotency.md). Transactional outbox: [`@nestjs/outbox`](https://docs.nestjs.com/reliability/outbox.md). Sending and receiving webhooks: [`@nestjs/webhooks`](https://docs.nestjs.com/http/webhooks.md).
- Queues: [`@nestjs/bullmq`](https://docs.nestjs.com/application/queues.md). Scheduled jobs: [`@nestjs/schedule`](https://docs.nestjs.com/application/task-scheduling.md).
- Running a scheduled job on one instance, and locks: [`@nestjs/locks`](https://docs.nestjs.com/reliability/locks.md). Processes that take days: [`@nestjs/workflows`](https://docs.nestjs.com/reliability/workflows.md).
- Language models, tools and agents: [`@nestjs/ai`](https://docs.nestjs.com/ai/overview.md). MCP servers: [`@nestjs/mcp`](https://docs.nestjs.com/mcp/overview.md).

Validation works with Zod, Valibot, ArkType or any other Standard Schema library, with no classes or decorator metadata: `StandardSchemaValidationPipe` with `@Body({ schema })` or `@Param('id', { schema })` (https://docs.nestjs.com/application/validation.md). `class-validator` still works, through `ValidationPipe`.

`NodeAdapter` from `@nestjs/platform-node` is the fastest HTTP adapter, ahead of Fastify (https://docs.nestjs.com/http/performance.md).

A route handler can return a web `Response`, a `ReadableStream` or an async generator, and Nest streams it as it's produced (https://docs.nestjs.com/http/streaming-responses.md).

Nest's packages are ESM only, and this project is ESM too: relative imports end in `.js`, `__dirname` doesn't exist (use `import.meta.dirname`), and tests run on Vitest, so mocks are `vi.fn()`, not `jest.fn()`.

In this project, `src/main.ts` creates the app and listens on `PORT` (3000 by default), `src/app.module.ts` is the root module that imports the 16 feature modules in `src/modules/`. Unit tests sit beside the code as `*.spec.ts` and the e2e test is in `test/`; Vitest runs them (`npm test`, `npm run test:e2e`), always inside the dev container (see "Comandos" below).

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## Este projeto

API do Canal de Denúncias de Vazamento de Dados. Leia o README.md e docs/adr/README.md antes de mudar algo.

Comandos (D122): **todo** comando npm, npx ou node do projeto roda dentro do container de ferramentas, nunca no host
(o host tem só Docker e Compose). Prefixo: `docker compose -f docker-compose.dev.yml run --rm tools <comando>`, com
`--no-deps` quando o comando não usa banco nem Vault (lint, typecheck, format, build, openapi:export). Exemplos:
`... run --rm tools npm test`, `... run --rm tools npm run test:e2e`, `... run --rm --no-deps tools npm run lint`,
`... run --rm tools npm run migration:run`, `... run --rm tools dev-cli verify-audit`. Dependências:
`... run --rm --no-deps tools npm ci` (ou `npm install <pacote>`). Os comandos `npm run ...` citados abaixo seguem essa
regra. Não crie script no `package.json` que chame Docker, nem atalho em sh ou Makefile. Os hooks do git já rodam no
container; não use `--no-verify` para contorná-los.

Subida (D123): só `docker compose -f docker-compose.dev.yml up -d --wait` no dev e `docker compose up -d --wait` na
imagem de produção, sem profile nem passo manual. Cada ambiente tem um entrypoint (`docker/dev/entrypoint.sh`,
`docker/prod/entrypoint.sh`) com os modos `migrate` e `start`; as migrations rodam no serviço one-shot `migrate`
(`npm run migration:run` → `dist/database/migrate.js`, trava consultiva `MIGRATION_LOCK`), e a API espera por ele
(`service_completed_successfully`). Credencial de dono do schema (`app_migrator`) ou de manutenção da trilha nunca no
ambiente da API ou do identity-worker: só no `migrate` e no `tools`. Perfil de banco novo entra no
`docker/postgres/01-roles.sh`, que é idempotente (o `postgres-roles` do dev roda a cada subida).

Regras que não podem ser quebradas:

- Nenhuma telemetria ou log sai para serviços externos. O NestJS Observe foi removido de propósito: não reinstale e não sugira `npx @nestjs/observe link`.
- Rotas públicas (`/api/public/v1/*`) nunca registram IP, user-agent ou cabeçalhos. Protocolo, chave e dados pessoais nunca vão no caminho da URL.
- Conteúdo de denúncia nunca vai para logs, para `audit_logs.metadata` ou para mensagens de erro.
- `synchronize` do TypeORM fica sempre desligado. Mudança de schema = migration revisada. Toda entidade nova entra em `src/database/entities.ts`.
- Migrations geradas tentam recriar enums compartilhados (`actor_type`, `report_status`, `report_outcome`): remova as duplicatas antes do commit.
- Propriedades de relação nas entidades usam `Relation<T>` (evita referência circular de metadados em ESM).
- Entrada só com schemas zod montados com `src/common/validation/schemas.ts`: `strictObject` (campos extras dão 400) e
  todo texto livre com `text({ max })`, nunca `z.string()` puro. Mensagens de `refine` nunca interpolam valores.
- Controllers só com `@PublicApi('recurso')` ou `@AdminApi('recurso')`. Rota pública não tem parâmetro de caminho além
  de `:attachmentId` (o teste `test/conventions/public-routes.e2e-spec.ts` falha se tiver).
- Auditoria só por `AuditService.record()`, de preferência com o `EntityManager` da transação da operação. A ação vem
  do catálogo `AuditAction` (com `AuditResourceType`) e a metadata segue o schema da ação em
  `audit-metadata.schemas.ts`: só UUID, enums, inteiros, datas e códigos, nunca texto. Ação nova = entrada no enum e no
  mapa de schemas.
- O ator da auditoria vem só do contexto (D46): rota `@PublicApi` → denunciante sem IP; `@AdminApi` → equipe com a
  identidade do guard. Fora de requisição (CLI, jobs), rode dentro de `runAsSystem()`; processador de fila usa
  `systemJob()`. A entrada de `record()` não aceita ator, IP nem user-agent.
- Leituras sensíveis em rotas: `@Audited(ação, tipo, resolveId)`. O `resolveId` só lê parâmetros e query.
- Toda rota `@AdminApi` exige identidade (401 sem ela, D47). Nos testes, rota sem política (fixtures da auditoria,
  por exemplo) pode usar `createTestApp({ identity: true })` e o cabeçalho de `testIdentity()`; rota com política sobre
  o usuário da sessão (como as de `users` e `me`) usa a sessão real pelas rotas definitivas de login (feature 006;
  `test/auth/support.ts`, `test/users/support.ts`; `createStaff` cria a pessoa com a senha já trocada). Nunca importe
  `test/` de `src/` (teste de convenção).
- Autenticação só pelo `@nestjs/authentication` e autorização só pelo `@nestjs/authorization`, em versões exatas
  (D53, D54, `docs/adr/0053-autenticacao-e-autorizacao.md`). A área administrativa autentica só pela sessão por
  cookie: nenhum token portador nem refresh token (canal de tokens só por decisão própria futura). Sessões e MFA só
  nos stores Postgres de `src/infra/auth/stores/` (`allowInMemoryStorage: false`).
- `@PublicApi` já abre a rota no guard global. Nada de `@Public()` em rota administrativa: rota de login ou do
  desafio MFA usa `OpenAdminRoute()`. Toda rota administrativa declara `@Can(Política, 'método')`; sem declaração,
  responde 403 e aparece no log da inicialização. `@Can.Anyone()` só nas rotas da própria pessoa listadas em
  `ANYONE_ALLOWED` (`test/conventions/admin-route-checks.ts`); o teste de convenção falha fora disso (D62).
- Eventos de autenticação e negações entram na trilha só pelo `AuthAuditSubscriber`; evento novo do pacote = entrada
  no mapeamento dele e no catálogo da auditoria. Tempo de sessão e MFA nos testes: `TestClock` no `AUTH_CLOCK`.
  Tempos da sessão só em `src/infra/auth/session-policy.ts`.
- Login da equipe (D57): no fluxo de login, 401 só para sessão ausente ou expirada (na entrada, é a falha genérica de
  credencial, igual para todo motivo e no mesmo tempo); rota de etapa (troca de senha, cadastro do MFA) só com
  `StepRoute` (403 `STEP_NOT_ALLOWED` fora da etapa); com troca obrigatória pendente, o `LoginStepGuard` responde 403
  `PASSWORD_CHANGE_REQUIRED` (liberar uma rota só com `AllowDuringPasswordChange`, hoje só o `GET /me`). Toda falha de
  entrada faz as mesmas consultas numa transação (tempo constante, `npm run test:timing`).
- Números do bloqueio progressivo e do limite de tentativas só pelo ambiente (`LOGIN_LOCKOUT_*`, `AUTH_RATE_LIMIT_*`);
  chave de HMAC só pelas chaves por finalidade de `src/infra/auth/hmac-keys.ts` (nada de e-mail em claro no Redis).
  Rota nova de entrada da equipe passa pelo `AuthThrottleGuard`. Exceção: a entrada pública do acompanhamento
  (`POST /api/public/v1/tracking/sessions`) usa só o `TrackingThrottleGuard` (por protocolo com HMAC e global, nunca por
  IP; números em `TRACKING_RATE_LIMIT_*`, D76).
- Habilidade nova só no catálogo `src/modules/access-control/abilities.ts` (D55), no formato
  `^[a-z][a-z-]*\.[a-z][a-z-]*$`; políticas consultam `hasAbility`, nunca o perfil direto. O `GET /me` devolve o
  catálogo: renomear ou remover um código quebra o front. Mudou a matriz do ACL-01, mude o catálogo junto (teste).
- Alcance por registro (todas ou só as atribuídas) só no `recordScope` do catálogo (D60); nada de perfil em política.
  Método novo de política = entrada no `src/modules/access-control/policy-abilities.ts` (código e tipo de recurso
  da trilha, D61; teste).
- Denúncias (D59, D60, D62; contrato em `specs/007-access-control-policies/contracts/access-control.md`): a rota
  declara a habilidade (`ReportsPolicy.list`/`readAny`/`triageAny`/`treatAny`, `IdentityRevealPolicy.requestAny`/
  `decideAny`, `RetentionPolicy.manage`); rota por id chama `ReportAccessService.resolve(user, id, habilidade)`
  antes de tudo (404 igual para fora do escopo e inexistente, auditado; 410 com `{ content: true }`) e depois
  `authorize()` com os fatos devolvidos; nunca 404/410 próprio nem consulta antes do `resolve`. Listagem só com
  `scopeReportsFor(user, qb)` no query builder, nunca filtro depois de carregar.
- Erro de regra de negócio com `DomainError`/`DomainConflictError` e `code` estável em maiúsculas (D56); `details` só
  com inteiros e códigos, nunca valor recebido.
- Operação que pode mudar a quantidade de Administradores ativos roda com o lock de `src/modules/users/admin-lock.ts`
  e confere a contagem na mesma transação; escrita sobre outra pessoa trava as linhas de quem age e do alvo
  (`UsersRepository.lockPair`) e confere de novo quem age.
- A trilha é particionada por mês (D48). Ninguém altera nem apaga registro; a única remoção é a do comando
  `audit-maintenance`, com o perfil `app_audit_maintenance`, de partições com mais de 5 anos (D49 a D51). Partição nova
  só pela função `audit_ensure_partitions`.
- Em SQL com `id::text AS id`, ordene pela coluna da tabela (`ORDER BY l.id`), não pelo alias: o alias em texto
  ordena "10" antes de "5".
- Chaves só pelo `KEY_SERVICE` (`src/infra/vault`). A API nunca usa a `identity-kek` nem tem `rewrap` (D43).
- Conteúdo sensível só pelo `CryptoModule`: `DataKeyService.createReportKey`/`withReportKey` (a DEK só existe dentro
  da função e é zerada no fim), `RecordCipher` (JSON versionado com schema e texto), `AppSecretService` (segredos
  pequenos, presos ao registro) e `createEncryptStream`/`createDecryptStream` (arquivos). Nada de `createCipheriv` fora
  de `src/modules/crypto/`.
- O contexto de cifragem sai só de `encryptionContext(campo, id)`; campo novo entra em `ENCRYPTED_FIELDS`.
- Registro com conteúdo cifrado tem o id gerado por `newRecordId()` antes da cifragem (a AAD precisa do id).
- Chave de dados e cifragem sempre **antes** de abrir a transação do banco: nada de chamada ao Vault dentro de
  transação.
- Recifragem só pelo comando `rewrap-keys`, com o perfil de manutenção (`docs/deploy/vault/README.md`).
- Testes e2e que exercitam fluxos da API usam `createTestApp({ vault: 'api' })`: o token root esconderia falta de
  permissão na política real.
- Payload de job só com `jobPayloadSchema` (UUID, enum, número) e enfileirado com `addValidatedJob`.
- Listagens com `paginate()` e `pageQueryShape` (cursor, sem OFFSET). Exceções justificadas: as listas administrativas
  de categorias (catálogo fechado e pequeno, feature 008; também a dos filtros da equipe, CAT-05, D92) e a caixa de
  denúncias, que ordena por prazo com `paginateByDue` (`src/common/pagination/cursor-due.ts`, `due_at ASC NULLS LAST,
id`, cursor composto opaco, D71).
- Chave do denunciante só pelo `AccessKeyHasher` (`src/modules/crypto/access-key-hasher.ts`, argon2id nativo, D67),
  sempre sobre `canonicalAccessKey()` (maiúsculas, sem hífens nem espaços). A chave em claro sai só na resposta 201 do
  envio: nunca em log, trilha, erro ou outra resposta; no banco, só o hash (CHECK `$argon2id$`). Protocolo e chave só
  pelo `ReportCredentials` (`src/modules/reports/protocol.ts`, D68).
- Acompanhamento do denunciante (feature 010): credencial opaca (256 bits, base64url) só pelo `ReporterSessions`
  (`src/modules/public-tracking/reporter-sessions.ts`), guardada no Redis só como HMAC (finalidade `reporter-session`)
  com o id da denúncia, 15 min sem renovação (`reporter-session-policy.ts`, D74); nada de JWT nem
  `REPORTER_TOKEN_SECRET`. Rota do denunciante só com `ReporterRoute()` e `@Reporter()` (Bearer, nunca cookie; id da
  denúncia só do servidor); módulo com rota do denunciante importa o `PublicTrackingModule`. Sem Redis, 503, nunca
  libera (D79). A abertura do acesso faz o mesmo trabalho em toda recusa (1 consulta, 1 argon2id com hash fictício, 1
  registro na trilha) e responde o mesmo 401 (D75, `test:timing`).
- Gestão do caso (feature 011, D80 a D86; contrato em `specs/011-case-management/contracts/gestao-caso-api.md`):
  transição de status só pela tabela de `src/modules/case-management/report-state-machine.ts` (habilidade por
  transição) e só pelo `CaseTransitions.apply` (gravação condicionada ao status lido, ao escopo de quem pede pelo
  `scopePredicateSql` e às pré-condições; nenhuma linha → 409 `REPORT_CHANGED`); prazos pelo `computeDeadlines` e
  expurgo pelo `retentionUntil` (`src/modules/retention/retention-policy.ts`) na mesma transação, nunca recalculados. A
  MSG-01 usa o `CaseTransitions.apply` com ator denunciante (só a volta de `AWAITING_REPORTER`); `AWAITING_REPORTER`
  exige mensagem da equipe depois da última entrada em investigação, pelo fragmento único
  `staffMessageSinceInvestigationSql` (estado do caso, detalhe e gravação condicionada; 400 `REPORTER_MESSAGE_REQUIRED`,
  D82, D89). Escrita que mexe em mais de uma tabela trava a denúncia (`lockReport`) antes da pessoa (`FOR SHARE`). Bloqueio por conflito só é encerrado (`released_at`), nunca
  apagado; escopo e `resolve` olham só os ativos; o motivo é cifrado com AAD pelo id do bloqueio; só pessoa `ACTIVE`
  com perfil de `reports.read` pode ser bloqueada (409 `BLOCK_TARGET_INVALID`, D119). Escritas do caso
  respondem `ReportCaseState` (pelo `case-state.ts`, só funções puras, para o detalhe usar sem ciclo de módulo).
  Exceções ao `paginate()`: analistas elegíveis e equipe que pode ser bloqueada (`LIMIT 500`, por nome; a segunda grava
  `REPORT_ACCESS_BLOCKS_VIEWED` como a lista dos bloqueios, D93) e a linha do tempo (teto de 1.000 eventos).
- Mensagens (feature 012, D87 a D91; contrato em `specs/012-report-messages/contracts/mensagens-api.md`): texto só
  cifrado com a DEK da denúncia pelo `CaseTextCipher` (AAD `messages.body_enc:<id>`), antes da transação; na transação,
  `lockReport` e a conferência do status (denunciante pela `reporterCanReply`, equipe por `isOpen`; 409 `REPORT_CLOSED`),
  `created_at` lido do relógio depois da trava. Rota pública devolve autor em código (`REPORTER`/`TEAM`), só a data
  (`toReporterDate`) e o id público opaco (`messagePublicId`, HMAC `public-message-id`), nunca o UUID v7 nem nome da
  equipe; a equipe vê o instante exato (risco aceito, D87) e só `read`, nunca o instante da leitura. Só quem tem
  `reports.treat` marca como lidas as do denunciante; o DPO não. Envio do denunciante pelo `ReporterMessageRoute()`
  (credencial e depois o limite por denúncia com HMAC `throttle-report` e global, `REPORTER_MESSAGE_RATE_LIMIT_*`, 429
  `TOO_MANY_MESSAGES`, sem trilha) e teto de 500 mensagens do denunciante (409 `MESSAGE_LIMIT_REACHED`). Exceção ao
  `paginate()`: a leitura pública (teto de 2.000). Testes de mensagens usam `createMessagesApp()` (limite folgado com
  prefixo próprio); o do limite, prefixo e números próprios.
- Anexos (feature 013, D94 a D100; contrato em `specs/013-report-attachments/contracts/anexos-api.md`): envio só pelo
  `AttachmentIngestService` (pipeline único: pré-checagem, tipo pelo conteúdo com `file-type`, ClamAV no original pelo
  `ClamavClient` com falha fechada, metadados pelo `scrubMetadata` com `sharp`/`pdf-lib`, job de órfão, cifra em fluxo
  com a DEK da denúncia e `put` com chave UUID v4, linha `CLEAN` com `lockReport` e checagens refeitas). Arquivo só em
  memória: multer só pelo `AttachmentUploadInterceptor` (teto `ATTACHMENT_INGEST_CONCURRENCY`, 503 `ATTACHMENTS_BUSY`),
  nada de disco nem `tmpdir` (teste de convenção); uma decodificação de imagem por vez. O nome enviado pelo denunciante
  nunca é guardado (`anexo-<reporter_seq>.<ext>`); o da equipe vai higienizado e cifrado
  (`attachments.original_name_enc:<id>`). Rota pública com id opaco (`attachmentPublicId`, HMAC
  `public-attachment-id`), autor `REPORTER`/`TEAM`, só a data; o denunciante vê os anexos da equipe só quando ligados a
  mensagem da equipe. Download da equipe aninhado na denúncia (`resolve` antes); hash do cifrado conferido antes de
  qualquer byte. Limite do denunciante pela `ReporterAttachmentUploadRoute()` (HMAC `throttle-report-attachment`,
  `REPORTER_ATTACHMENT_RATE_LIMIT_*`, 429 `TOO_MANY_ATTACHMENTS`, sem trilha); quantidade em `settings`
  (`attachments.reporterMaxFiles`), tamanho em `MAX_ATTACHMENT_BYTES`. Expurgo pelo `AttachmentsService.deleteAllForReport`.
  Filas com `QUEUE_PREFIX` (os testes usam um por processo). Testes de anexos usam `createAttachmentsApp()` (`clamd`
  falso, bucket próprio, limites folgados); contra o ClamAV real só com `CLAMAV_REAL=1`.
- Notificações (feature 015, D108 a D112; contrato em `specs/015-staff-notifications/contracts/notificacoes.md`): e-mail
  só pela fila `notifications` (job `send` com `{ kind, userId }` e, no resumo, as contagens; `jobId` por evento e pessoa)
  e só pela porta `MAIL_TRANSPORT` (`nodemailer`; `MAIL_TRANSPORT=memory` só nos testes). Modelos só em
  `notification-templates.ts`, texto puro, sem nenhum dado da denúncia (nem id, protocolo, categoria ou nome) e com o
  link `BACKOFFICE_URL`; endereço e situação lidos no envio (só `ACTIVE` recebe); erro de envio só com o código. Módulo
  que avisa publica um evento do catálogo `src/common/events/domain-events.ts` (payload só com ids) por
  `publishDomainEvent`, **depois** do commit, nunca dentro da transação; o ouvinte trata o erro (log sem dados) e a
  operação não falha (sem outbox, risco aceito na D110). Resumo diário pelo job scheduler do BullMQ com `tz`
  `America/Sao_Paulo`, contagem pelo `scopePredicateSql`. Testes de notificações usam `test/notifications/support.ts`
  (`waitForMails`, `drain`).
- Cofre de identidade (feature 014, D101 a D107; contratos em `specs/014-identity-vault/contracts/`): a identificação
  opcional só é lacrada e aberta pelo processo `src/identity-worker/` (mesma imagem, container próprio, sem porta
  publicada, AppRole `identity-worker`, perfil de banco `app_identity_worker`), único com a `identity-kek`. A API fala
  com ele só pelo `IdentityWorkerClient` (HTTPS com certificado dos dois lados, `IDENTITY_WORKER_*`; sem configuração ou
  sem worker, 503 `IDENTITY_SERVICE_UNAVAILABLE`) e nunca importa `src/identity-worker/` (teste de convenção). No envio,
  o lacre vem antes da transação e `reporter_identities` entra na transação da denúncia; o envio sem `identity` não
  chama o worker. `app_runtime` não lê `wrapped_dek`/`payload_enc` da identificação (só grava e apaga). Pedido com
  justificativa cifrada pelo `CaseTextCipher` (AAD `identity_reveal_requests.justification_enc:<id>`), um pendente por
  denúncia (índice parcial, 409 `REVEAL_REQUEST_PENDING`); decisão só por gravação condicionada a `PENDING` (409
  `REVEAL_ALREADY_DECIDED`), janela gravada pelo `identityReveal.windowMinutes` na aprovação; abertura só por quem
  pediu, com escopo vigente, `IDENTITY_REVEALED` antes da resposta e o worker conferindo tudo de novo no banco.
  Exceções do plano: nas rotas por id de pedido, o pedido (`RevealRequestLoader`, 404 auditado igual para inexistente e
  de outra pessoa) vem antes do `resolve`; a fila do DPO aplica o escopo com `scopePredicateSql(user,
'identity.approve', 'rep')` e grava `IDENTITY_REVEAL_REQUESTS_VIEWED`; a lista de pedidos da denúncia não pagina (teto
  100). Expurgo pelo `IdentityVaultService.deleteAllForReport`. Testes do cofre usam `createIdentityApp()`
  (`test/identity-vault/support.ts`: worker real em processo, certificados do PKI `pki-identity` do Vault de teste).
- Retenção (feature 016, D113 a D118; contrato em `specs/016-retention-purge/contracts/retencao-api.md`): expurgo só pelo
  `RetentionPurgeService` (início condicionado em `shredding_started_at`, storage pelo `AttachmentsService.deleteAllForReport`
  fora de transação, depois uma transação com a denúncia travada que apaga o conteúdo, chama o
  `IdentityVaultService.deleteAllForReport`, zera relato e `wrapped_dek`, troca o hash pelo marcador `SHREDDED` e grava
  `REPORT_SHREDDED`); conteúdo novo ligado à denúncia entra no expurgo e no teste dele. Legal hold só pelo
  `LegalHoldService` (DPO, `retention.manage`; justificativa cifrada com AAD `report_legal_hold_events.justification_enc:<id>`;
  expurgo iniciado → 409 `REPORT_SHREDDING`). Rotinas na fila `maintenance` (job schedulers `RETENTION_PURGE_CRON` e
  `RETENTION_CLEANUP_CRON`, `tz` São Paulo) com a trava consultiva de `retention-lock.ts`; o comando `retention-run`
  só enfileira. CHECKs: expurgada sem relato nem DEK, marcador só em expurgada, expurgo iniciado só sem hold. Testes que
  simulam denúncia expurgada usam `markShredded` (`test/support/factories.ts`), nunca `UPDATE ... shredded_at` direto;
  testes da retenção usam `test/retention/support.ts`. A lista dos próximos expurgos usa `paginateByDue` com a coluna
  `retention_until` (exceção ao `paginate()` como a caixa, D116). Backups seguem a D26 (risco no RIPD).
- Indicadores (feature 020, D125 a D127; contrato em `specs/020-reporting-indicators/contracts/relatorios-api.md`): só
  agregados, nunca linha, id ou protocolo de denúncia; só colunas em claro (nada decifrado). Rotas com
  `@Can(DashboardPolicy, 'read')`, sem escopo por registro (`dashboard.read` é global). Toda contagem passa pelo
  `countCell` (`src/modules/reporting/count-cell.ts`: 1 e 2 viram `"<3"`, 0 sai 0) e mediana com amostra menor que 3
  sai nula. Período por datas no fuso `America/Sao_Paulo`, fronteiras no banco (`::timestamp AT TIME ZONE`), até 366
  dias. CSV só pelo `toCsv`/`csvCell` (`src/modules/reporting/csv.ts`: RFC 4180, BOM, apóstrofo antes de `=`, `+`, `-`,
  `@`, tabulação e retorno de carro). Leitura grava `REPORTING_VIEWED` e exportação `REPORTING_EXPORTED`, só com o
  período. Indicador novo segue a mesma supressão. Testes usam `test/reporting/support.ts`.
- Status público do denunciante só por `src/modules/public-tracking/public-status.ts` (`ARCHIVED` herda o anterior,
  D77); a regra de "ainda pode responder" é `reporterCanReply` (a MSG-01 usa a mesma). `reports.reply_due_at` existe se,
  e somente se, `AWAITING_REPORTER`, e `CONCLUDED` exige desfecho (CHECKs, D78): a transição de status grava e limpa.
- Datas mostradas ao denunciante e nas exportações só por `toReporterDate()` (`src/common/time/reporter-date.ts`,
  `America/Sao_Paulo`, D69); o banco guarda o instante exato em `timestamptz`. Relógio das denúncias nos testes:
  `REPORTS_CLOCK`.
- Teste de "sem horário" numa resposta ao denunciante só com `expectNoTimeOfDay(body, { dates, ids })`
  (`test/support/reporter-dates.ts`, D124): datas pelo formato exato, ids opacos só pelo formato. Nunca regex de horário
  sobre o corpo inteiro: os ids públicos são base64url aleatório e casam por acaso (`T83`, `...9Z`).
- Toda resposta das áreas pública e administrativa é `no-store`; cache só com `PublicCache(s)` numa rota `@PublicApi`
  `GET` cuja resposta é igual para todos, e a rota entra na lista `PUBLIC_CACHE_ALLOWED` do teste de convenção (D64).
- Parâmetro do sistema novo só no catálogo `src/modules/catalog/settings-catalog.ts` (unidade, limites, quem edita),
  com valor padrão por migration e CHECK no banco quando decidir expurgo (D65). Outros módulos leem parâmetros só pelo
  `SettingsService` (`get`/`snapshot`, nunca SQL em `settings`) e calculam prazos só com `computeDeadlines`
  (`src/modules/catalog/sla.ts`); prazo gravado não é recalculado quando o parâmetro muda.
- Mudou rota ou schema de entrada/saída: rode `npm run openapi:export` e commite `openapi/` (o CI confere).
- Testes de "não vazou" usam também textos curtos (ex.: `XQZ`): bibliotecas truncam mensagens e escondem vazamento parcial.
- Builds em watch no dev (D124): a API e o identity-worker compilam na camada do próprio container (só `src/` e os
  arquivos de configuração montados, só leitura; o worker com `tsconfig.identity-worker.json`, só o grafo de
  `src/identity-worker/main.ts`). O `dist/` do repositório é só do `tools` e do `migrate`: não monte o repositório inteiro
  nem o `dist/` do host num serviço em watch, e não volte o worker para `node --watch` sobre o `dist/`. Arquivo de
  configuração novo que o build lê entra nas montagens dos dois serviços.
- Ambiente de desenvolvimento (D72, D122): `docker-compose.dev.yml` (projeto `canal-denuncias-dev`). O
  Vault de dev é persistente (volumes `vault-data` e `vault-keys`): nunca use `down -v` nem apague esses volumes sem
  querer perder as chaves **e** os dados cifrados do banco de dev; reset seguro só como no README (seção
  Desenvolvimento). Nunca troque o Vault de dev de volta para `server -dev`, nunca recrie KEK existente nem altere
  `min_decryption_version` no dev. Chave de unseal em volume é só de dev; produção segue `docs/deploy/vault/README.md`.
- O stack de dev e o `docker-compose.yml` usam as mesmas portas: um de cada vez. Não mexa nos volumes do stack antigo
  (`canal-denuncias_*`). Testes no container `tools` (`npm test`, `npm run test:e2e`, `npm run test:timing`,
  `format:check`, `lint`, `typecheck`); duas suítes e2e nunca ao mesmo tempo (recriam o mesmo `canal_test_template`).

## Princípios

A constituição do projeto, em `.specify/memory/constitution.md`, prevalece sobre qualquer outra orientação. Todo plano do Spec Kit precisa passar pela checagem dela.
