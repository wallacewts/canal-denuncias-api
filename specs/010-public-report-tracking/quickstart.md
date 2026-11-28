# Quickstart: validar o acompanhamento público

## Pré-requisitos

- Stack de desenvolvimento no ar (`docker-compose.dev.yml`, D72): Postgres, Vault, Redis e a API em watch na porta 3000. Não pare nem recrie containers; nunca `down -v`.
- `npm run dev:migrate` (aplica `ReporterTracking`). Nenhuma dependência nova.
- Rode uma suíte e2e por vez (host ou container, nunca os dois ao mesmo tempo).

## Cenários

1. **Abrir o acesso (US1)**: enviar uma denúncia (`POST /api/public/v1/reports`), guardar `protocol` e `accessKey`, e
   chamar `POST /api/public/v1/tracking/sessions` → 200 `{ token, expiresAt }` (token de 43 caracteres base64url,
   `expiresAt` = agora + 15 min), `no-store`, sem `Set-Cookie`. Chave em minúsculas, sem hífens e com espaços, e
   protocolo sem hífens → 200. Trilha: `REPORTER_ACCESS_GRANTED`, `ip`/`user_agent` nulos mesmo com `X-Forwarded-For`,
   `User-Agent` e `Cookie`. E2e: `test/public-tracking/access.e2e-spec.ts`.
2. **Recusa única (US1)**: protocolo inexistente, malformado, chave errada e denúncia expurgada → 401 com corpo (sem
   `requestId`) e cabeçalhos (exceto `Date` e id da requisição) idênticos; cada um com um `REPORTER_ACCESS_DENIED` sem
   recurso; corpo inválido, vazio ou só espaços → 400 sem eco e sem trilha.
3. **Tempo constante (US1)**: `npm run dev:test:timing` (sozinho) → `access-denied.timing-spec.ts` com diferença das
   medianas < 10% (SC-003).
4. **Guarda (US2)**: rota de fixture com `ReporterRoute()`: sem cabeçalho, token fora do formato, inventado, alterado em
   um caractere, expirado (TTL curto), encerrado ou de denúncia expurgada → 401 igual; credencial da denúncia A nunca
   devolve a B; cookie da equipe → 401; credencial do denunciante em `GET /api/admin/v1/reports` → 401; Redis fora → 503. E2e: `test/public-tracking/reporter-guard.e2e-spec.ts`.
5. **Andamento (US3)**: denúncias em cada status interno (histórico, `reply_due_at`, `ARCHIVED` com e sem desfecho) →
   status público, `outcome`, `replyDeadline`, `canReply`, `timeline`; nenhum status interno nem horário; chaves exatas;
   um `REPORTER_REPORT_VIEWED` por consulta. Unitários: `npm test -- public-status`. E2e:
   `test/public-tracking/report.e2e-spec.ts`.
6. **Limite (US4)**: `TRACKING_RATE_LIMITS` de teste (3 por protocolo, 8 global): 4ª tentativa do mesmo protocolo →
   429 `TOO_MANY_ATTEMPTS` com `Retry-After`; outro protocolo segue; global estoura na 9ª; protocolo inexistente
   bloqueia na mesma tentativa; `X-Forwarded-For` não muda nada; chaves do Redis sem protocolo nem IP. E2e:
   `test/public-tracking/rate-limit.e2e-spec.ts`.
7. **Encerrar (US5)**: `DELETE /api/public/v1/tracking/sessions/current` → 204; a mesma credencial → 401; outra
   credencial da mesma denúncia → 200; a chave do Redis some. E2e: `test/public-tracking/sign-out.e2e-spec.ts`.
8. **Banco**: `AWAITING_REPORTER` sem `reply_due_at`, `reply_due_at` em outro status, ou `CONCLUDED` sem desfecho →
   recusado pelo CHECK; `down()` funcional; `migration:generate` sem diferença.
9. **Não vazamento**: protocolo, chave (inclusive trechos de 3 caracteres), credencial e IPs ausentes de logs,
   `audit_logs`, corpos de erro e chaves do Redis. E2e: `test/public-tracking/no-leak.e2e-spec.ts`.
10. **Contrato**: `npm run openapi:export`; respostas reais × `openapi/public.json` e × `toAccessGrant` /
    `toTrackingReport` do portal; convenção de rotas públicas verde.
11. **Desempenho (SC-008, fora do CI)**: 10 aberturas (o limite por protocolo é 10) e 20 consultas seguidas contra a API de dev; p95 ≤ 1 s cada.
12. **Qualidade**: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e` (uma suíte por vez),
    `npm run test:timing` (isolado), `npm run build`, cobertura ≥ 80% em `src/modules/public-tracking`.

Contrato: [contracts/acompanhamento-api.md](contracts/acompanhamento-api.md). Modelo: [data-model.md](data-model.md).
Decisões: [research.md](research.md).
