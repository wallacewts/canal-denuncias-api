# Implementation Plan: Ajustes de contrato (TRV-13) e medição de memória dos anexos

**Branch**: `main` | **Date**: 2026-11-28 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/017-contract-adjustments/spec.md`

## Summary

Contrato publicado igual ao comportamento real em cinco pontos do TRV-13 (`Retry-After` no 429 de `sign-in`,
`mfa/challenge` e `POST /me/messages`; `value` inteiro e 400 `SETTING_VALUE_OUT_OF_RANGE` nos parâmetros; `minLength` 2
no código da categoria; 503 do cofre nas escritas que cifram), uma regra nova no bloqueio por conflito (só pessoa ativa
com perfil que lê denúncias; senão 409 `BLOCK_TARGET_INVALID`, decisão do usuário) e o teste obrigatório de memória dos
anexos estabilizado sem mudar o teto de 520 MB (antivírus falso sem cópias do arquivo e coleta de lixo real antes da
base; R6).

## Technical Context

**Language/Version**: TypeScript 5 sobre Node.js 26, NestJS 12 (ESM)

**Primary Dependencies**: as existentes (`@nestjs/swagger`, zod 4, TypeORM 1.x, `sharp`); nenhuma nova

**Storage**: PostgreSQL 18; sem migration

**Testing**: Vitest (unitário e e2e com Postgres, Redis, Vault e S3 reais); testes de contrato contra `openapi/*.json`

**Target Platform**: servidor Linux (imagem Alpine)

**Project Type**: web-service

**Performance Goals**: SC-006 da 013 (crescimento da memória abaixo de 520 MB com 4 envios de 24 MP)

**Constraints**: nenhuma mudança de schema; nada de eco de valor recebido em erro; coordenação com a feature 016 em
paralelo (arquivos compartilhados relidos antes de editar)

**Scale/Scope**: ~10 arquivos de código, ~8 de teste

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] **I. Anonimato**: o `Retry-After` público não depende da pessoa (limite por denúncia com HMAC e global, D90); nada
      novo é lido da requisição pública.
- [x] **II. Minimização**: o 400 dos parâmetros leva só `min` e `max` do catálogo, nunca o valor; o 409 do bloqueio tem
      mensagem fixa e um código só para todos os motivos (não revela a situação da pessoa).
- [x] **III. Criptografia**: nada muda na cifragem; o 503 só passa a constar do contrato.
- [x] **IV. Acesso mínimo**: o bloqueio passa a exigir alvo que de fato lê denúncias, pelo catálogo de habilidades (D55),
      nunca por perfil fixo no código; escopo e `resolve` intocados.
- [x] **V. Auditoria**: recusa do bloqueio não grava `REPORT_ACCESS_BLOCKED` (como hoje para pessoa inexistente); nenhuma
      ação nova.
- [x] **VI. Banco**: sem schema novo; a regra roda na transação com a denúncia travada.
- [x] **VII. Testes primeiro**: e2e dos 5 alvos recusados, do 400 com código e dos contratos escritos antes e vistos
      falhando.
- [x] **VIII. Qualidade**: nenhuma dependência nova; `openapi:export` commitado; lint, tipos, testes, e2e e build.
- [x] **IX. Simplicidade**: só o que o TRV-13 pede (503 de leituras e `Retry-After` dos anexos ficam como pendência);
      decisões D119 a D121 no ADR antes do código.

Re-check depois do design: sem violações; nada em Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/017-contract-adjustments/
├── plan.md
├── research.md
├── contracts/ajustes-contrato.md
├── checklists/requirements.md
└── tasks.md
```

Sem `data-model.md` (nenhuma entidade nova) nem `quickstart.md` (a verificação é a dos testes; ver contrato).

### Source Code (repository root)

```text
src/common/http/api-errors.decorator.ts               # ApiTooManyRequests (429 + Retry-After), ApiKeysUnavailable (503)
src/modules/auth/auth.controller.ts                   # 429 de sign-in e mfa/challenge com Retry-After
src/modules/messages/reporter-message-route.ts        # 429 de POST /me/messages com Retry-After
src/modules/messages/reporter-messages.controller.ts  # 503 (credenciais ou cofre) no envio
src/modules/messages/staff-messages.controller.ts     # 503 no envio da equipe
src/modules/case-management/case-admin.controller.ts  # 503 nos bloqueios; transição pelo helper
src/modules/case-management/case-notes.controller.ts  # 503 na criação da nota
src/modules/case-management/access-blocks.service.ts  # alvo ativo com perfil que lê denúncias
src/modules/catalog/catalog.schemas.ts                # value inteiro; code com min 2
src/modules/catalog/settings.controller.ts            # 400 SETTING_VALUE_OUT_OF_RANGE
test/support/fake-clamd.ts                            # keepPayload
test/attachments/upload-memory.e2e-spec.ts            # gc real e antivírus sem cópias
test/case-management/access-blocks.e2e-spec.ts        # alvos recusados
test/catalog/settings.e2e-spec.ts                     # 400 com código
test/openapi/*-contract.e2e-spec.ts                   # cabeçalhos, schema e 503
openapi/admin.json, openapi/public.json
```

**Structure Decision**: helpers do contrato em `src/common/http/api-errors.decorator.ts`, ao lado do `ApiErrors`; a
regra do bloqueio no próprio `AccessBlocksService` (mesma lista de perfis do `blockable`).

## Decisões (ADR)

| ID   | Tema                                 | Resumo                                                                                                                |
| ---- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| D119 | Quem pode ser bloqueado por conflito | Só pessoa `ACTIVE` com perfil de `reports.read` (catálogo); senão 409 `BLOCK_TARGET_INVALID`; decisão do usuário (R5) |
| D120 | Ajustes de contrato do TRV-13        | `Retry-After` declarado, `value` inteiro + 400 `SETTING_VALUE_OUT_OF_RANGE` `{min,max}`, `minLength` 2, 503 (R1 a R4) |
| D121 | Medição de memória do envio          | Teto 520 MB mantido; base depois de gc real; antivírus falso sem cópias; medição fria (R6)                            |

Os números D119 a D121 são conferidos de novo no ADR antes de escrever (a 016 registra decisões em paralelo).

## Complexity Tracking

Nenhuma violação.
