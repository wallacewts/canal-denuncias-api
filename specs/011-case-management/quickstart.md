# Quickstart: validar a gestão do caso

Pré-requisitos: stack de dev rodando (`docker-compose.dev.yml`, D72), migrations aplicadas (`npm run dev:migrate`),
uma Gestora, duas Analistas e um DPO criados com senha trocada e MFA (feature 006), e uma denúncia enviada pelo portal
ou por `POST /api/public/v1/reports`. Não pare nem recrie containers; uma suíte e2e por vez.

## Testes

```bash
npm run dev:test -- src/modules/case-management src/modules/retention     # função pura, expurgo, prazos
npm run dev:test:e2e -- test/case-management/transitions.e2e-spec.ts      # uma suíte por vez
npm run dev:test:e2e -- test/case-management/concurrency.e2e-spec.ts
npm run dev:test:e2e -- test/access-control/report-scope.e2e-spec.ts      # concordância com bloqueios encerrados
```

## Roteiro manual (sessão da Gestora, cabeçalhos de origem como no README)

1. `GET /api/admin/v1/reports/:id` → `status: RECEIVED`, `allowedTransitions: [{ to: 'IN_TRIAGE', requires: [], unmet: [] }]`.
2. `POST …/transitions { "to": "IN_TRIAGE", "from": "RECEIVED" }` → 200, `dueAt` = agora + `sla.triageHours`.
3. `POST …/transitions { "to": "UNDER_INVESTIGATION" }` → 400 `ASSIGNEE_REQUIRED`.
4. `GET …/assignable-users` → as duas analistas; `PUT …/assignee { "userId": "<analista A>" }` → 200,
   `assignedTo` = A.
5. `POST …/transitions { "to": "UNDER_INVESTIGATION" }` → 200, `dueAt` = agora + `sla.investigationDays`.
6. `POST …/access-blocks { "userId": "<analista A>", "reason": "Citada no relato" }` → 201, `assignedTo: null`; com a
   sessão da analista A, `GET /reports/:id` → 404 e a denúncia some da caixa dela.
7. `DELETE …/access-blocks/<analista A>` → 200; `PUT …/assignee` com A de novo.
8. Com a sessão da analista A: `POST …/notes { "body": "Contato com TI" }` → 201; `POST …/transitions
{ "to": "AWAITING_REPORTER" }` → 200, `replyDueAt` preenchido e `dueAt` nulo; `{ "to": "UNDER_INVESTIGATION" }` → 200.
9. `POST …/transitions { "to": "CONCLUDED", "outcome": "SUBSTANTIATED", "justification": "Vazamento confirmado" }` →
   200, `closedAt` e `retentionUntil` = `closedAt` + `retention.substantiatedDays`.
10. Sessão do DPO: `GET …/notes` → a nota; `GET …/history` → triagem, atribuição, bloqueio, desbloqueio, investigação,
    conclusão com a justificativa; `POST …/notes` → 403.
11. Gestora: `PUT /api/admin/v1/settings/retention.substantiatedDays` (sessão do DPO) e conferir que `retentionUntil`
    da denúncia não mudou; `POST …/transitions { "to": "ARCHIVED" }` → 200, mesmas datas.
12. No portal (feature 010): o andamento mostra `CONCLUDED` com o desfecho e nenhuma justificativa.
13. Conferir: `SELECT action, metadata FROM audit_logs ORDER BY id DESC LIMIT 20` só com ids e códigos; nenhum trecho
    de justificativa, nota ou motivo nos logs da API (`docker compose -p canal-denuncias-dev logs api`).
