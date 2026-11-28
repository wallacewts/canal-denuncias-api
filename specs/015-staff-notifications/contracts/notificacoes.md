# Contrato: notificações da equipe

Sem rotas HTTP. O contrato são os eventos de domínio (para os módulos que publicam, inclusive a 014), os modelos de
e-mail e o ambiente.

## Eventos (`src/common/events/domain-events.ts`)

Publicados com `publishDomainEvent(emitter, DOMAIN_EVENTS.x, payload)` **depois** do commit da transação. Payload só com
UUIDs.

| Constante                 | Nome                        | Payload                                                |
| ------------------------- | --------------------------- | ------------------------------------------------------ |
| `reportCreated`           | `report.created`            | `{ reportId }`                                         |
| `reportAssigned`          | `report.assigned`           | `{ reportId, assignmentId, assigneeId, assignedById }` |
| `reporterMessageSent`     | `message.reporter-sent`     | `{ reportId, messageId }`                              |
| `identityRevealRequested` | `identity-reveal.requested` | `{ reportId, requestId, requestedById }`               |
| `identityRevealDecided`   | `identity-reveal.decided`   | `{ reportId, requestId, requestedById, decidedById }`  |

**Para a feature 014 (ou para a 015, se a 014 terminar antes)**: no serviço da revelação, depois do commit do pedido,
`publishDomainEvent(this.events, DOMAIN_EVENTS.identityRevealRequested, { reportId, requestId, requestedById })`; depois
do commit da decisão (aprovar ou recusar), `identityRevealDecided` com `decidedById`. O módulo precisa só do
`EventEmitter2` (o `EventEmitterModule` é global).

## Modelos (texto puro, `renderNotification`)

Todos terminam com o link `BACKOFFICE_URL` e a linha "Este é um aviso automático do Canal de Denúncias. Por segurança,
nenhum dado da denúncia é enviado por e-mail."

| Aviso                       | Assunto                                               | Corpo (resumo)                                    |
| --------------------------- | ----------------------------------------------------- | ------------------------------------------------- |
| `NEW_REPORT`                | Canal de Denúncias: nova denúncia recebida            | Há uma nova denúncia aguardando triagem.          |
| `REPORT_ASSIGNED`           | Canal de Denúncias: denúncia atribuída a você         | Uma denúncia foi atribuída a você.                |
| `REPORTER_MESSAGE`          | Canal de Denúncias: nova mensagem do denunciante      | O denunciante enviou uma nova mensagem.           |
| `IDENTITY_REVEAL_REQUESTED` | Canal de Denúncias: pedido de revelação de identidade | Há um pedido de revelação aguardando sua decisão. |
| `IDENTITY_REVEAL_DECIDED`   | Canal de Denúncias: decisão sobre pedido de revelação | Seu pedido de revelação recebeu uma decisão.      |
| `SLA_DIGEST`                | Canal de Denúncias: resumo diário de prazos           | Vencidas: N. Vencem nas próximas 24 horas: M.     |

## Ambiente

| Variável                        | Padrão                      | Regra                                          |
| ------------------------------- | --------------------------- | ---------------------------------------------- |
| `BACKOFFICE_URL`                | `http://localhost:4300`     | URL; obrigatória em produção                   |
| `SMTP_FROM`                     | `canal-denuncias@localhost` | obrigatória em produção                        |
| `SMTP_SECURE`                   | `false`                     | TLS direto (465)                               |
| `SMTP_REQUIRE_TLS`              | `false`                     | exige STARTTLS                                 |
| `MAIL_TRANSPORT`                | `smtp`                      | `memory` só com `NODE_ENV=test`                |
| `NOTIFICATIONS_SLA_DIGEST_CRON` | `0 8 * * *`                 | cron de 5 campos ou `off`; fuso São Paulo fixo |
