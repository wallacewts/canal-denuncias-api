# Quickstart: validar o acompanhamento público

## Pré-requisitos

- Stack de desenvolvimento no ar (`docker-compose.dev.yml`, D72): Postgres, Vault, Redis e a API em watch na porta 3000. Não pare nem recrie containers; nunca `down -v`.
- `npm run dev:migrate` (aplica `ReporterTracking`). Nenhuma dependência nova.
- `REPORTER_TOKEN_SECRET` no `.env` (já existe no `.env.example`).
- Rode uma suíte e2e por vez (host ou container, nunca os dois ao mesmo tempo).

## Cenários

1. **Abrir o acesso (US1)**: enviar uma denúncia (`POST /api/public/v1/reports`), guardar `protocol` e `accessKey`, e
   chamar `POST /api/public/v1/tracking/sessions` com eles → 200 `{ token, expiresAt }`, `no-store`, sem `Set-Cookie`,
   `expiresAt` = agora + 15 min. Repetir com a chave em minúsculas, sem hífens e com espaços, e com o protocolo sem
   hífens → 200. Trilha: `REPORTER_ACCESS_GRANTED` com o id, `ip`/`user_agent` nulos mesmo com `X-Forwarded-For`,
   `User-Agent` e `Cookie`. E2e: `test/public-tracking/access.e2e-spec.ts`.
2. **Recusa única (US1)**: protocolo inexistente, protocolo malformado, chave errada e denúncia expurgada → 401 com
   corpo (sem `requestId`) e cabeçalhos idênticos; cada um com um `REPORTER_ACCESS_DENIED` sem recurso; corpo inválido →
   400 sem eco e sem trilha.
3. **Tempo constante (US1)**: `npm run dev:test:timing` (sozinho na máquina) → `access-denied.timing-spec.ts` com
   diferença das medianas < 10% entre inexistente, chave errada e expurgada (SC-003); o 404 da feature 007 e o login
   continuam verdes.
4. **Guarda (US2)**: `GET /api/public/v1/me/report` sem cabeçalho, com credencial expirada (relógio de teste),
   adulterada, de outro segredo, `alg: none`, `aud` diferente, revogada ou de denúncia expurgada → 401 igual;
   credencial da denúncia A nunca devolve a B; sessão da equipe (cookie) → 401; credencial do denunciante em
   `GET /api/admin/v1/reports` → 401. E2e: `test/public-tracking/reporter-guard.e2e-spec.ts`.
5. **Andamento (US3)**: denúncias preparadas em cada status interno (com histórico e `reply_due_at` em
   `AWAITING_REPORTER`, `ARCHIVED` com e sem desfecho) → status público, `outcome`, `replyDeadline`, `canReply`,
   `timeline` sem repetição, nenhuma string de status interno, nenhum `T`/fuso, chaves exatas; duas consultas = dois
   `REPORTER_REPORT_VIEWED`; falha forçada da trilha → 500 sem andamento. Unitários:
   `npm test -- public-status`. E2e: `test/public-tracking/report.e2e-spec.ts`.
6. **Limite (US4)**: com `TRACKING_RATE_LIMITS` de teste (por exemplo 3 por protocolo, 8 global, prefixo exclusivo):
   4ª tentativa para o mesmo protocolo → 429 `TOO_MANY_ATTEMPTS` com `Retry-After`, mesmo com chave certa; outro
   protocolo segue; global estoura na 9ª; protocolo inexistente bloqueia na mesma tentativa; `X-Forwarded-For` variado
   não muda nada; chaves no Redis sem protocolo em claro. E2e: `test/public-tracking/rate-limit.e2e-spec.ts`.
7. **Encerrar (US5)**: `DELETE /api/public/v1/tracking/sessions/current` com a credencial → 204; a mesma credencial em
   `GET /me/report` → 401; outra credencial da mesma denúncia → 200; TTL da chave `tracking:revoked:*` ≤ restante da
   validade. E2e: `test/public-tracking/sign-out.e2e-spec.ts`.
8. **Banco**: `INSERT`/`UPDATE` direto com `AWAITING_REPORTER` sem `reply_due_at`, ou com `reply_due_at` em outro
   status → recusado pelo CHECK; `down()` volta ao schema anterior; `migration:generate` sem diferença.
9. **Não vazamento**: protocolo, chave (inclusive trechos de 3 caracteres), credencial e IPs de `X-Forwarded-For`
   ausentes de logs, `audit_logs` e corpos de erro. E2e: `test/public-tracking/no-leak.e2e-spec.ts`.
10. **Contrato**: `npm run openapi:export`; e2e das respostas reais × `openapi/public.json` e × `toAccessGrant` /
    `toTrackingReport` do portal; convenção de rotas públicas verde (nenhum parâmetro de caminho novo).
11. **Qualidade**: `npm run dev:check`, `npm run dev:test`, `npm run dev:test:e2e`, `npm run dev:test:timing`,
    `npm run build`, cobertura ≥ 80% em `src/modules/public-tracking`.

Contrato: [contracts/acompanhamento-api.md](contracts/acompanhamento-api.md). Modelo: [data-model.md](data-model.md).
Decisões: [research.md](research.md).
