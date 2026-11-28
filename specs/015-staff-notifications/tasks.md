# Tasks: Notificações da equipe por e-mail

**Input**: `specs/015-staff-notifications/` (spec, plan, research, data-model, contracts/notificacoes.md, quickstart)

**Tests**: obrigatórios (constituição VII): os testes de cada fase são escritos antes e vistos falhando.

**Formato**: `[ID] [P?] [Story] Descrição`. `[P]` = arquivos diferentes, sem dependência pendente.

## Phase 1: Setup

- [ ] T001 Instalar `nodemailer` 10.6.1 e `@nestjs/event-emitter` 12.0.3 em versão exata no host e no volume do stack
      de dev (`package.json`, `package-lock.json`)
- [ ] T002 Registrar D108 a D112 em `docs/adr/README.md` (R1 a R5; conferir o último número antes) e marcar o critério de
      decisão do NOT-01 em `docs/tarefas/13-notifications.md`

## Phase 2: Foundational (bloqueia todas as histórias)

- [ ] T003 [P] Testes do ambiente em `src/config/env.schema.spec.ts`: `BACKOFFICE_URL` e `SMTP_FROM` obrigatórias em
      produção, `MAIL_TRANSPORT=memory` recusado fora de `test`, cron de 5 campos ou `off`, `SMTP_SECURE`/`SMTP_REQUIRE_TLS`
- [ ] T004 Variáveis em `src/config/env.schema.ts`, `.env.example` e `docker-compose.dev.yml` (`BACKOFFICE_URL`); forçar
      `MAIL_TRANSPORT=memory` e `NOTIFICATIONS_SLA_DIGEST_CRON=off` em `test/support/test-env.ts`
- [ ] T005 [P] Teste do catálogo e do `publishDomainEvent` (não lança, loga sem dados) em
      `src/common/events/domain-events.spec.ts`
- [ ] T006 Catálogo `src/common/events/domain-events.ts` e `EventEmitterModule.forRoot()` em `src/app.module.ts`
- [ ] T007 [P] Testes dos modelos em `src/modules/notifications/notification-templates.spec.ts`: cada tipo renderiza
      assunto fixo, texto puro com o link e a linha de aviso; nenhum UUID, `DV-`, `XQZ`; resumo só com os dois números
- [ ] T008 [P] Testes do payload em `src/modules/notifications/notification-kind.spec.ts` (recusa texto, e-mail e campo
      extra; `jobId` por evento e pessoa)
- [ ] T009 [P] Testes dos transportes em `src/modules/notifications/smtp-mail.transport.spec.ts` (opções fixas, erro vira
      `MailDeliveryError` só com o código, sem endereço nem resposta do servidor) e
      `src/modules/notifications/in-memory-mail.transport.spec.ts`
- [ ] T010 `notification-kind.ts`, `notification-templates.ts`, `mail-transport.ts`, `smtp-mail.transport.ts`,
      `in-memory-mail.transport.ts` em `src/modules/notifications/`
- [ ] T011 Processador `send` em `src/modules/notifications/notifications.processor.ts` (pessoa ativa, envio, erro só
      com o código, `systemJob`) e `notifications.module.ts` (fila, transporte por `MAIL_TRANSPORT`, `REPORTS_CLOCK`)
- [ ] T012 [P] Teste unitário do processador `send` em `src/modules/notifications/notifications.processor.spec.ts`
      (bloqueada, desativada e inexistente não recebem; falha de SMTP relançada genérica; log sem endereço)
- [ ] T013 Ouvinte base em `src/modules/notifications/notifications.listener.ts` + `notification-recipients.ts`
      (enfileirar com teto de 5 s, erro → log sem dados) com teste unitário em `notifications.listener.spec.ts` (fila que
      rejeita e fila que não responde)
- [ ] T014 Suporte e2e em `test/notifications/support.ts` (app com transporte em memória, `waitForMail`, caixa limpa)

**Checkpoint**: um job `send` enfileirado à mão chega na caixa em memória.

## Phase 3: User Story 1 — nova denúncia (P1) 🎯 MVP

- [ ] T015 [US1] E2E em `test/notifications/new-report.e2e-spec.ts`: Gestoras ativas recebem um e-mail cada; bloqueada,
      desativada, Analista e DPO não; job repetido não duplica; com a fila falhando o envio responde 201 igual
- [ ] T016 [US1] Publicar `report.created` depois do commit em `src/modules/reports/report-submission.service.ts` e ouvir
      em `notifications.listener.ts`

## Phase 4: User Story 2 — atribuição (P1)

- [ ] T017 [US2] E2E em `test/notifications/assignment.e2e-spec.ts`: Analista recebe; reatribuição avisa a nova; a mesma
      pessoa e a remoção não avisam; quem se atribui não recebe; desativada entre o evento e o envio não recebe
- [ ] T018 [US2] `RETURNING id` e publicação de `report.assigned` depois do commit em
      `src/modules/case-management/assignment.service.ts`; ouvir em `notifications.listener.ts`

## Phase 5: User Story 3 — mensagem do denunciante (P1)

- [ ] T019 [US3] E2E em `test/notifications/reporter-message.e2e-spec.ts`: responsável recebe; sem responsável, Gestoras
      sem bloqueio na denúncia; mensagem da equipe não avisa; fila falhando não muda a resposta; nada do texto (`XQZ`) na
      caixa, nos logs nem no payload
- [ ] T020 [US3] Publicar `message.reporter-sent` depois do commit em `src/modules/messages/reporter-messages.service.ts`
      e ouvir em `notifications.listener.ts`

## Phase 6: User Story 4 — resumo diário (P2)

- [ ] T021 [P] [US4] Teste do agendamento em `src/modules/notifications/sla-digest.scheduler.spec.ts` (pattern e `tz`
      `America/Sao_Paulo`; `off` remove)
- [ ] T022 [US4] E2E em `test/notifications/sla-digest.e2e-spec.ts`: contagens por Analista e Gestora; bloqueio exclui;
      aguardando o denunciante não conta; zero e zero não recebe; DPO não recebe; Gestora que também é Analista recebe um só;
      rodar duas vezes no mesmo dia não duplica
- [ ] T023 [US4] `sla-digest.service.ts`, `sla-digest.scheduler.ts` e o job `sla-digest` no processador

## Phase 7: Avisos da revelação (P3, ligação com a 014)

- [ ] T024 Testes do ouvinte para `identity-reveal.requested` (DPOs ativos sem bloqueio, menos quem pediu) e
      `identity-reveal.decided` (quem pediu) em `test/notifications/identity-reveal.e2e-spec.ts`, emitindo o evento pelo
      `EventEmitter2`
- [ ] T025 Ouvintes da revelação em `notifications.listener.ts`; se o serviço da 014 já estiver commitado, publicar nele
      depois do commit; senão, registrar a pendência no backlog da 014 e no relatório

## Phase 8: Polish

- [ ] T026 [P] E2E de não vazamento em `test/notifications/no-leak.e2e-spec.ts` (relato, categoria e mensagem com `XQZ`;
      caixa, logs capturados e dados dos jobs no Redis)
- [ ] T027 [P] Documentar em `AGENTS.md` (regras das notificações), `README.md` (variáveis e Mailpit) e marcar NOT-01 a
      NOT-03 em `docs/tarefas/13-notifications.md` e MSG-05 em `docs/tarefas/10-messages.md`
- [ ] T028 Limiar de cobertura de `src/modules/notifications/**` em `vitest.config.coverage.ts`; checagens em separado:
      format, lint, typecheck, `npm test`, `test:e2e` (trava), `test:timing` (trava, isolado), build

## Dependências

- Setup → Foundational → US1 → US2/US3 (independentes entre si, mesmo ouvinte: sequenciais) → US4 → revelação → Polish.
- MVP: Phases 1 a 3.

## Analyze (2026-11-28)

Sem achado CRÍTICO ou ALTO. Corrigidos:

- **A1 (MÉDIO, cobertura)**: o edge case "pessoa com dois perfis recebe um só resumo" não tinha teste → incluído na T022.
- **A2 (MÉDIO, constituição VII)**: módulo sem limiar de cobertura de 80% → T028.
- **A3 (MÉDIO, ambiguidade)**: o `jobId` só impede duplicata enquanto o job está no histórico do Redis (até 1.000
  concluídos) → registrado no R4 do research (repetições reais acontecem em segundos; o resumo tem um disparo por dia).
- **A4 (BAIXO)**: FR-013 (sem trilha) não tem teste próprio: coberto pelo desenho (nenhuma chamada ao `AuditService` no
  módulo); aceito.
