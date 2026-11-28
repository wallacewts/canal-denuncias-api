# Quickstart: notificações da equipe

## Ver um aviso no Mailpit (stack de dev)

1. `npm run dev:up` (a API em watch envia pelo Mailpit: `SMTP_HOST=mailpit`, porta 1025).
2. Crie uma Gestora (`npm run dev:create-admin` e dê o perfil pelo backoffice ou pela API de usuários).
3. Envie uma denúncia pelo portal (ou `POST /api/public/v1/reports`).
4. Abra http://localhost:8025: chega "Canal de Denúncias: nova denúncia recebida", só com o link do backoffice.

## Resumo diário

- Padrão às 08:00 de São Paulo (`NOTIFICATIONS_SLA_DIGEST_CRON=0 8 * * *`). Para ver na hora em dev, use um cron do
  minuto seguinte e reinicie a API; `off` desliga e remove o agendamento.

## Testes

- `npm test` (modelos, transportes, ouvinte, ambiente) e, pela trava,
  `flock .../api-e2e.lock npm run dev:test:e2e -- test/notifications`.
- Os testes usam `MAIL_TRANSPORT=memory` (forçado em `test/support/test-env.ts`): nenhum e-mail vai para o Mailpit.
