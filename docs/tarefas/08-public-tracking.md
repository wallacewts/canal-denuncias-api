# 08 · public-tracking

**Objetivo:** acesso anônimo do denunciante à própria denúncia com protocolo e chave: andamento, linha do tempo e
porta de entrada para mensagens e anexos.

**Depende de:** REP-01, REP-02, AUDIT-03.

> **Feito na feature 010 (D74 a D79, `specs/010-public-report-tracking/`).** Contrato em
> `specs/010-public-report-tracking/contracts/acompanhamento-api.md`. Como as próximas tarefas reaproveitam:
>
> - **Rotas do denunciante** (MSG-01, MSG-02, ATT): `ReporterRoute()` e `@Reporter()` de
>   `src/modules/public-tracking/reporter-session.guard.ts` (importe o `PublicTrackingModule`); a denúncia vem de
>   `reporter.reportId`, nunca da requisição.
> - **Pode responder?** (MSG-01, 409 em denúncia encerrada): `reporterCanReply(toPublicStatus(status, outcome))`.
> - **Prazo de resposta** (CASE-01, CASE-08): `reports.reply_due_at`, gravado na transição para `AWAITING_REPORTER`.

---

### PUB-01 · Abrir acesso com protocolo e chave

**Estimativa:** M · **Marco:** MVP

- **Endpoints:** `POST /api/public/v1/tracking/sessions` (público), corpo `{ protocol, accessKey }`.
- **Auditoria:** `REPORTER_ACCESS_GRANTED` (recurso: id da denúncia) e `REPORTER_ACCESS_DENIED` (sem `resourceId`; o
  protocolo tentado não é gravado).

**Critérios de aceite**

- [x] Protocolo e chave vão no corpo, nunca na URL.
- [x] A chave recebida é normalizada para a forma canônica (maiúsculas, sem hífens nem espaços) antes de verificar o
      hash argon2id, porque o portal envia a chave como digitada (feature 009, Q2).
- [x] Protocolo inexistente também verifica um hash fictício, para o tempo de resposta ser igual ao de chave errada.
- [x] Erro sempre 401 genérico, inclusive para denúncia expurgada.
- [x] Sucesso devolve uma credencial opaca de 15 minutos, sem renovação, válida só para aquela denúncia: valor
      aleatório de 256 bits em base64url, sem nenhuma informação dentro; no servidor (Redis) fica só o HMAC dela
      apontando para o id da denúncia. Substitui o token assinado com `sub` = id da denúncia (o UUID v7 embute o
      horário do envio; decisão do usuário em 2026-11-28, D74). A credencial vai no corpo e o portal guarda só em
      memória.
- [x] Limite de tentativas sem IP nem dado da pessoa: 10 por protocolo a cada 15 minutos e 60 no total por minuto,
      429 `TOO_MANY_ATTEMPTS` com `Retry-After` (D76).
- [x] A resposta de sucesso traz, junto do token, `expiresAt`: data e hora ISO 8601 (UTC) da expiração da credencial
      (15 minutos depois da emissão), para o front avisar antes de expirar. Proposta vinda
      do plano da feature 003 do web, aprovada em 2026-11-28.
- [x] Teste: o token de uma denúncia não acessa outra.

### PUB-02 · Guard do denunciante

**Estimativa:** P · **Marco:** MVP · **Depende de:** PUB-01

**Critérios de aceite**

- [x] Rotas `/api/public/v1/me/*` exigem o token do denunciante no cabeçalho `Authorization: Bearer`.
- [x] Recusa credencial desconhecida, expirada, encerrada ou de denúncia expurgada (401).
- [x] Token de usuário da equipe não serve aqui, e token de denunciante não serve nas rotas administrativas.

### PUB-03 · Consultar andamento

**Estimativa:** M · **Marco:** MVP · **Depende de:** PUB-02

- **Endpoints:** `GET /api/public/v1/me/report`.
- **Auditoria:** `REPORTER_REPORT_VIEWED`.

**Critérios de aceite**

- [x] A resposta devolve o status público em **código**, mapeado a partir do status interno: `RECEIVED` → `RECEIVED`;
      `IN_TRIAGE` e `UNDER_INVESTIGATION` → `IN_REVIEW`; `AWAITING_REPORTER` → `AWAITING_REPORTER` (com o prazo de
      resposta, só a data); `INVALID` → `CLOSED`; `CONCLUDED` → `CONCLUDED`; `ARCHIVED` → `CONCLUDED` com desfecho e `CLOSED` sem (arquivada a
      partir de `INVALID`; decisão do usuário em 2026-11-28, D77). Os rótulos em português
      ("Recebida", "Em análise", "Aguardando sua resposta", "Encerrada", "Concluída") ficam no front, que não recebe
      nem copia o status interno (proposta do plano da feature 003 do front, aprovada em 2026-11-28).
- [x] O desfecho vem em código, com os valores do enum de outcome (`SUBSTANTIATED`, `PARTIALLY_SUBSTANTIATED`,
      `UNSUBSTANTIATED`), só quando o status público for `CONCLUDED`; nos demais, `null`.
- [x] Campo booleano `canReply`: `true` quando o denunciante ainda pode enviar mensagem pela regra do MSG-01 (denúncia
      não encerrada); `false` para `CLOSED` e `CONCLUDED`. O front usa só esse campo para mostrar ou esconder a
      resposta, sem repetir a regra.
- [x] Teste: cada status interno gera o código público esperado e o `canReply` coerente com o MSG-01; o status
      interno nunca aparece na resposta pública.
- [x] Linha do tempo só com datas (sem hora), sem justificativas internas e sem nome de quem tratou.
- [x] O denunciante vê o desfecho (decidido em 27/11/2026); os rótulos Procedente, Parcialmente procedente e
      Improcedente ficam no front. As justificativas internas continuam sem aparecer.
- [x] Mostra a categoria e a data de recebimento. O relato original não é devolvido (minimização).

### PUB-04 · Encerrar o acesso

**Estimativa:** P · **Marco:** Produção (entregue na feature 010) · **Depende de:** PUB-01, TRV-05

- **Endpoints:** `DELETE /api/public/v1/tracking/sessions/current`.

**Critérios de aceite**

- [x] A credencial é apagada do Redis (D79).
- [x] Depois de encerrar, o mesmo token recebe 401.
