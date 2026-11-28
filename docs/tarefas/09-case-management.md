# 09 · case-management

**Objetivo:** tratar a denúncia. Máquina de estados, atribuição, prioridade, conflito de interesse, notas internas e
histórico.

**Depende de:** REP-04, ACL-02, CAT-04, AUDIT-02, CRYPTO-03.

> **Feature 011 (D80 a D86, `specs/011-case-management/`).** Contrato em
> `specs/011-case-management/contracts/gestao-caso-api.md`. Ajustes ao texto abaixo decididos em 28/11/2026:
>
> - Transição com corpo `{ to, outcome?, justification?, from? }`; corrida perdida ou `from` desatualizado → 409
>   `REPORT_CHANGED`; códigos 400 `ASSIGNEE_REQUIRED`, `JUSTIFICATION_REQUIRED`, `OUTCOME_REQUIRED`, `OUTCOME_NOT_ALLOWED`.
> - `UNDER_INVESTIGATION → AWAITING_REPORTER` sem exigir mensagem até a MSG-03 (D82). A Gestora também retoma. **Feature
>   012 (D89):** a exigência entrou em vigor — mensagem da equipe depois da última entrada em investigação, 400
>   `REPORTER_MESSAGE_REQUIRED`, `unmet: ['REPORTER_MESSAGE']`, a mesma condição na gravação.
> - Escritas respondem `ReportCaseState`; o detalhe (REP-04) ganha `replyDueAt`, `retentionUntil` e `allowedTransitions`.
> - Rotas a mais: `GET /reports/:id/assignable-users` e `GET /reports/:id/access-blocks` (ativos, com motivo, só Gestora).
> - Bloqueio removido é encerrado (`released_at`), não apagado (D85). RET-01 feita junto (D83). CASE-08 fica fora.
>
> **Como as próximas tarefas reaproveitam:** MSG-01 chama `CaseTransitions.apply(manager, { reportId, from:
'AWAITING_REPORTER', to: 'UNDER_INVESTIGATION', actor: { type: 'REPORTER' } })` na transação da mensagem (409
> `REPORT_CHANGED` se o status já mudou); MSG-03 acrescenta a pré-condição `REPORTER_MESSAGE` à regra de
> `UNDER_INVESTIGATION → AWAITING_REPORTER` em `report-state-machine.ts` (e o `unmet`/400 correspondentes); CASE-08 lê
> `reports.reply_due_at` (proposta: vencimento calculado na leitura, sem job); textos novos com a DEK da denúncia pelo
> `CaseTextCipher`.

---

### CASE-01 · Máquina de estados

**Estimativa:** G · **Marco:** MVP

- **Arquivos:** `src/modules/case-management/report-state-machine.ts`, `transition.service.ts`.
- **Entidades:** `Report`, `ReportStatusHistory`.

| De                                         | Para                  | Quem                                      | Exige                           |
| ------------------------------------------ | --------------------- | ----------------------------------------- | ------------------------------- |
| `RECEIVED`                                 | `IN_TRIAGE`           | COMPLIANCE_MANAGER                        | —                               |
| `IN_TRIAGE`                                | `UNDER_INVESTIGATION` | COMPLIANCE_MANAGER                        | responsável atribuído           |
| `IN_TRIAGE`                                | `INVALID`             | COMPLIANCE_MANAGER                        | justificativa                   |
| `UNDER_INVESTIGATION`                      | `AWAITING_REPORTER`   | responsável ou gestor                     | mensagem enviada ao denunciante |
| `AWAITING_REPORTER`                        | `UNDER_INVESTIGATION` | denunciante (ao responder) ou responsável | —                               |
| `UNDER_INVESTIGATION`, `AWAITING_REPORTER` | `CONCLUDED`           | responsável ou gestor                     | desfecho e justificativa        |
| `CONCLUDED`, `INVALID`                     | `ARCHIVED`            | COMPLIANCE_MANAGER                        | —                               |

**Critérios de aceite**

- [x] Tabela de transições em código, numa função pura, com testes para cada transição válida e inválida.
- [x] A mudança é um `UPDATE ... WHERE id = :id AND status = :de` e confere as linhas afetadas. Duas transições
      simultâneas: uma vence e a outra recebe 409.
- [x] Na mesma transação: atualiza status, `due_at` (CAT-04), `closed_at` e `retention_until` (RET-01) quando encerra,
      grava `report_status_history` (justificativa cifrada com a DEK da denúncia) e grava a auditoria.
- [x] A CHECK `report_outcome_only_when_closed` é respeitada: desfecho só em `CONCLUDED`.
- [x] Ao entrar em `AWAITING_REPORTER`, grava `reports.reply_due_at` com `computeDeadlines(...).reporterReplyDueAt` no
      mesmo `UPDATE`; ao sair, volta a nulo (CHECK `CHK_reports_reply_due_at_awaiting`, D78). Concluir exige desfecho
      (CHECK `CHK_reports_concluded_has_outcome`, D78).

### CASE-02 · Endpoint de transição

**Estimativa:** P · **Marco:** MVP · **Depende de:** CASE-01

- **Endpoints:** `POST /api/admin/v1/reports/:id/transitions`, corpo `{ to, outcome?, justification? }`.
- **Auditoria:** `REPORT_STATUS_CHANGED` (metadata: `from`, `to`, `outcome`).

**Critérios de aceite**

- [x] Transição inválida: 409 com o código do motivo. Falta de requisito (desfecho, justificativa, responsável): 400.

### CASE-03 · Atribuição

**Estimativa:** M · **Marco:** MVP · **Depende de:** ACL-02

- **Entidades:** `ReportAssignment`, `Report.assignedToId`.
- **Endpoints:** `PUT /api/admin/v1/reports/:id/assignee` (`{ userId }`) e `DELETE /api/admin/v1/reports/:id/assignee`
  (perfil `COMPLIANCE_MANAGER`).
- **Auditoria:** `REPORT_ASSIGNED`, `REPORT_UNASSIGNED`.

**Critérios de aceite**

- [x] Só aceita usuário ativo com perfil `ANALYST` e sem bloqueio por conflito naquela denúncia.
- [x] A atribuição trava a linha do analista (`SELECT … FOR SHARE`) e confere status e perfil na mesma transação,
      para não escapar da regra que impede desativar quem tem denúncias abertas atribuídas (feature 005, research R4).
- [x] Fecha a atribuição anterior (`released_at`) e abre a nova, na mesma transação.
- [x] Gera notificação para o analista quando NOT-02 estiver pronta (feature 015, D111).

### CASE-04 · Prioridade

**Estimativa:** P · **Marco:** MVP · **Depende de:** ACL-02

- **Endpoints:** `PUT /api/admin/v1/reports/:id/priority` (perfil `COMPLIANCE_MANAGER`).
- **Auditoria:** `REPORT_PRIORITY_CHANGED`.

### CASE-05 · Conflito de interesse

**Estimativa:** M · **Marco:** MVP · **Depende de:** ACL-02

- **Entidades:** `ReportAccessBlock`.
- **Endpoints:** `POST /api/admin/v1/reports/:id/access-blocks` (`{ userId, reason }`, perfil `COMPLIANCE_MANAGER`),
  `DELETE /api/admin/v1/reports/:id/access-blocks/:userId` e `POST /api/admin/v1/reports/:id/access-blocks/me` (o
  próprio usuário declara conflito).
- **Auditoria:** `REPORT_ACCESS_BLOCKED`, `REPORT_ACCESS_UNBLOCKED`.

**Critérios de aceite**

- [x] Motivo cifrado com a DEK da denúncia.
- [x] Bloquear o responsável atual desfaz a atribuição na mesma transação.
- [x] Quem declara conflito sobre si mesmo perde o acesso na hora.
- [x] Só remove bloqueio quem tem perfil de gestor e não está bloqueado naquela denúncia.

### CASE-06 · Notas internas

**Estimativa:** M · **Marco:** MVP · **Depende de:** CRYPTO-03

- **Entidades:** `InternalNote`.
- **Endpoints:** `POST` e `GET /api/admin/v1/reports/:id/notes`.
- **Auditoria:** `INTERNAL_NOTE_CREATED`, `INTERNAL_NOTES_VIEWED`.

**Critérios de aceite**

- [x] Texto até 5.000 caracteres, cifrado com AAD `internal_notes.body_enc:<id>`.
- [x] Nenhuma rota pública expõe notas (teste).

### CASE-07 · Histórico

**Estimativa:** P · **Marco:** MVP · **Depende de:** CASE-01, CASE-03

- **Endpoints:** `GET /api/admin/v1/reports/:id/history`.
- **Auditoria:** coberta por `REPORT_VIEWED`.

**Critérios de aceite**

- [x] Linha do tempo única com mudanças de status (com justificativa decifrada), atribuições e bloqueios.

### CASE-08 · Prazo de resposta do denunciante

**Estimativa:** P · **Marco:** Produção · **Depende de:** CASE-01, TRV-05

**Critérios de aceite**

- [ ] Job diário marca as denúncias em `AWAITING_REPORTER` com prazo vencido (`reply_due_at`, D78), para aparecerem no
      filtro de vencidas.
- [ ] Não muda status sozinho: quem encerra por falta de resposta é a equipe.

### CASE-09 · Equipe que pode ser bloqueada por conflito

**Estimativa:** P · **Marco:** MVP · **Depende de:** CASE-04

Pedido do front (feature 008 do backoffice, 28/11/2026): a Gestora só consegue escolher quem bloquear pela lista de
analistas elegíveis (`/assignable-users`), então não há como bloquear outra Gestora ou o DPO por conflito de interesse.

> **Feito em 28/11/2026 (D93).** `GET /api/admin/v1/reports/:id/blockable-users`, contrato em
> `specs/011-case-management/contracts/gestao-caso-api.md`. O `POST /access-blocks` já aceitava Gestora e DPO (D85).

**Critérios de aceite**

- [x] Rota de leitura só para a Gestora (`GET /api/admin/v1/reports/:id/blockable-users` ou equivalente) com as pessoas
      ativas da equipe que leem denúncias (Analistas, Gestoras, DPO), `{ id, name, roles }`, sem quem já está bloqueado.
- [x] Mesmo escopo e mesma auditoria do `access-blocks`. OpenAPI exportado.
- [x] O 503 (cofre de chaves) do `POST /reports/:id/transitions`, que está no contrato da 011, entra também no
      `openapi/admin.json`.
