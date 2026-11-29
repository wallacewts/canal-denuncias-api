# Implementation Plan: Identity-worker estável no dev e teste de horário sem falso positivo

**Branch**: `main` | **Date**: 2026-11-29 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/019-dev-worker-and-flaky-test/spec.md`

## Summary

(1) O identity-worker de dev passa a compilar o próprio código com `nest start --watch` e um
`tsconfig.identity-worker.json` (só o grafo de `src/identity-worker/main.ts`), com a saída na camada do container dele:
nenhum outro processo apaga a pasta que ele executa, e o reinício só acontece depois de uma compilação completa. Monta
só o necessário, tudo só para leitura, e deixa de depender da API saudável. A API em watch recebe o mesmo arranjo
(achado na validação, R8): o `dist/` do host fica só para o `tools` e o `migrate`. Produção intocada. (2) A checagem de "sem
horário" das rotas públicas vira um helper de teste único (`test/support/reporter-dates.ts`), com teste próprio, que
confere as datas pelo formato exato, os ids só pelo formato opaco e procura horário em todo o resto; aplicado às suítes
de anexos, mensagens e acompanhamento. Decisão D124. Detalhes em [research.md](research.md); validação em
[quickstart.md](quickstart.md).

## Technical Context

**Language/Version**: TypeScript 6 (testes), YAML do Compose, JSON do tsconfig; Node 26.13.1 só nos containers

**Primary Dependencies**: `@nestjs/cli` 12 (já no projeto), Vitest 4, Supertest; nenhuma dependência nova

**Storage**: N/A (volumes do stack de dev intocados; nada de `down -v`)

**Testing**: unitário novo do helper (`test/support/reporter-dates.spec.ts`); suítes e2e de anexos, mensagens e
acompanhamento usando o helper; roteiro de 3 × 3 cenários no stack de dev (quickstart)

**Target Platform**: Linux e WSL com Docker Compose v2 (dev)

**Project Type**: web-service (API NestJS); infraestrutura de desenvolvimento e testes

**Performance Goals**: worker de pé em segundos depois de cada cenário (compila cerca de 38 arquivos)

**Constraints**: imagem de produção e `docker-compose.yml` sem mudança; comandos só no container; stack de dev do
usuário no ar e saudável no fim

**Scale/Scope**: `docker-compose.dev.yml` (serviço `identity-worker`), `tsconfig.identity-worker.json` (novo),
`test/support/reporter-dates.ts` e `.spec.ts` (novos), 3 suítes e2e, README, `AGENTS.md`, `test/support/README.md`,
`docs/adr/README.md`, `docs/adr/0072-ambiente-de-desenvolvimento.md`

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] I. Anonimato: nenhuma rota muda; a prova de "sem horário" nas respostas públicas fica mais forte (datas no formato
      exato, números e nomes de chave também conferidos)
- [x] II. Minimização: N/A; nenhum log ou telemetria
- [x] III. Criptografia: o worker continua o único com a `identity-kek`; mesmo AppRole, mesmo perfil de banco, mesmo
      canal TLS; repositório e dependências continuam só para leitura no container dele
- [x] IV. Acesso: N/A
- [x] V. Auditoria: N/A
- [x] VI. Banco: N/A
- [x] VII. Testes: o helper tem teste que falha nos casos negativos antes de ser usado nas suítes; regras de privacidade
      existentes continuam cobertas
- [x] VIII. Qualidade: stack fixa, sem dependência nova; imagem de produção sem mudança; checagens no container
- [x] IX. Simplicidade: reaproveita a CLI do Nest e o `tsconfig.build.json`; nenhum script novo; D124 registrada antes do
      código

Re-check depois do design: sem mudança.

## Project Structure

### Documentation (this feature)

```text
specs/019-dev-worker-and-flaky-test/
├── spec.md
├── plan.md
├── research.md
├── quickstart.md
├── checklists/requirements.md
└── tasks.md
```

Sem `data-model.md` (nenhum dado) e sem `contracts/` (nenhuma interface externa muda).

### Source Code (repository root)

```text
docker-compose.dev.yml                    # identity-worker e api: build na camada do container, montagens só leitura
tsconfig.identity-worker.json             # novo: estende tsconfig.build.json, só o grafo do worker (só dev)
test/support/reporter-dates.ts            # novo: expectNoTimeOfDay / reporterTimeLeaks
test/support/reporter-dates.spec.ts       # novo: casos positivos e negativos do helper
test/attachments/reporter-download.e2e-spec.ts
test/messages/reporter-read.e2e-spec.ts
test/public-tracking/report.e2e-spec.ts
README.md, AGENTS.md, test/support/README.md
docs/adr/README.md (D124), docs/adr/0072-ambiente-de-desenvolvimento.md
```

Sem mudança: `Dockerfile`, `docker-compose.yml`, `nest-cli.json`, `tsconfig.build.json`, `src/`.

**Structure Decision**: projeto único; mudanças em infraestrutura de dev e no harness de testes.

## Complexity Tracking

Nenhuma violação.
