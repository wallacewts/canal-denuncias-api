# Implementation Plan: Gestão do caso pela equipe

**Branch**: `main` (sem branch: não há hook de git, como nas features anteriores) | **Date**: 2026-11-28 | **Spec**:
[spec.md](spec.md)

**Input**: Feature specification from `specs/011-case-management/spec.md`

## Summary

CASE-01 a CASE-07 e RET-01 sobre o que as features 007 a 010 entregaram (`ReportAccessService.resolve`,
`report-scope.ts`, `ReportsPolicy`, `computeDeadlines`, `SettingsService`, `ReportsQueryService`, `DataKeyService`,
`RecordCipher`, `reply_due_at` e os CHECKs da D78):

- **Máquina de estados** (`report-state-machine.ts`, função pura) com habilidade por transição; `POST
/reports/:id/transitions` com gravação condicionada única (status lido + escopo + pré-condições no `WHERE`), 409
  `REPORT_CHANGED` na corrida, `from` opcional; prazos, encerramento e expurgo gravados na mesma transação; histórico
  com justificativa cifrada; `REPORT_STATUS_CHANGED`.
- **RET-01** antecipada: `retention-policy.ts`.
- **Atribuição** com trava da denúncia (`FOR UPDATE`) e da analista (`FOR SHARE`), histórico com quem retirou, uma
  atribuição aberta por denúncia (índice parcial) e lista de analistas elegíveis.
- **Prioridade** com `RETURNING old` (PostgreSQL 18).
- **Conflito de interesse** com encerramento lógico (id próprio, `released_at`), AAD por id do bloqueio, escopo só com
  bloqueios ativos, bloqueio da responsável desfaz a atribuição, autodeclaração e lista dos ativos para a Gestora.
- **Notas internas** cifradas (escrita `treat`, leitura `read`) e **linha do tempo** única com justificativas.
- **Estado do caso** nas respostas de escrita e no detalhe (`allowedTransitions`, `replyDueAt`, `retentionUntil`).

## Technical Context

**Language/Version**: TypeScript em Node.js 26.13.1 (ESM), NestJS 12

**Primary Dependencies**: as existentes — TypeORM 1.x, zod 4, `@nestjs/authorization` 0.1.4, `@nestjs/swagger`,
`nestjs-pino`, `node:crypto` (pelo `CryptoModule`). **Nenhuma dependência nova.**

**Storage**: PostgreSQL 18 — migration `CaseManagement` (2 colunas e 1 índice em `report_assignments`; id, PK, 2
colunas e 1 índice em `report_access_blocks`; 3 CHECKs em `reports`). Vault Transit só para obter a DEK da denúncia
(antes da transação).

**Testing**: Vitest. Unitários (máquina de estados nos 49 pares, `retention-policy`, `allowedTransitions`, schemas,
metadata da trilha); e2e com Postgres e Vault reais e `createTestApp({ vault: 'api' })`, sessões reais por perfil
(`test/users/support.ts`), relógio `REPORTS_CLOCK`; concorrência com duas requisições disparadas juntas.

**Target Platform**: container Linux (`node:26-alpine`), on-premise.

**Project Type**: web-service (API NestJS).

**Performance Goals**: cada ação do caso em até 1 s (SC-007), uma chamada ao Vault por ação que cifra ou decifra.

**Constraints**:

- Rotas por id: `resolve` antes de tudo, `authorize` depois; nada de 404/410 próprio (D59, D62).
- Vault e cifragem antes da transação; trilha na mesma transação; leituras sensíveis auditadas antes da resposta.
- Justificativa, nota e motivo nunca em log, trilha, erro ou coluna em claro.
- Nenhuma habilidade, perfil ou método de política novo; nenhuma rota pública nova ou alterada.
- Stack de dev compartilhado: nada de parar/recriar containers, nunca `down -v`, uma suíte e2e por vez.

**Scale/Scope**: 11 rotas administrativas, 1 extensão do detalhe, 1 migration, 6 user stories.

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] **I. Anonimato**: nenhuma rota pública nova; a linha do tempo mostra o denunciante só como tipo de ator; o status
      público continua sem justificativa (feature 010).
- [x] **II. Minimização**: escritas respondem só o estado do caso (sem relato); a trilha só com ids, enums e booleanos;
      motivo do bloqueio fora da linha do tempo.
- [x] **III. Criptografia**: justificativa, nota e motivo com a DEK da denúncia (`RecordCipher.sealText`, AAD por
      registro via `encryptionContext`), Vault antes da transação; a API não usa a `identity-kek`.
- [x] **IV. Acesso**: toda rota declara `@Can` (`triageAny`, `treatAny`, `readAny`); escopo no `WHERE` da listagem e,
      agora, também no `WHERE` da gravação condicionada (mesma função única); conflito de interesse nega sempre e passa a
      ter escrita.
- [x] **V. Auditoria**: toda escrita com trilha na mesma transação; leituras de notas, bloqueios e linha do tempo
      auditadas antes da resposta; nada altera `audit_logs`.
- [x] **VI. Banco**: índices únicos parciais (atribuição aberta, bloqueio ativo), CHECKs de encerramento, expurgo e
      prazo; migration à mão com `down()`; `update()` com `WHERE` e `affected`; violação de unicidade → 409.
- [x] **VII. Testes**: toda regra com teste escrito antes e falhando primeiro (FR-026).
- [x] **VIII. Qualidade**: stack fixa, nenhuma dependência nova, `openapi/` regenerado.
- [x] **IX. Simplicidade**: só CASE-01 a 07 e RET-01 (exigida pela CASE-01). Três acréscimos ao backlog, todos pedidos
      pelo front ou exigidos por outra regra: elegíveis (pedido 4), `allowedTransitions` (pedido 5) e lista de
      bloqueios (tela de remoção). Decisões D80 a D86 no ADR antes do código.

## Decisões do usuário (2026-11-28)

- **Q1 = C**: `AWAITING_REPORTER` sem mensagem nesta feature; a MSG-03 passa a exigir.
- **Q2**: `from` opcional e `REPORT_CHANGED` único. **Q3**: lista de bloqueios ativos com motivo, só Gestora,
  `REPORT_ACCESS_BLOCKS_VIEWED`. **Q4**: DPO lê notas (D20). **Q5**: Gestora também retoma. **Q6**: RET-01 antecipada com os
  3 CHECKs. **Q7**: bloqueio com encerramento lógico, troca de PK e AAD por id. **Q8**: CASE-08 fora (proposta: vencimento
  calculado na leitura por `reply_due_at`, sem job).
- Correções do analyze aplicadas: M1 (`case-state.ts` puro), M2 (teste com ator denunciante, T015b), M3 (D81 altera a
  D60; contrato da 007), M4 (201/204 na spec), M5 (gancho R11), L1, L2.

**Re-check após o design**: todos ✅. Duas exceções ao `paginate()` (elegíveis e linha do tempo) no Complexity Tracking.

## Decisões novas (registrar no `docs/adr/README.md` na T001; hoje termina em D79)

| #   | Tema                                   | Decisão (resumo)                                                                                                                                                                                                                                  |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D80 | Máquina de estados                     | Tabela pura com habilidade por transição (`triage`/`treat`); rota `treatAny`; ordem das recusas e códigos (R1)                                                                                                                                    |
| D81 | Concorrência da transição              | Gravação única condicionada a status lido, escopo (mesma função única, novo intérprete SQL, **altera a D60**: três intérpretes) e pré-condições; 409 `REPORT_CHANGED`; `from` opcional; escritas múltiplas travam a denúncia antes da pessoa (R2) |
| D82 | Mensagem antes de `AWAITING_REPORTER`  | Liberada sem mensagem nesta feature (Q1 = C); a MSG-03 passa a exigir a mensagem da equipe (400 `REPORTER_MESSAGE_REQUIRED`, `unmet: 'REPORTER_MESSAGE'`, acréscimos) (R3)                                                                        |
| D83 | Encerramento e expurgo                 | `closed_at` e `retention_until` (RET-01) gravados ao encerrar, mantidos ao arquivar, nunca recalculados; CHECKs de coerência de encerramento, expurgo e prazo (R4)                                                                                |
| D84 | Atribuição                             | Trava denúncia → analista (`FOR SHARE`), uma atribuição aberta (índice parcial), `released_by_id`, elegíveis por denúncia sem paginação (R5)                                                                                                      |
| D85 | Conflito de interesse                  | Bloqueio com id próprio e encerramento lógico, um ativo por pessoa (índice parcial), AAD `reason_enc:<blockId>`, escopo só com ativos, lista dos ativos com motivo só para a Gestora (R6)                                                         |
| D86 | Estado do caso, notas e linha do tempo | `ReportCaseState` nas escritas e `allowedTransitions`/`replyDueAt`/`retentionUntil` no detalhe; notas lidas com `reports.read` (DPO lê, D20); linha do tempo única sem paginação com `REPORT_VIEWED` (R7, R8)                                     |

## Project Structure

### Documentation (this feature)

```text
specs/011-case-management/
├── plan.md, research.md (R1–R10), data-model.md, quickstart.md
├── contracts/gestao-caso-api.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
src/
├── database/migrations/1796400000000-CaseManagement.ts   # R9
├── modules/access-control/
│   ├── report-scope.ts                                   # + scopePredicateSql; bloqueio ativo (released_at IS NULL)
│   └── report-access.service.ts                          # FACTS_SQL só com bloqueio ativo
├── modules/audit/
│   ├── audit-action.enum.ts                              # + REPORT_ACCESS_BLOCKS_VIEWED
│   └── audit-metadata.schemas.ts                         # metadata de bloqueio, notas
├── modules/crypto/encryption-context.ts                  # reason_enc com 1 id
├── modules/retention/
│   ├── retention-policy.ts                               # RET-01
│   └── retention.module.ts
├── modules/reports/
│   ├── reports-query.service.ts                          # detalhe com replyDueAt, retentionUntil, allowedTransitions
│   └── reports.responses.ts
└── modules/case-management/
    ├── case-management.module.ts                         # exporta CaseTransitions
    ├── entities/{report-assignment,report-access-block}.entity.ts
    ├── report-state-machine.ts                           # R1
    ├── case-state.ts                                     # funções puras + SQL das colunas (R7)
    ├── case-state.reader.ts                              # CASE_STATE_READER (gancho de teste, R11)
    ├── case-transitions.ts                               # gravação condicionada interna (MSG-01)
    ├── transition.service.ts                             # validação, prazos, expurgo, cifragem
    ├── assignment.service.ts, priority.service.ts
    ├── access-blocks.service.ts
    ├── internal-notes.service.ts, case-history.service.ts
    ├── case.schemas.ts, case.responses.ts                # zod → OpenAPI
    └── case-admin.controller.ts, case-notes.controller.ts # @AdminApi('reports')

test/case-management/{transitions,concurrency,assignment,priority,access-blocks,notes,history,constraints,no-leak}.e2e-spec.ts, support.ts
test/access-control/report-scope.e2e-spec.ts (bloqueios encerrados), test/support/factories.ts
test/openapi/case-contract.e2e-spec.ts, test/conventions/* (rotas novas)
openapi/admin.json
docs/adr/README.md, docs/tarefas/{README,09-case-management,14-retention}.md, AGENTS.md, README.md
```

**Structure Decision**: projeto único; domínio em `src/modules/case-management/` (módulo existe com as entidades) e
`src/modules/retention/retention-policy.ts`.

## Complexity Tracking

| Violation                                                        | Why Needed                                                                                   | Simpler Alternative Rejected Because                                                          |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /reports/:id/assignable-users` sem `paginate()` (AGENTS.md) | Seletor de pessoa ordenado por nome; equipe de compliance pequena (`LIMIT 500`)              | `paginate()` ordena por id, inútil num seletor; paginação por nome seria um cursor novo       |
| `GET /reports/:id/history` sem `paginate()` (AGENTS.md)          | Linha do tempo única de três tabelas, ordenada por instante; dezenas de eventos por denúncia | Cursor composto sobre três fontes sem volume que o justifique; teto de 1.000 eventos com erro |
