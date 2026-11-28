# Implementation Plan: Notificações da equipe por e-mail

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-28 | **Spec**:
[spec.md](spec.md)

**Input**: Feature specification from `specs/015-staff-notifications/spec.md`

## Summary

NOT-01 a NOT-03 e MSG-05, sobre a fila `notifications` (feature 001), o padrão de processador no processo da API da
feature 013 (`WorkerHost`, `systemJob`, `QUEUE_PREFIX`), `jobPayloadSchema`/`addValidatedJob`, `scopePredicateSql`,
`REPORTS_CLOCK` e as escritas das features 009, 011 e 012:

- **Eventos** (`@nestjs/event-emitter`): catálogo `src/common/events/domain-events.ts`; envio de denúncia, atribuição e
  mensagem do denunciante publicam depois do commit; tipos da revelação prontos para a 014.
- **Ouvinte** (`NotificationsListener`): resolve os destinatários no banco e enfileira um job `send` por pessoa, com
  `jobId` por evento e pessoa e teto de 5 s; erro → log sem dados.
- **Processador** (`NotificationsProcessor`, fila `notifications`): `send` lê e-mail e situação da pessoa, renderiza o
  modelo e envia pela porta `MAIL_TRANSPORT` (`nodemailer` SMTP; memória nos testes); `sla-digest` calcula o resumo e
  enfileira os `send`.
- **Agendamento**: `upsertJobScheduler` do BullMQ com cron e `tz` `America/Sao_Paulo` (D30).

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes — TypeORM 1.x, zod 4, `@nestjs/bullmq`/`bullmq` 6, `ioredis`, `nestjs-pino`,
`@nestjs/config`. **Novas, em versão exata (aprovadas pelo usuário)**: `nodemailer` 10.6.1 (tipos próprios) e
`@nestjs/event-emitter` 12.0.3 (traz `eventemitter2` 6.4.9). Avaliado e descartado: `@nestjs/mail` 0.0.2 (R1),
`@nestjs/schedule`/`@nestjs/locks` (D30 já resolve), `@nestjs/outbox` (R3).

**Storage**: nenhuma mudança de schema (sem migration). Postgres só lido (`users`, `user_roles`, `reports`,
`report_access_blocks`, `report_assignments` com `RETURNING id`). Redis: jobs da fila `notifications` e o agendamento do
resumo.

**Testing**: Vitest. Unitários: modelos (não vazamento), payload, transporte SMTP (erro sem endereço), transporte em
memória, ouvinte (destinatários pela consulta, fila falhando ou lenta), agendamento, ambiente. E2E com Postgres, Redis e
Vault reais, sessões reais e acesso real do denunciante, transporte em memória: cada aviso, bloqueada/desativada,
própria ação, idempotência, fila fora, resumo, não vazamento.

**Target Platform**: container Linux (`node:26-alpine`, sem root), on-premise.

**Project Type**: web-service (API NestJS).

**Performance Goals**: nenhuma latência a mais nas rotas que publicam (o `emit` não espera o ouvinte).

**Constraints**:

- E-mail, fila e log sem nenhum dado da denúncia; endereço só lido no envio, nunca no Redis nem em log.
- Publicação só depois do commit; falha de aviso nunca derruba nem desfaz a operação.
- Nenhuma rota, habilidade, política, ação de trilha ou migration nova (sem `openapi:export`).
- Stack de dev compartilhado: travas de e2e e git, commits com caminhos explícitos, releitura de ADR, `AGENTS.md`,
  backlogs, `app.module.ts`, `env.schema.ts`, `test-env.ts` e módulos de fila antes de cada edição pontual.

**Scale/Scope**: 1 módulo preenchido (`notifications`), 3 publicadores, 2 dependências, 6 variáveis de ambiente, 4 user
stories.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] **I. Anonimato**: o aviso do envio e da mensagem do denunciante não lê nada da requisição pública; payloads só
      com ids; o denunciante nunca recebe e-mail (D06).
- [x] **II. Minimização**: e-mail sem conteúdo nem metadado da denúncia (teste por modelo e e2e com `XQZ`); fila só com
      UUID, enum e número; erros de envio só com código; nada sai além do SMTP da empresa (nenhuma telemetria).
- [x] **III. Criptografia**: nada é decifrado; o aviso não toca em conteúdo cifrado nem no Vault.
- [x] **IV. Acesso mínimo**: o resumo conta pelo `scopePredicateSql` (`reports.treat`) no `WHERE`, com bloqueio; os
      destinatários excluem bloqueio ativo na denúncia; nenhuma rota nova.
- [x] **V. Auditoria**: sem registro (NOT-01: o e-mail não contém dado de denúncia); o processador roda em `systemJob`.
- [x] **VI. Banco**: só leitura; o `RETURNING id` da atribuição não muda o schema.
- [x] **VII. Testes primeiro**: não vazamento, bloqueada/desativada, própria ação, escopo do resumo e fila fora escritos
      antes e vistos falhando.
- [x] **VIII. Qualidade**: pacote oficial avaliado antes (`@nestjs/mail` descartado com motivo; `@nestjs/event-emitter`
      adotado); versões exatas; lint, tipos, testes, e2e, timing e build.
- [x] **IX. Simplicidade**: sem outbox, sem preferências por pessoa, sem HTML; decisões D108 a D112 no ADR antes do
      código.

Re-check depois do design: sem violações; nada em Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/015-staff-notifications/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/notificacoes.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/common/events/domain-events.ts            # catálogo dos eventos + publishDomainEvent
src/config/env.schema.ts                      # BACKOFFICE_URL, SMTP_SECURE/REQUIRE_TLS, MAIL_TRANSPORT, cron
src/app.module.ts                             # EventEmitterModule.forRoot()
src/modules/notifications/
├── notifications.module.ts
├── notification-kind.ts                      # enum NotificationKind + payload do job (jobPayloadSchema)
├── notification-templates.ts                 # renderNotification (função pura)
├── mail-transport.ts                         # porta MAIL_TRANSPORT, MailDeliveryError, fábrica
├── smtp-mail.transport.ts                    # nodemailer
├── in-memory-mail.transport.ts               # só NODE_ENV=test
├── notification-recipients.ts                # consultas dos destinatários
├── notifications.listener.ts                 # @OnEvent → jobs
├── notifications.processor.ts                # WorkerHost: send e sla-digest
├── sla-digest.service.ts                     # contagem por pessoa
└── sla-digest.scheduler.ts                   # upsertJobScheduler no bootstrap
src/modules/reports/report-submission.service.ts      # publica report.created
src/modules/case-management/assignment.service.ts     # publica report.assigned
src/modules/messages/reporter-messages.service.ts     # publica message.reporter-sent
test/support/test-env.ts                      # MAIL_TRANSPORT=memory, cron off (FORCED)
test/notifications/                           # e2e
```

**Structure Decision**: tudo no módulo `notifications`, que já existe vazio no `AppModule`; os publicadores dependem só
do `EventEmitter2` e do catálogo em `src/common/events` (nunca do módulo de notificações).

## Complexity Tracking

Nenhuma violação.
