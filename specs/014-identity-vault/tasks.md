# Tasks: Cofre de identidade do denunciante

**Input**: `specs/014-identity-vault/` (spec, plan, research, data-model, contracts)

**Tests**: obrigatórios (princípio VII): os testes de cada história vêm antes da implementação e falham primeiro.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: pode rodar em paralelo (arquivos diferentes, sem dependência pendente)
- **[Story]**: história da spec (US1 a US6)

---

## Phase 1: Setup

- [x] T001 Decisões D101 a D107 no `docs/adr/README.md` (R1, R2, R5, R6, R8, R9, R10; conferir o último número antes) e
      nota da feature no `docs/tarefas/12-identity-vault.md` (o que foi decidido diferente do texto: worker não grava,
      lista auditada, rota de pedidos da denúncia)
- [x] T002 [P] Política de dev `docker/vault/identity-worker-dev-policy.hcl` (igual à de produção) e, no
      `docker/vault/init-transit.sh`, AppRole `identity-worker` com ids fixos de dev e o PKI `pki-identity` (CA interna
      e papel `identity-tls`), idempotentes
- [x] T003 [P] Perfil `app_identity_worker` em `docker/postgres/01-roles.sh` (senha por `APP_IDENTITY_WORKER_PASSWORD`)
      e no `test/support/global-setup.ts` (criado se faltar, como o de manutenção da trilha)

---

## Phase 2: Foundational (bloqueia todas as histórias)

- [x] T004 Teste da migration em `test/identity-vault/constraints.e2e-spec.ts`: pendente único, CHECK de consistência,
      quatro olhos, `app_runtime` sem `SELECT` em `wrapped_dek`/`payload_enc` (mas com `INSERT`/`DELETE`), permissões do
      `app_identity_worker` (lê identificações e pedidos, insere na trilha; recusa relato, `UPDATE` de pedido, `DELETE`)
- [x] T005 Migration `src/database/migrations/1796600000000-IdentityVault.ts` (índice parcial, CHECK, `REVOKE`/`GRANT`
      do `app_runtime`, permissões condicionais do `app_identity_worker`, `down()`), `@Index`/`@Check` na entidade
      `IdentityRevealRequest`, aplicada com `npm run dev:migrate`; sem enum duplicado; drift zero
- [x] T006 [P] `reporter_identities.payload_enc` em `ENCRYPTED_FIELDS` (`src/modules/crypto/encryption-context.ts`,
      comentário e teste)
- [x] T007 [P] Trilha: `IDENTITY_SEALED`, `IDENTITY_DECRYPTED`, `IDENTITY_REVEAL_REQUESTS_VIEWED` no `AuditAction` e
      metadata de `REPORT_CREATED`, `IDENTITY_*` em `audit-metadata.schemas.ts` (testes nos `.spec.ts` ao lado)
- [x] T008 [P] `src/modules/identity-vault/identity-payload.ts` (`IdentityPayloadV1Schema`, limites, schema de entrada)
      e `worker-contract.ts` (requisições e respostas fechadas), com testes unitários
- [x] T009 [P] Ambiente: `IDENTITY_WORKER_*` no `src/config/env.schema.ts` (quatro juntos ou nenhum, URL `https`,
      tempo) e `src/identity-worker/worker-env.schema.ts` (porta, banco, Vault, TLS, nome do cliente; token recusado em
      produção), com testes; `.env.example`
- [x] T010 Testes unitários do worker (falham primeiro): `identity-sealer.service.spec.ts` (lacre/abertura com chave
      falsa, DEK zerada, AAD pela denúncia, schema fechado), `reveal-guard.spec.ts` (cada motivo de recusa),
      `worker-server.spec.ts` (mTLS com certificados do PKI de teste: sem certificado, nome errado, método, tamanho,
      corpo inválido, erros sem eco), `identity-key.client.spec.ts` (só `identity-kek`)
- [x] T011 Worker: `identity-key.client.ts`, `identity-sealer.service.ts`, `reveal-guard.ts`, `worker-server.ts`,
      `identity-worker.module.ts` e `main.ts` em `src/identity-worker/` (trilha por `runAsSystem`, log JSON só com
      códigos)
- [x] T012 Cliente da API: `src/modules/identity-vault/worker-client/` (`IdentityWorkerClient` sobre `node:https` com
      `Agent` mTLS, tempo, limite de resposta, erros → `IdentityServiceUnavailable`/códigos, sem corpo nos erros) e
      teste unitário contra um servidor TLS de teste
- [x] T013 Suporte de teste: `test/support/identity-tls.ts` (certificados do PKI do Vault de teste em diretório
      temporário) e `test/identity-vault/support.ts` (worker real em processo com o perfil `app_identity_worker` e token
      da política `identity-worker-dev`; URL do perfil por `DATABASE_IDENTITY_WORKER_URL` ou derivada; app da suíte com
      `vault: 'api'`, sessões reais e `REPORTS_CLOCK`; denúncia identificada pelo envio real)
- [x] T014 [P] Convenção em `test/conventions/identity-isolation.e2e-spec.ts`: nada em `src/` fora de
      `src/identity-worker/` importa de lá; o worker não importa o `AppModule`; a string `identity-kek` só aparece no
      worker (e comentários/allowlist da API que a recusam)

**Checkpoint**: worker sobe, lacra e abre em teste; banco e trilha prontos.

---

## Phase 3: User Story 1 - O denunciante se identifica, se quiser (P1) 🎯 MVP

### Tests (falham primeiro)

- [x] T015 [P] [US1] `src/modules/reports/report-submission.schema.spec.ts`: `identity` fechado, `name` obrigatório,
      limites, só espaços, objeto vazio → 400 sem eco
- [x] T016 [US1] `test/identity-vault/submission.e2e-spec.ts`: identificado (201 no mesmo formato, `has_identity`,
      linha lacrada que o worker abre com a AAD da denúncia, `REPORT_CREATED` com `hasIdentity`, `IDENTITY_SEALED`),
      anônimo (mesmo corpo, cliente do worker não chamado, `REPORT_CREATED` sem metadata), worker fora do ar e worker
      sem Vault (503 `IDENTITY_SERVICE_UNAVAILABLE`, nada gravado, anônimo segue), validação sem eco
- [x] T017 [US1] `test/identity-vault/no-leak.e2e-spec.ts`: nome/cargo/contato (inclusive `XQZ`) fora de logs da API e
      do worker, `audit_logs`, erros e das leituras da equipe (caixa, detalhe, histórico, mensagens, notas)

### Implementation

- [x] T018 [US1] `identity` no `reportSubmissionSchema` e no envio (`ReportSubmissionService`): lacre pelo
      `IdentityWorkerClient` antes da transação; `reporter_identities` e `has_identity` na transação; metadata do
      `REPORT_CREATED`; `ReportsModule` importa o módulo do cliente; OpenAPI do envio (descrição e 503)

---

## Phase 4: User Story 2 - Quem trata a denúncia pede a revelação (P1)

### Tests

- [x] T019 [P] [US2] Unitários: `reveal-status.spec.ts` (status efetivo) e schemas (`justification` 50–2.000, não só
      espaços)
- [x] T020 [US2] `test/identity-vault/requests.e2e-spec.ts`: Gestora e Analista atribuída pedem (201, justificativa
      cifrada com a DEK da denúncia e AAD do pedido, trilha); pendente → 409; sem identificação → 409; Analista não
      atribuída, bloqueio → 404; DPO, Auditora, Administradora → 403; expurgada → 410; corrida de 20 pedidos → 1
      pendente; lista da denúncia (status efetivo, `requestedByMe`, sem justificativa)

### Implementation

- [x] T021 [US2] `reveal-status.ts`, schemas e respostas, `RevealRequestsService.create`/`listForReport` e
      `RevealRequestsController` (`@AdminApi('reports')`), módulo com as dependências

---

## Phase 5: User Story 3 - O DPO vê a fila (P2)

- [x] T022 [US3] `test/identity-vault/dpo-queue.e2e-spec.ts`: filtros por status efetivo, cursor, campos, sem relato,
      bloqueio por conflito fora da consulta, `IDENTITY_REVEAL_REQUESTS_VIEWED`, `canDecide`, Gestora → 403
- [x] T023 [US3] `RevealRequestsService.listForDecision` e `GET /identity-reveal-requests` (`RevealDecisionsController`)

---

## Phase 6: User Story 4 - O DPO aprova ou rejeita (P2)

- [x] T024 [US4] `test/identity-vault/decisions.e2e-spec.ts`: aprovar (janela = relógio + parâmetro; parâmetro mudado
      depois não altera), rejeitar, próprio pedido (pessoa Gestora + DPO) → 403 com `ACCESS_DENIED`, `UPDATE` direto
      com quem pediu → recusado pelo banco, já decidido → 409, corrida de duas decisões → uma, bloqueio → 404, pedido
      inexistente → 404, trilha
- [x] T025 [US4] `RevealDecisionsService.approve`/`reject` e rotas `approval`/`rejection`

---

## Phase 7: User Story 5 - Quem pediu vê a identidade (P2)

- [x] T026 [US5] `test/identity-vault/reveal.e2e-spec.ts`: duas aberturas (dados, `no-store`, dois `IDENTITY_REVEALED`
      e dois `IDENTITY_DECRYPTED`), relógio além da janela → 403 `REVEAL_EXPIRED` e `EXPIRED` gravado, DPO que aprovou e
      outra Gestora → 404 auditado, pendente/rejeitado → 403, perda de escopo → 404, worker fora → 503
- [x] T027 [US5] `test/identity-vault/worker-guard.e2e-spec.ts`: ordens diretas ao worker (sem passar pela API) para
      pedido pendente, janela vencida no banco, requisitante errado, decisor igual (CHECK desligado não é possível:
      provar pela consulta), inexistente → recusa sem decifrar e `IDENTITY_DECRYPTED` `DENIED`
- [x] T028 [US5] `IdentityRevealService.reveal` e `GET /identity-reveal-requests/:id/identity`

---

## Phase 8: User Story 6 - Isolamento e expurgo (P3)

- [x] T029 [P] [US6] `test/identity-vault/isolation.e2e-spec.ts`: AppRole de dev da API → 403 na `identity-kek`
      (`datakey` e `decrypt`); política de dev do worker igual à de produção; conexão sem certificado e com
      certificado de outro nome recusadas
- [x] T030 [US6] `IdentityVaultService.deleteAllForReport` (teste e2e: apaga identificação e pedidos, idempotente,
      na transação de quem chama) e export no módulo
- [x] T031 [US6] Operação: serviços `identity-tls-init` e `identity-worker` no `docker-compose.dev.yml` (sem recriar os
      existentes) e no `docker-compose.yml` (perfil `app`), `docker/vault/identity-tls-init.sh`, CI (senha do perfil,
      política montada), `docs/deploy/identity-worker.md` e `docs/deploy/vault/README.md`

---

## Phase 9: Polish

- [x] T032 `npm run openapi:export` e commit só das rotas e do schema desta feature
- [x] T033 [P] `AGENTS.md` (regras do cofre de identidade, inclusive as exceções do plano: busca do pedido antes do
      `resolve` e escopo da fila por `scopePredicateSql`), `README.md` (worker, perfil, privacidade), backlog 12 marcado
      (AppRole é `identity-worker`, não `identity-vault`) e `docs/tarefas/README.md` (decisões)
- [x] T034 Checagens separadas: lint, typecheck, test, test:e2e (com a trava), test:timing (isolado, com a trava),
      build, openapi:export

---

## Dependencies & Execution Order

- Phase 1 → Phase 2 → US1 → US2 → (US3, US4) → US5 → US6 → Polish.
- US3 e US4 dependem só da US2 (pedido) e podem andar em paralelo; US5 precisa da US4 (aprovação).
- T016/T017 dependem de T013 (worker em processo).

## Implementation Strategy

- MVP: Phases 1–3 (identificação lacrada no envio, anônimo intacto).
- Depois: US2 → US4 → US5 (fluxo de quatro olhos completo) e US3 (fila), fechando com o isolamento e a operação.
