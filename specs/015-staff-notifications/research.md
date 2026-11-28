# Research: Notificações da equipe por e-mail

Decisões da feature 015. Viram as linhas D108 a D112 do `docs/adr/README.md` antes do código (a 014 reservou D101 a
D107; conferir o último número antes de escrever).

## R1 — Biblioteca de envio (NOT-01, D108)

**Decisão**: `nodemailer` 10.6.1 em versão exata, atrás de uma porta própria `MAIL_TRANSPORT`
(`MailTransport.send({ to, subject, text })`), com duas implementações: `SmtpMailTransport` (produção e
desenvolvimento, Mailpit) e `InMemoryMailTransport` (só com `NODE_ENV=test`, escolhida por `MAIL_TRANSPORT=memory`, que o
schema do ambiente recusa fora dos testes). Opções fixas: `disableFileAccess`, `disableUrlAccess` (nenhum anexo nem
conteúdo buscado por caminho ou URL), tempos de conexão, saudação e socket limitados, `logger: false`.

**Erros**: o erro do `nodemailer` pode repetir a resposta do servidor, que costuma citar o endereço. O transporte troca
qualquer falha por `MailDeliveryError` com só o código (`EAUTH`, `ECONNECTION`, `ETIMEDOUT`... ou `UNKNOWN`); o processador
registra no log `{ kind, code }` e relança esse erro genérico, que é o que o BullMQ guarda em `failedReason` no Redis.
Endereço, assunto e corpo nunca vão para log, Redis ou trilha.

**Alternativa avaliada — `@nestjs/mail` 0.0.2** (pacote oficial, publicado em 2026-11-06): sem dependências de
terceiros, cliente SMTP e montagem MIME próprios sobre o Node, transporte em memória para testes, modelos com escape.
Descartado por imaturidade, pelo mesmo critério da D29 (`@nestjs/storage` 0.0.x): duas versões publicadas em menos de
dois meses e um cliente SMTP/STARTTLS/TLS novo, num canal que leva credencial do servidor de e-mail da empresa. O
`nodemailer` é maduro, também não tem dependências e traz os próprios tipos. Reavaliar quando o `@nestjs/mail` passar de
0.x; a porta `MailTransport` permite trocar sem mexer no resto.

## R2 — Eventos de domínio (NOT-02, D109)

**Decisão**: `@nestjs/event-emitter` 12.0.3 em versão exata (decisão do usuário: pacote oficial), registrado uma vez no
`AppModule` (`EventEmitterModule.forRoot()`). Nomes e formatos dos eventos num catálogo único
`src/common/events/domain-events.ts`, só com ids (nunca texto, nome, protocolo ou categoria):

| Evento                      | Payload                                                | Publicado por                      |
| --------------------------- | ------------------------------------------------------ | ---------------------------------- |
| `report.created`            | `{ reportId }`                                         | `ReportSubmissionService.submit`   |
| `report.assigned`           | `{ reportId, assignmentId, assigneeId, assignedById }` | `AssignmentService.assign`         |
| `message.reporter-sent`     | `{ reportId, messageId }`                              | `ReporterMessagesService.send`     |
| `identity-reveal.requested` | `{ reportId, requestId, requestedById }`               | serviço da revelação (feature 014) |
| `identity-reveal.decided`   | `{ reportId, requestId, requestedById, decidedById }`  | serviço da revelação (feature 014) |

- **Depois do commit**: o publicador chama `publishDomainEvent(emitter, nome, payload)` só depois que a transação
  terminou (fora do callback de `ds.transaction`). O helper usa `emit` (não espera os ouvintes) e protege a chamada com
  `try/catch` com log sem dados, para nunca transformar um evento numa falha da operação já gravada.
- **Ouvintes**: métodos `async` com `@OnEvent(nome)`, que fazem `await` de todo o trabalho e tratam o erro no próprio
  corpo (`try/catch` → `logger.error({ event, error: nome do erro })`). O `suppressErrors` padrão do pacote (que registra
  `error.message`) não é o tratamento: nenhum erro chega até ele.
- A atribuição sem mudança (mesma pessoa) e a remoção não publicam.

## R3 — Confiabilidade (NOT-02, D110)

**Decisão**: enfileirar depois do commit, sem outbox (decisão do usuário). Falha ao enfileirar (Redis fora, payload
inválido, erro de consulta dos destinatários) → `logger.error` só com o nome do evento e o nome do erro; a operação de
quem publicou não falha nem fica mais lenta (o `emit` não espera). Como o cliente Redis do BullMQ tenta de novo sem
limite (`maxRetriesPerRequest: null`), o ouvinte limita cada enfileiramento a 5 s (`ENQUEUE_TIMEOUT_MS`): estourou,
registra a falha e segue (se o job entrar depois, o `jobId` impede duplicata).

**Risco aceito**: um aviso pode se perder se o Redis ou o processo caírem entre o commit e o enfileiramento. A
denúncia, a atribuição ou a mensagem continuam gravadas e visíveis no backoffice; o resumo diário (R5) volta a mostrar
os prazos. Alternativas descartadas: outbox transacional (tabela própria ou `@nestjs/outbox` 0.1.x), por ser
complexidade e dependência a mais para um aviso sem conteúdo.

## R4 — Avisos, destinatários e modelos (NOT-01, NOT-02, MSG-05, D111)

| Aviso (`NotificationKind`)  | Destinatários (resolvidos no ouvinte)                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `NEW_REPORT`                | Gestoras ativas (sem bloqueio ativo na denúncia)                                            |
| `REPORT_ASSIGNED`           | A Analista atribuída, se não foi ela quem atribuiu                                          |
| `REPORTER_MESSAGE`          | A responsável, se ativa; sem responsável, as Gestoras ativas sem bloqueio ativo na denúncia |
| `IDENTITY_REVEAL_REQUESTED` | DPOs ativos sem bloqueio ativo na denúncia, menos quem pediu                                |
| `IDENTITY_REVEAL_DECIDED`   | Quem pediu, se não foi quem decidiu                                                         |
| `SLA_DIGEST`                | Ver R5                                                                                      |

- **Payload do job** (`jobPayloadSchema`): `{ kind, userId, overdue?, dueSoon? }`. Nada de endereço, nome ou id da
  denúncia no payload; o endereço é lido do banco no envio.
- **Idempotência**: `jobId('notify', kind, idDoEvento, userId)` (`idDoEvento` = denúncia, atribuição, mensagem ou pedido;
  no resumo, o dia `AAAA-MM-DD` de São Paulo). O mesmo evento repetido não gera segundo e-mail enquanto o job estiver no
  histórico do Redis (até 1.000 concluídos, `DEFAULT_JOB_OPTIONS`); repetições reais acontecem em segundos.
- **Situação no envio**: o processador lê `email` e `status` da pessoa; só `ACTIVE` recebe (FR-005). Bloqueada,
  desativada ou inexistente → job concluído sem envio (sem erro, sem nova tentativa).
- **Modelos**: função pura `renderNotification(kind, { backofficeUrl, counts })`, texto puro em português, assunto fixo
  com o prefixo "Canal de Denúncias:", sem saudação com nome, link genérico = `BACKOFFICE_URL` (só a URL base). A
  assinatura da função não aceita nenhum dado da denúncia. A decisão sobre revelação não diz se foi aprovada ou recusada
  (minimização: quem pediu vê no backoffice).

## R5 — Resumo diário de prazos (NOT-03, D112)

- **Agendamento** (D30): job scheduler do BullMQ `notifications-sla-digest` na fila `notifications`, com
  `pattern = NOTIFICATIONS_SLA_DIGEST_CRON` (padrão `0 8 * * *`) e `tz = 'America/Sao_Paulo'`, criado com
  `upsertJobScheduler` no `onApplicationBootstrap` de cada instância (idempotente: um disparo por horário em qualquer
  número de instâncias). `off` remove o agendamento e não cria nada (usado nos testes, para não deixar agendamento no
  Redis a cada processo de teste). Sem `@nestjs/schedule` nem `@nestjs/locks`.
- **Contagem**: para cada pessoa ativa com perfil Analista ou Gestora, `SELECT count(*) FILTER (...)` sobre `reports`
  com o predicado de `scopePredicateSql(pessoa, 'reports.treat', 'r')` (Gestora: todas; Analista: as atribuídas;
  bloqueio ativo exclui), só `due_at` não nulo (o CHECK da feature 011 garante status com prazo correndo; aguardando o
  denunciante fica fora, D23). Vencida: `due_at < agora`; a vencer: `agora ≤ due_at < agora + 24 h`. Relógio pelo
  `REPORTS_CLOCK`.
- **Envio**: um job `send` por pessoa com `overdue` e `dueSoon` no payload (números), `jobId` por dia e pessoa; zero nas
  duas → não enfileira. O DPO não recebe (backlog: responsáveis e gestores). Pessoa com os dois perfis recebe um só
  e-mail com o alcance maior (o da Gestora).

## R6 — Ambiente

Novas variáveis (validadas no `env.schema.ts`):

- `BACKOFFICE_URL` (URL): obrigatória em produção; fora dela, `http://localhost:4300`.
- `SMTP_FROM`: passa a ser obrigatória em produção (fora dela, `canal-denuncias@localhost`).
- `SMTP_SECURE` (TLS direto, porta 465) e `SMTP_REQUIRE_TLS` (exige STARTTLS), ambos `false` por padrão (Mailpit).
- `MAIL_TRANSPORT`: `smtp` (padrão) ou `memory` (só com `NODE_ENV=test`; os testes forçam `memory`).
- `NOTIFICATIONS_SLA_DIGEST_CRON`: expressão cron de 5 campos ou `off` (padrão `0 8 * * *`; os testes forçam `off`).

## R7 — Testes

- **Transporte de teste**: `MAIL_TRANSPORT=memory` em `test/support/test-env.ts` (FORCED): nenhuma suíte depende do
  Mailpit compartilhado; as suítes da 015 leem a caixa pelo `app.get(MAIL_TRANSPORT)` e esperam com `waitFor` (o envio é
  assíncrono pela fila, com o worker no processo do teste e o prefixo `test-<pid>` da 013).
- **Não vazamento**: unitário que renderiza cada modelo e procura protocolo (`DV-`), UUID, `XQZ`, nome de categoria e de
  pessoa; e2e com relato, mensagem e categoria marcados com `XQZ` que conferem caixa, logs capturados e payloads dos jobs.
- **Fila fora do ar**: unitário do ouvinte com fila que rejeita ou nunca responde (log sem dados, sem exceção) e e2e com
  `getQueueToken` sobrescrito por uma fila que falha: envio, atribuição e mensagem respondem igual.
- **Resumo**: e2e chamando `SlaDigestService.run(agora)` com denúncias preparadas; unitário do agendamento (pattern e
  `tz`) com fila falsa.
