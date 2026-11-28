# Quickstart: validar as mensagens

Stack de dev compartilhado (D72): não pare nem recrie containers, nunca `down -v`, uma suíte e2e por vez. Nada de
migration nesta feature (`npm run dev:migrate` não muda nada).

## Testes

```bash
npm run dev:test                                                     # unitários (máquina de estados, id público, schemas, trilha)
npm run dev:test:e2e -- test/messages/reporter-messages.e2e-spec.ts  # uma suíte por vez
npm run dev:test:e2e -- test/messages/staff-messages.e2e-spec.ts
npm run dev:test:e2e -- test/messages/rate-limit.e2e-spec.ts         # prefixo próprio no Redis
npm run dev:test:e2e -- test/messages/concurrency.e2e-spec.ts
npm run dev:test:e2e -- test/messages/no-leak.e2e-spec.ts
npm run dev:test:e2e -- test/case-management/transitions.e2e-spec.ts # exigência da D82
```

## Roteiro manual

1. Enviar uma denúncia pelo portal ou por `POST /api/public/v1/reports`; guardar protocolo e chave.
2. Gestora: triagem, atribuição e investigação (feature 011). `GET /api/admin/v1/reports/:id` mostra a transição para
   `AWAITING_REPORTER` com `unmet: ['REPORTER_MESSAGE']`.
3. Analista: `POST /api/admin/v1/reports/:id/messages` `{ "body": "Pode detalhar o sistema afetado?" }` → 201; o detalhe
   passa a `unmet: []`; transição para `AWAITING_REPORTER` → 200.
4. Denunciante: `POST /api/public/v1/tracking/sessions` → credencial; `GET /api/public/v1/me/messages` → a pergunta com
   `author: "TEAM"` e só a data; `POST /api/public/v1/me/messages` → 201; `GET /api/public/v1/me/report` → `IN_REVIEW`.
5. Analista: `GET /api/admin/v1/reports/:id/messages` → a resposta com `author: { type: "REPORTER" }`, `read: true`
   depois da leitura; `GET /reports/:id/history` mostra a volta com ator denunciante.
6. Conferir `audit_logs`: `MESSAGE_SENT`/`MESSAGES_VIEWED` do denunciante com IP e user-agent nulos; nenhum texto.
