# Implementation Plan: Comandos de desenvolvimento só pelo container

**Branch**: `main` | **Date**: 2026-11-29 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/018-container-only-tooling/spec.md`

## Summary

Tirar do `package.json` os 12 scripts `dev:*` que chamam `docker compose`, ajustar a imagem de dev (git, uid do host,
`safe.directory`, sem `HUSKY=0`) e o entrypoint (instalação explícita com carimbo), fazer os hooks do husky chamarem o
container `tools` e reescrever README, `AGENTS.md`, D72 e D122 com os comandos `docker compose` completos. Detalhes das
escolhas em [research.md](research.md); roteiro de validação em [quickstart.md](quickstart.md).

## Technical Context

**Language/Version**: shell POSIX (entrypoint e hooks), YAML do Compose, Dockerfile; Node 26.13.1 e npm 11.20.0 só na
imagem

**Primary Dependencies**: Docker Compose v2, husky 9, lint-staged 17, commitlint 21 (já no projeto)

**Storage**: N/A (volumes do stack de dev intocados; nada de `down -v`)

**Testing**: validação manual pelos comandos do README num shell sem Node no `PATH`; suítes existentes (unitária, e2e,
timing) rodadas no container

**Target Platform**: Linux e WSL (uid 1000 por padrão); macOS com Docker Desktop

**Project Type**: web-service (API NestJS), infraestrutura de desenvolvimento

**Performance Goals**: N/A (a reinstalação acontece só quando o lock muda)

**Constraints**: host só com Docker e Compose; sem atalhos em sh nem Makefile; stack de dev do usuário volta ao ar
saudável; nenhum commit

**Scale/Scope**: `package.json`, `docker/dev/{Dockerfile,entrypoint.sh}`, `docker-compose.dev.yml`, `.husky/*`,
`docker-compose.yml` (comentário), README, `AGENTS.md`, `test/support/README.md`, `docs/adr/README.md`,
`docs/adr/0072-*.md`

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

- [x] I. Anonimato: N/A, nenhuma rota tocada
- [x] II. Minimização: N/A; nenhuma telemetria (as variáveis da imagem já desligam update notifier, fund e audit do npm)
- [x] III. Criptografia: N/A; Vault de dev persistente e KEKs intocados
- [x] IV. Acesso: N/A
- [x] V. Auditoria: N/A
- [x] VI. Banco: N/A; migrations rodam como antes, com `app_migrator`
- [x] VII. Testes: nenhuma regra de segurança nova; as suítes existentes rodam no container e precisam passar
- [x] VIII. Qualidade: stack fixa (mesma versão de Node), lint, tipos, formatação e Conventional Commits continuam pelos
      hooks e pelo CI; CI sem mudança; nenhum segredo novo (as senhas de dev já estão no compose de dev)
- [x] IX. Simplicidade: reaproveita o serviço `tools`; nenhum atalho novo; decisão D122 registrada antes do código

Re-check depois do design: sem mudança.

## Project Structure

### Documentation (this feature)

```text
specs/018-container-only-tooling/
├── spec.md
├── plan.md
├── research.md
├── quickstart.md
├── checklists/requirements.md
└── tasks.md
```

Sem `data-model.md` (nenhum dado) e sem `contracts/` (nenhuma interface externa nova; os comandos ficam no README).

### Source Code (repository root)

```text
package.json                 # sai todo script dev:*
docker-compose.dev.yml       # build args DEV_UID/DEV_GID, comentários sem npm run dev:*
docker-compose.yml           # comentário do topo (imagem de produção)
docker/dev/Dockerfile        # git, safe.directory, uid do host, sem HUSKY=0
docker/dev/entrypoint.sh     # npm ci/install explícito na trava, com carimbo
docker/dev/cli.sh            # sem mudança (CLI interna do container)
.husky/pre-commit            # lint-staged no container
.husky/commit-msg            # commitlint no container
README.md, AGENTS.md, test/support/README.md, docs/adr/README.md, docs/adr/0072-ambiente-de-desenvolvimento.md
```

**Structure Decision**: só arquivos de infraestrutura e documentação; nenhum arquivo em `src/` ou `test/` com código.

## Comandos que o README passa a documentar

Prefixo comum: `docker compose -f docker-compose.dev.yml`.

| Para quê                 | Comando                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| Instalar dependências    | `... run --rm --no-deps tools npm ci`                                                         |
| Subir e esperar saudável | `... up -d --build --wait --wait-timeout 600`                                                 |
| Logs / estado / parar    | `... logs -f --tail=200 [api]` / `... ps -a` / `... down`                                     |
| Testes unitários         | `... run --rm tools npm test`                                                                 |
| e2e / timing             | `... run --rm tools npm run test:e2e` / `... run --rm tools npm run test:timing`              |
| Formatação, lint, tipos  | `... run --rm --no-deps tools npm run format:check` / `lint` / `typecheck`                    |
| Build / contrato OpenAPI | `... run --rm --no-deps tools npm run build` / `... npm run openapi:export`                   |
| Migrations               | `... run --rm tools npm run migration:run` (e `migration:show`, `migration:generate -- ...`)  |
| CLI e primeira Admin     | `... run --rm tools dev-cli <comando>` / `... run --rm tools dev-cli create-admin --name ...` |
| Shell no container       | `... run --rm tools sh`                                                                       |
| Imagem de produção       | `docker compose --profile app up -d --build` (stack antigo, um de cada vez)                   |

## Complexity Tracking

Nenhuma violação.
