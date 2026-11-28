# Implementation Plan: Mensagens entre denunciante e equipe

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-28 | **Spec**:
[spec.md](spec.md)

**Input**: Feature specification from `specs/012-report-messages/spec.md`

## Summary

MSG-01 a MSG-04 sobre o que as features 007, 010 e 011 entregaram (`ReporterRoute`/`ReporterSessionGuard`,
`reporterCanReply`, `CaseTransitions.apply` com ator denunciante, `lockReport`, `CaseTextCipher`, `ReportAccessService`,
`allowedTransitions`, `RedisThrottlerStorage`, `toReporterDate`), sem migration e sem dependência nova:

- **Denunciante escreve** (`POST /me/messages`): cifragem antes da transação; transação com a denúncia travada,
  `reporterCanReply` (409 `REPORT_CLOSED`), teto (409 `MESSAGE_LIMIT_REACHED`), mensagem, volta de `AWAITING_REPORTER`
  pelo `CaseTransitions.apply` com ator denunciante e `MESSAGE_SENT`.
- **Denunciante lê** (`GET /me/messages`): `{ items }` sem paginação (teto), autor `REPORTER`/`TEAM`, só a data, id
  público opaco (HMAC), marca as mensagens da equipe como lidas, `MESSAGES_VIEWED`.
- **Equipe escreve** (`POST /reports/:id/messages`, `treatAny`) e **lê** (`GET`, `readAny`, `paginate()`), com nome do
  autor e instante exato; quem trata marca as do denunciante como lidas, o DPO não.
- **D82 entra em vigor**: pré-condição `REPORTER_MESSAGE` na tabela, fragmento SQL único no estado do caso, no detalhe e na
  gravação condicionada; 400 `REPORTER_MESSAGE_REQUIRED`; `unmet: ['REPORTER_MESSAGE']`.
- **Limite do denunciante**: guarda por denúncia (HMAC) e global no Redis, 429 `TOO_MANY_MESSAGES`, números pelo
  ambiente; teto de 500 mensagens do denunciante por denúncia.

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes — TypeORM 1.x, zod 4, `@nestjs/authorization` 0.1.4, `@nestjs/swagger`,
`ioredis` (já usado pelo acompanhamento), `nestjs-pino`, `node:crypto` pelo `CryptoModule`. **Nenhuma dependência
nova.**

**Storage**: PostgreSQL 18 — tabela `messages` existente, **sem migration**. Redis — contadores do limite (prefixo
`reporter-messages`). Vault Transit só para a DEK da denúncia (fora da transação).

**Testing**: Vitest. Unitários (tabela com `REPORTER_MESSAGE`, `allowedTransitions` com `unmet`, `messagePublicId`,
schemas, metadata da trilha, limites do ambiente); e2e com Postgres, Vault e Redis reais, `createTestApp({ vault: 'api' })`,
sessões reais por perfil, acesso real do denunciante, `REPORTS_CLOCK` substituível; corridas com 20 repetições.

**Target Platform**: container Linux (`node:26-alpine`), on-premise.

**Project Type**: web-service (API NestJS).

**Performance Goals**: cada envio e cada leitura em até 1 s (SC-005), uma chamada ao Vault por operação.

**Constraints**:

- Rotas públicas sem IP, user-agent, cookie ou cabeçalho em log, trilha ou banco; sem parâmetro de caminho; nenhum horário
  nem id interno na resposta.
- Rotas administrativas por id: `resolve` antes de tudo, `authorize` depois (D59, D62).
- Vault e cifragem antes da transação; trilha na mesma transação; leituras auditadas antes da resposta.
- Texto das mensagens nunca em log, trilha, erro ou coluna em claro.
- Nenhuma habilidade, perfil ou método de política novo.
- Stack de dev compartilhado: nada de parar/recriar containers, nunca `down -v`, uma suíte e2e por vez; limite com
  prefixo próprio no Redis.

**Scale/Scope**: 2 rotas públicas, 2 administrativas, 1 pré-condição nova na máquina de estados, 0 migration, 5 user
stories.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] **I. Anonimato**: rotas públicas só com a credencial no cabeçalho, sem parâmetro de caminho; nada de IP,
      user-agent ou cookie; equipe só como `TEAM`; só datas e id opaco (sem o instante embutido no UUID v7); limite sem
      dado da pessoa (derivação secreta do id da denúncia e global). A trilha guarda o instante exato (D25).
- [x] **II. Minimização**: a equipe vê `read` e não o instante em que o denunciante leu; a trilha só com ids e inteiros;
      o envio responde só a mensagem criada.
- [x] **III. Criptografia**: `messages.body_enc` com a DEK da denúncia (`CaseTextCipher` → `RecordCipher.sealText`, AAD
      `messages.body_enc:<id>`), Vault antes da transação; nada de `createCipheriv` fora do `CryptoModule`.
- [x] **IV. Acesso**: `@Can` em toda rota administrativa (`treatAny`, `readAny`); `resolve` com escopo e conflito; a
      exigência da D82 também no `WHERE` da gravação condicionada; marcação de lidas pela mesma função de escopo.
- [x] **V. Auditoria**: `MESSAGE_SENT` e `REPORT_STATUS_CHANGED` na transação; `MESSAGES_VIEWED` antes da resposta; nada
      altera `audit_logs`.
- [x] **VI. Banco**: CHECK `message_author_consistency` existente; sem migration; `UPDATE … WHERE` com contagem para
      marcar lidas; gravação condicionada com `affected`.
- [x] **VII. Testes**: toda regra com teste escrito antes e falhando primeiro (FR-021).
- [x] **VIII. Qualidade**: stack fixa, nenhuma dependência nova, `openapi/` regenerado.
- [x] **IX. Simplicidade**: só MSG-01 a MSG-04 (MSG-05 fora, depende de NOT-02). Acréscimos: id público opaco (exigido
      pelo "nenhum horário" do backlog), limite de frequência e teto (pedido explícito do usuário; **nova decisão sobre
      abuso**, restrita como a D76, D90 abaixo). Decisões D87 a D91 no ADR antes do código.

**Re-check após o design**: todos ✅. Uma exceção ao `paginate()` (leitura pública) no Complexity Tracking.

## Decisões do usuário (2026-11-28)

- **Q1**: limite aprovado (10/15 min por denúncia, 120/min no total, teto de 500); US5 entra.
- **Q2**: equipe não escreve em denúncia encerrada (409 `REPORT_CLOSED`). **Q3**: só quem trata marca as do denunciante
  como lidas; o DPO não. **Q4**: a equipe vê o instante exato de todas as mensagens (risco registrado na D87); o
  denunciante só a data. **Q5**: id público por HMAC.
- Correções do analyze aplicadas: M1 (FR-019 com 2.000), M2 (`no-store` testado em T012, T015, T025), L1 (`created_at`
  depois da trava), L2 (vários bytes em T012), L3 (T020/T021 reordenadas), L4 (só o corpo no teste de horário).

## Decisões novas (registrar no `docs/adr/README.md` na T001; hoje termina em D86)

| #   | Tema                                     | Decisão (resumo)                                                                                                                                                                                                                                                                                                                                           |
| --- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D87 | Mensagens para o denunciante             | Autor em código (`REPORTER`/`TEAM`), só a data das duas partes, id público opaco (HMAC finalidade `public-message-id`, 22 caracteres) em vez do UUID v7; `{ items }` sem paginação com teto de 2.000; a equipe vê o instante exato de todas as mensagens (Q4, risco aceito de cruzamento do horário do denunciante com crachá ou VPN pela equipe) (R3, R4) |
| D88 | Envio e concorrência                     | Cifragem fora; transação com `lockReport`; denunciante pela `reporterCanReply`, equipe por `isOpen`, 409 `REPORT_CLOSED` nos dois lados; volta de `AWAITING_REPORTER` pelo `CaseTransitions.apply` com ator denunciante na mesma transação (R1, R2)                                                                                                        |
| D89 | Exigência da mensagem (implementa a D82) | Pré-condição `REPORTER_MESSAGE`: mensagem `STAFF` com `created_at >` a última entrada em `UNDER_INVESTIGATION` (sem entrada: qualquer uma); fragmento SQL único no estado, no detalhe e na gravação; 400 `REPORTER_MESSAGE_REQUIRED`; `unmet` (R2)                                                                                                         |
| D90 | Limite de envio do denunciante           | Por denúncia (HMAC `throttle-report`, padrão 10/15 min) e global (120/min), janela fixa no Redis, 429 `TOO_MANY_MESSAGES` com `Retry-After`, sem trilha, `REPORTER_MESSAGE_RATE_LIMIT_*`; teto de 500 mensagens do denunciante (409 `MESSAGE_LIMIT_REACHED`). Segunda exceção restrita à D15 (R5)                                                          |
| D91 | Leitura e marcação de lidas              | Público marca as da equipe; administrativo (`paginate()`) marca as do denunciante da página só para quem tem `reports.treat` (o DPO não); respostas com `read`, nunca o instante; `MESSAGES_VIEWED` `{ count, marked }`; MSG-05 fora (R4, R7)                                                                                                              |

## Project Structure

### Documentation (this feature)

```text
specs/012-report-messages/
├── plan.md, research.md (R1–R9), data-model.md, quickstart.md
├── contracts/mensagens-api.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/
├── config/env.schema.ts                                  # REPORTER_MESSAGE_RATE_LIMIT_*
├── infra/auth/hmac-keys.ts                               # + 'public-message-id', 'throttle-report'
├── modules/audit/audit-metadata.schemas.ts               # MESSAGE_SENT, MESSAGES_VIEWED
├── modules/case-management/
│   ├── report-state-machine.ts                           # + precondição REPORTER_MESSAGE
│   ├── case-state.ts                                     # + staffMessageSinceInvestigationSql, reporter_message, unmet
│   ├── case-transitions.ts                               # + andWhere da precondição
│   ├── transition.service.ts                             # + 400 REPORTER_MESSAGE_REQUIRED
│   ├── case-locks.ts                                     # LockedReport com outcome
│   ├── case.responses.ts                                 # unmet com REPORTER_MESSAGE
│   └── case-management.module.ts                         # exporta CaseTextCipher
├── modules/reports/reports-query.service.ts              # detalhe com reporter_message
├── modules/public-tracking/public-tracking.module.ts     # exporta TRACKING_REDIS
└── modules/messages/
    ├── messages.module.ts
    ├── messages-policy.ts                                # MESSAGE_MAX, REPORTER_MESSAGE_CAP, PUBLIC_READ_CAP
    ├── message-public-id.ts                              # HMAC public-message-id
    ├── reporter-message-rate-limits.ts, reporter-message-throttle.guard.ts, reporter-message-route.ts
    ├── messages.schemas.ts, messages.responses.ts        # zod → OpenAPI
    ├── reporter-messages.service.ts, reporter-messages.controller.ts   # @PublicApi('me')
    └── staff-messages.service.ts, staff-messages.controller.ts         # @AdminApi('reports')

test/messages/{reporter-messages,staff-messages,concurrency,rate-limit,no-leak}.e2e-spec.ts, support.ts
test/case-management/{transitions,concurrency,access-blocks,history}.e2e-spec.ts (mensagem antes de AWAITING_REPORTER)
test/support/factories.ts (createMessage), test/openapi/messages-contract.e2e-spec.ts, test/conventions/*
openapi/public.json, openapi/admin.json, .env.example
docs/adr/README.md, docs/tarefas/{README,09-case-management,10-messages}.md, AGENTS.md, README.md
```

**Structure Decision**: projeto único; domínio em `src/modules/messages/` (módulo existe com a entidade); a exigência
da D82 fica em `src/modules/case-management/` como fragmento SQL puro, sem import do módulo de mensagens.

## Complexity Tracking

| Violation                                          | Why Needed                                                                                                         | Simpler Alternative Rejected Because                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `GET /api/public/v1/me/messages` sem `paginate()`  | O portal valida `{ items }` com chaves exatas e mostra a conversa inteira; teto de 500 do denunciante, 2.000 total | Paginação mudaria o contrato já implementado no portal sem ganho para dezenas de mensagens        |
| Limite de frequência no envio do denunciante (D15) | Pedido do usuário; credencial reabrível permite inundar a conversa e o cofre de chaves                             | Só o tamanho não impede volume; contagem no banco não protege o cofre, chamado antes da transação |
