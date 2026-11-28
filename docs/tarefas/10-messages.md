# 10 · messages

**Objetivo:** conversa anônima entre denunciante e equipe. Para o denunciante, quem responde aparece só como "Equipe
de apuração".

**Depende de:** PUB-02, CASE-01, CRYPTO-03, ACL-02.

> **Feature 012 (D87 a D91, `specs/012-report-messages/`).** Contrato em
> `specs/012-report-messages/contracts/mensagens-api.md`. Ajustes ao texto abaixo decididos em 28/11/2026:
>
> - Corpo `{ body }` com 1 a 5.000 caracteres, não só espaços, nas duas partes. Denúncia encerrada → 409 `REPORT_CLOSED`
>   também para a equipe (Q2).
> - Rota pública: `{ items: [{ id, author, body, sentOn }] }` sem paginação (teto de 2.000); `id` é opaco (HMAC), não o
>   UUID v7, que embute o horário (D87).
> - Limite do denunciante (D90): 10 envios a cada 15 min por denúncia e 120 por minuto no total → 429
>   `TOO_MANY_MESSAGES`; teto de 500 mensagens do denunciante por denúncia → 409 `MESSAGE_LIMIT_REACHED`.
> - A equipe vê o instante exato de todas as mensagens (risco aceito, D87) e só se foi lida (`read`), nunca quando.
>   Só quem trata a denúncia marca as do denunciante como lidas; o DPO não (D91).
> - MSG-03 exige a mensagem da equipe para aguardar o denunciante (D89). MSG-05 fica para a feature de notificações.

---

### MSG-01 · Denunciante envia mensagem

**Estimativa:** M · **Marco:** MVP

- **Entidades:** `Message` (`author_type = REPORTER`, `author_user_id` nulo).
- **Endpoints:** `POST /api/public/v1/me/messages`.
- **Auditoria:** `MESSAGE_SENT` com `actorType = REPORTER`.

**Critérios de aceite**

- [x] Texto puro de 1 a 5.000 caracteres, cifrado com AAD `messages.body_enc:<id>`.
- [x] Se a denúncia está em `AWAITING_REPORTER`, volta para `UNDER_INVESTIGATION` pela máquina de estados, na mesma
      transação (`CaseTransitions.apply` com ator denunciante, feature 011).
- [x] Denúncia encerrada (`CONCLUDED`, `INVALID`, `ARCHIVED`) recusa mensagem (409).

### MSG-02 · Denunciante lê as mensagens

**Estimativa:** P · **Marco:** MVP · **Depende de:** MSG-01

- **Endpoints:** `GET /api/public/v1/me/messages`.
- **Auditoria:** `MESSAGES_VIEWED` com `actorType = REPORTER`.

**Critérios de aceite**

- [x] O autor de cada mensagem vem em **código**: `REPORTER` (o próprio denunciante) ou `TEAM` (equipe), sem id e sem
      nome de quem escreveu. O rótulo "Equipe de apuração" fica no front. Proposta vinda do plano da feature 003 do
      web, aprovada em 2026-11-28.
- [x] A rota pública devolve só a **data** de cada mensagem (`AAAA-MM-DD`, sem hora), tanto das mensagens da equipe
      quanto das do próprio denunciante: o denunciante e as exportações veem só datas, para que o horário não possa
      ser cruzado com crachá ou VPN (decidido pelo usuário em 2026-11-28). A equipe continua vendo o horário exato
      nas rotas administrativas (MSG-04).
- [x] Teste: a resposta da rota pública não contém nenhum horário (nem `T`, nem fuso), só a data.
- [x] Marca as mensagens da equipe como lidas (`read_at`).

### MSG-03 · Equipe envia mensagem

**Estimativa:** P · **Marco:** MVP · **Depende de:** ACL-02

- **Endpoints:** `POST /api/admin/v1/reports/:id/messages`.
- **Auditoria:** `MESSAGE_SENT` com `actorType = STAFF`.

**Critérios de aceite**

- [x] Só o responsável ou o gestor com acesso (ACL-02).
- [x] Passa a valer a exigência de mensagem da equipe para `UNDER_INVESTIGATION → AWAITING_REPORTER` (D82): mensagem
      `STAFF` criada depois da última entrada em `UNDER_INVESTIGATION`, conferida também no `WHERE` da gravação; 400
      `REPORTER_MESSAGE_REQUIRED` e `unmet: 'REPORTER_MESSAGE'` no `allowedTransitions` (acréscimos ao contrato da 011).
- [x] A CHECK `message_author_consistency` é respeitada (STAFF sempre com usuário).

### MSG-04 · Equipe lê as mensagens

**Estimativa:** P · **Marco:** MVP · **Depende de:** ACL-02

- **Endpoints:** `GET /api/admin/v1/reports/:id/messages`.
- **Auditoria:** `MESSAGES_VIEWED`.

**Critérios de aceite**

- [x] Para a equipe aparece o nome de quem enviou mensagens internas da equipe.
- [x] Marca as mensagens do denunciante como lidas (só quem trata a denúncia; o DPO não).

### MSG-05 · Notificação de nova mensagem

**Estimativa:** P · **Marco:** Produção · **Depende de:** NOT-02

**Critérios de aceite**

- [x] Mensagem do denunciante gera notificação ao responsável, sem conteúdo (feature 015; sem responsável, as
      Gestoras sem bloqueio na denúncia).

> Fora da feature 012: depende do NOT-02 (módulo de notificações vazio). A feature de notificações pode reagir ao
> `MESSAGE_SENT` com ator denunciante; nunca levar o texto. Anexos em mensagem ficam com a ATT-02 (PTRK-03).
