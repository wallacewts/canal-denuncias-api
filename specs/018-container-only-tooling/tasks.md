# Tasks: Comandos de desenvolvimento só pelo container

**Input**: Design documents from `/specs/018-container-only-tooling/`

**Prerequisites**: plan.md, spec.md, research.md, quickstart.md

**Tests**: nenhuma regra de privacidade, segurança, permissão, cifragem ou auditoria nova (princípio VII não se aplica).
A validação é o roteiro do [quickstart.md](quickstart.md), num shell sem Node no `PATH`, mais as suítes existentes.

## Phase 1: Setup

- [x] T001 Registrar a D122 em `docs/adr/README.md` (comandos npm só no container, hooks pelo container, D72 alterada
      só nos atalhos) e apontar a D72 para ela em `docs/adr/README.md` e `docs/adr/0072-ambiente-de-desenvolvimento.md`

## Phase 2: Foundational (imagem e compose)

- [x] T002 `docker/dev/Dockerfile`: `git`, `safe.directory=/app` no nível do sistema,
      uid/gid do `node` por `DEV_UID`/`DEV_GID` (padrão 1000), sem `HUSKY=0`
- [x] T003 `docker/dev/entrypoint.sh`: `npm ci|install|i|uninstall|update` explícito roda na trava e grava o carimbo
- [x] T004 `docker-compose.dev.yml`: build args `DEV_UID`/`DEV_GID` na âncora `x-node-dev`; comentários sem
      `npm run dev:*`, com os comandos `docker compose` completos
- [x] T005 [P] `docker-compose.yml`: comentário do topo (imagem de produção; dev no `docker-compose.dev.yml`)

**Checkpoint**: imagem nova construída; `run --rm --no-deps tools npm ci` instala e configura o `core.hooksPath`.

## Phase 3: User Story 1 + 2 - Só Docker no host (P1)

- [x] T006 [US1] `package.json`: remover os 12 scripts `dev:*`
- [x] T007 [US1] Confirmar que não sobrou script sh de atalho para Docker no repositório (os de `docker/` rodam dentro
      dos containers)
- [x] T008 [US1] `README.md`: pré-requisitos só Docker e Compose; primeira subida; hot reload; testes e qualidade;
      migrations; Administradora; logs; reset seguro sem `down -v`; imagem de produção; seções de Criptografia, Scripts,
      Banco, Contrato e Testes de integração com os comandos no container
- [x] T009 [P] [US2] `AGENTS.md`: agentes rodam comandos npm sempre pelo container (prefixo e exemplos)
- [x] T010 [P] [US2] `test/support/README.md`: pré-requisitos pelo container

## Phase 4: User Story 3 - Hooks no container (P2)

- [x] T011 [US3] `.husky/pre-commit` e `.husky/commit-msg` chamando o `tools` com `run --rm --no-deps -T`

## Phase 5: Validação (quickstart, sem Node no PATH)

- [x] T012 Construir a imagem, `npm ci` no container, recriar só os serviços da API e subir com `--wait`
- [x] T013 `format:check`, `lint`, `typecheck`, `build`, `openapi:export` (sem diferença em `openapi/`)
- [x] T014 `npm test`, `npm run test:e2e` (com a trava) e `npm run test:timing`
- [x] T015 `migration:run` e o prompt do `create-admin` com pseudo-terminal, sem criar usuária
- [x] T016 Hooks num clone temporário: mensagem inválida recusada; `.ts` mal formatado entra formatado
- [x] T017 Stack de dev no ar com API e identity-worker saudáveis; CI conferido (nenhum script removido usado)

## Dependencies

T001 → T002..T005 → T006..T011 → T012..T017. T005, T009 e T010 em paralelo com as vizinhas.

## Phase 6: Ajustes (subida com um comando)

- [x] T018 `src/database/migration-runner.ts` (trava consultiva `MIGRATION_LOCK`) com teste unitário,
      `src/database/migrate.ts` e `migration:run` apontando para ele
- [x] T019 Entrypoints com os modos `migrate` e `start`: `docker/dev/entrypoint.sh` e `docker/prod/entrypoint.sh`
      (`Dockerfile` e `.dockerignore`)
- [x] T020 `docker/postgres/01-roles.sh` idempotente e serviço one-shot `postgres-roles` no dev
- [x] T021 `docker-compose.dev.yml`: `migrate` com o modo `migrate` e só a URL do migrator; API sem as URLs de
      migrator e manutenção; `docker-compose.yml` sem profile para a aplicação (`audit-maintenance` em `maintenance`)
- [x] T022 README sem stack antigo, códigos de decisão e Spec Kit; `AGENTS.md`; D122 revista e D123 nova
- [x] T023 Validação do zero sem Node no PATH: dev só com `up -d --wait`; produção com `up -d --wait` em projeto
      descartável; migrations simultâneas; perfil faltante recriado; testes afetados
