# Feature Specification: Comandos de desenvolvimento só pelo container

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-29

**Status**: Approved (decisões do usuário em 2026-11-29: o host só precisa de Docker e Docker Compose; sem atalhos em
script sh nem Makefile; os hooks do git continuam, chamando o container)

**Input**: User description: "muitos scripts do package.json estão chamando comandos docker, o que vai contra a ideia do
docker. O docker serve justamente para isolar as dependências do projeto dentro do container, dessa forma cada
desenvolvedor tem a necessidade de ter apenas o docker e docker-compose instalado na máquina local. Dessa forma o
desenvolvedor precisa ter node instalado para poder usar o docker, o que contradiz essa ideia. Ajuste os scripts do
package.json. Qualquer comando npm deve ser executado dentro do container para garantir que está executando a mesma
versão das dependências do projeto e não o contrário. Ajuste isso no back e no front e atualize o readme. Valide antes de
commitar e espere minha confirmação."

## Escopo

Hoje os scripts `npm run dev:*` do `package.json` chamam `docker compose`: para subir o ambiente em containers, a pessoa
precisa de Node e npm no host, o que inverte a ideia do container. Esta feature tira do `package.json` todo script que
chama Docker, garante que o `docker-compose.dev.yml` (D72) roda qualquer comando npm dentro do container, faz os hooks do
git (lint-staged e commitlint) rodarem no container e reescreve a documentação com os comandos `docker compose`
completos.

**Só o repositório da API.** O front recebe o mesmo ajuste em feature própria, no repositório dele.

**O que já existe e não é reespecificado**:

- **Ambiente de desenvolvimento (D72)**: projeto Compose `canal-denuncias-dev`, API em watch com bind mount, `node_modules`
  em volume, container `tools` (perfil `tools`, só com `run`), Vault persistente, reset seguro sem `down -v`.
- **Imagem de produção** (`Dockerfile` da raiz) e o `docker-compose.yml` com o perfil `app`.
- **CI** (`.github/workflows`): roda com Node direto no runner (ambiente de CI, não máquina de desenvolvedor) e não usa
  nenhum script `dev:*`.

**Fora do escopo**: o repositório do front; mudança de código da aplicação, de rotas, do schema ou das migrations; atalhos
em script sh ou Makefile; trocar a forma do CI.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Subir e desenvolver só com Docker (Priority: P1)

Uma pessoa nova no projeto, com só Docker e Docker Compose na máquina, clona o repositório, instala as dependências e
sobe o ambiente seguindo o README, sem instalar Node, npm, asdf ou make.

**Why this priority**: é o pedido central. Sem isso, o ambiente em containers continua dependendo do Node do host.

**Independent Test**: num shell sem Node no `PATH`, rodar os comandos do README de primeira instalação e subida e conferir
a API e o identity-worker saudáveis.

**Acceptance Scenarios**:

1. **Given** um host sem Node no `PATH`, **When** a pessoa roda o comando de instalação do README, **Then** as dependências
   são instaladas dentro do container, na versão de Node e npm da imagem.
2. **Given** as dependências instaladas, **When** a pessoa roda o comando de subida do README, **Then** o stack sobe e
   espera a API e o identity-worker ficarem saudáveis.
3. **Given** o stack no ar, **When** a pessoa muda um arquivo em `src/`, **Then** a API recompila e reinicia sozinha (hot
   reload continua igual).

---

### User Story 2 - Rodar testes, qualidade, migrations e CLI no container (Priority: P1)

A pessoa roda testes unitários, e2e, de tempo constante, lint, formatação, typecheck, build, export do contrato OpenAPI,
migrations e comandos da CLI (como o `create-admin`) por comandos `docker compose` documentados no README.

**Why this priority**: sem isso, a pessoa volta a precisar de Node no host para o dia a dia.

**Independent Test**: num shell sem Node no `PATH`, rodar cada comando do README e conferir o resultado.

**Acceptance Scenarios**:

1. **Given** o stack no ar, **When** a pessoa roda o comando de testes unitários, e2e, timing, lint, typecheck, build ou
   export do contrato do README, **Then** o comando roda dentro do container e termina com o mesmo resultado que no CI.
2. **Given** o stack no ar, **When** a pessoa roda o comando de migrations do README, **Then** as migrations pendentes são
   aplicadas no banco de dev com o perfil `app_migrator`.
3. **Given** um terminal interativo, **When** a pessoa roda o comando do `create-admin` do README, **Then** o prompt da
   senha aparece, sem eco.

---

### User Story 3 - Hooks do git sem Node no host (Priority: P2)

Ao fazer um commit no host, o hook formata e checa os arquivos alterados (lint-staged) e valida a mensagem (commitlint)
rodando dentro do container.

**Why this priority**: os hooks garantem Conventional Commits e formatação (princípio VIII), mas são uma rede de
segurança: o CI também confere.

**Independent Test**: num clone temporário, fazer um commit com mensagem inválida (recusado) e um commit com arquivo mal
formatado (formatado antes de entrar no commit), sem Node no `PATH`.

**Acceptance Scenarios**:

1. **Given** os hooks configurados pela instalação no container, **When** a pessoa faz um commit com mensagem fora de
   Conventional Commits, **Then** o commit é recusado com a mensagem do commitlint.
2. **Given** um arquivo `.ts` mal formatado no stage, **When** a pessoa faz um commit válido, **Then** o arquivo entra no
   commit já formatado.
3. **Given** um host sem Node, **When** os hooks rodam, **Then** nenhum comando `node`, `npm` ou `npx` é executado no host.

---

### Edge Cases

- `package-lock.json` muda (pull de outra pessoa): o próximo `up` ou `run` reinstala as dependências no volume, uma vez,
  sem dois `npm ci` ao mesmo tempo no mesmo volume.
- A instalação explícita no container não pode deixar o volume marcado como desatualizado (sem reinstalar de novo no
  próximo `up`).
- Usuária com uid diferente de 1000 no host: os arquivos escritos pelo container (formatação do lint-staged, `dist/`,
  `.git/index`) precisam ficar com o dono do host.
- Commit feito com o stack de dev parado: os hooks rodam sem subir Postgres, Vault e demais serviços.
- Repositório do front ausente ao lado (`../canal-denuncias-web`): os testes de contrato continuam pulados como hoje.
- Ferramenta gráfica de git sem terminal: os hooks não dependem de TTY.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: O `package.json` NÃO DEVE ter script que chame `docker`, `docker compose` ou script sh que chame Docker.
  Ficam só scripts que rodam dentro do container (testes, lint, typecheck, build, formatação, migrations, export do
  contrato, CLI, `start:*`, `prepare`).
- **FR-002**: O repositório NÃO DEVE ter script sh nem Makefile que sirva só de atalho para Docker. Scripts usados dentro
  dos containers (entrypoint da imagem de dev, CLI interna, inicialização do Vault e do Postgres) continuam.
- **FR-003**: O `docker-compose.dev.yml` DEVE permitir rodar qualquer comando npm do projeto dentro de um container com a
  mesma versão de Node e npm da imagem de dev, com o `node_modules` no volume do container.
- **FR-004**: A instalação explícita das dependências (`npm ci` no container) DEVE passar pela mesma trava do entrypoint e
  deixar o volume marcado como em dia.
- **FR-005**: A instalação no container DEVE configurar os hooks do git no repositório montado (`prepare` do husky).
- **FR-006**: Os hooks `pre-commit` e `commit-msg` DEVEM rodar o lint-staged e o commitlint dentro do container de
  ferramentas, sem subir os outros serviços e sem depender de TTY.
- **FR-007**: O container de ferramentas DEVE ter `git`, enxergar o `.git` do repositório montado, rodar com o uid e o gid
  do host (padrão 1000, configurável) e confiar no diretório montado (`safe.directory`).
- **FR-008**: O README DEVE documentar, com os comandos `docker compose` completos: pré-requisitos (só Docker e Compose),
  primeira subida, hot reload, testes, qualidade, migrations, criação da Administradora, logs, reset seguro sem `down -v`
  e a imagem de produção.
- **FR-009**: O `AGENTS.md` DEVE dizer que agentes rodam comandos npm sempre pelo container.
- **FR-010**: A decisão DEVE entrar em `docs/adr/README.md` como D122, e a D72 passa a apontar para ela no que mudou.
- **FR-011**: O CI NÃO DEVE quebrar: continua com Node no runner e sem chamar scripts removidos.
- **FR-012**: O `.tool-versions` PODE ficar como referência da versão da imagem; nenhum documento pede asdf ou Node no
  host.

### Privacy & Security _(mandatory)_

- **Personal or sensitive data handled**: N/A. Nenhum dado novo; muda só como os comandos de desenvolvimento rodam.
- **Anonymity impact**: N/A. Nenhuma rota tocada.
- **Encryption**: N/A. O Vault de dev persistente e as KEKs não mudam; nada de `down -v`.
- **Access**: N/A. O container de ferramentas roda sem root, com o uid do host.
- **Audit events**: N/A.
- **Retention**: N/A.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Zero scripts do `package.json` mencionam `docker`.
- **SC-002**: Todos os comandos do README da seção de desenvolvimento rodam com sucesso num shell em que `node`, `npm` e
  `npx` não existem no `PATH`.
- **SC-003**: Num clone temporário, 100% dos commits com mensagem inválida são recusados e o arquivo mal formatado entra
  formatado, sem Node no host.
- **SC-004**: O CI continua verde (os mesmos scripts que ele usa existem e passam no container).
- **SC-005**: Depois da validação, o stack de dev fica no ar com a API e o identity-worker saudáveis, sem perda de dados
  nem de chaves.

## Assumptions

- O uid e o gid padrão do host são 1000 (padrão do Linux e do WSL). Quem usa outro informa `DEV_UID` e `DEV_GID` no
  ambiente antes do build da imagem de dev; no Docker Desktop do macOS o dono dos arquivos é ajustado pelo próprio Docker.
- O repositório é um clone comum (`.git` diretório na raiz). Worktrees e submódulos (`.git` como arquivo apontando para
  fora do bind mount) ficam fora: o hook no container não enxerga o diretório do git.
- Editores no host que dependem de `node_modules` local (servidor TypeScript) ficam por conta da pessoa (por exemplo,
  dev containers); o README não exige Node para isso.
- O `docker-compose.yml` continua para a imagem de produção (perfil `app`); o modo "infraestrutura para a API no host"
  deixa de ser documentado, porque exige Node no host.

## Ajustes pedidos pelo usuário (2026-11-29, depois da primeira validação)

- **FR-013**: Nenhum comando além de `docker compose up` sobe a aplicação: `docker compose -f docker-compose.dev.yml up`
  no dev (o `npm ci` deixa de ser passo manual) e `docker compose up` na imagem de produção, sem profile (ClamAV e a
  manutenção da trilha continuam em profile).
- **FR-014**: Um entrypoint por ambiente executa a inicialização: dev instala as dependências quando o lock muda,
  aplica as migrations e sobe a API em watch; produção aplica as migrations e sobe a API (dependências no build).
- **FR-015**: Menor privilégio: as migrations rodam num serviço one-shot (`migrate`), único com as credenciais de dono
  do schema, e a API espera o fim dele. A API de dev deixa de receber as URLs de migrator e de manutenção.
- **FR-016**: Duas instâncias nunca aplicam migrations ao mesmo tempo (trava consultiva no Postgres).
- **FR-017**: Perfis de banco que faltarem num volume antigo são criados automaticamente no dev (script idempotente),
  sem passo manual.
- **FR-018**: O README não cita o stack antigo, códigos de decisão nem o Spec Kit.
