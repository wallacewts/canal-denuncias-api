# Research: Comandos de desenvolvimento só pelo container

## R1. Onde os comandos npm rodam

- **Decision**: no serviço `tools` do `docker-compose.dev.yml` (perfil `tools`, só com `run --rm`), que já existe, com o
  bind mount do repositório, o volume `node_modules` e a mesma imagem da API (`docker/dev/Dockerfile`, Node 26.13.1 e
  npm 11.20.0). Comandos que precisam do processo da API no ar (nenhum hoje) usariam `exec api`.
- **Rationale**: o serviço já tem o ambiente dos testes (token root de dev, `TEST_ADMIN_DATABASE_URL`) e a dependência
  dos serviços de infraestrutura. Não há serviço novo a manter.
- **Alternatives considered**: `exec api` para tudo (a API reinicia a cada mudança do `dist/` e usa o AppRole da API, não
  o token dos testes); serviço novo só de npm (duplicaria o `tools`).

## R2. Instalação explícita sem reinstalar no próximo `up`

- **Decision**: o entrypoint da imagem de dev reconhece `npm ci|install|i|uninstall|update` como primeiro comando, roda-o
  dentro da mesma trava (`flock` no volume do cache do npm) e grava o carimbo (`node_modules/.dev-install-stamp`) com o
  hash do `package-lock.json` resultante. Para qualquer outro comando, segue como hoje: instala só quando o carimbo
  diverge.
- **Rationale**: o `npm ci` apaga o `node_modules` inteiro, inclusive o carimbo; sem gravar de novo, o próximo `up`
  rodaria outro `npm ci` à toa. A trava evita dois `npm ci` no mesmo volume (API e `tools`).
- **Alternatives considered**: tirar a instalação automática do entrypoint (um `git pull` com lock novo quebraria o `up`
  até a pessoa lembrar do `npm ci`); script `postinstall` no `package.json` gravando o carimbo (acopla o projeto à
  imagem de dev).

## R3. Hooks do git rodando no container

- **Decision**: `.husky/pre-commit` e `.husky/commit-msg` chamam
  `docker compose -f docker-compose.dev.yml run --rm --no-deps -T tools npx ...`. O `prepare` (`husky`) roda no `npm ci`
  do container e grava `core.hooksPath=.husky/_` no `.git/config` montado. O wrapper `.husky/_/h` do husky 9 é sh puro
  (não chama Node) e só executa o script do hook.
- **Rationale**: `--no-deps` evita subir Postgres, Vault e os demais só para formatar; `-T` dispensa TTY (ferramentas
  gráficas de git). O `.git` já entra no bind mount `.:/app`, e o caminho relativo `.git/COMMIT_EDITMSG` passado ao
  `commit-msg` vale igual dentro do container (`working_dir: /app`).
- **Requisitos da imagem**: `git` (o lint-staged e o husky chamam o git); `HUSKY=0` sai da imagem (senão o `prepare` não
  configura os hooks); `safe.directory=/app` no git do sistema (o git recusa repositório de outro dono, o que acontece
  quando o uid do container difere do dono dos arquivos, por exemplo em montagens do Docker Desktop). Identidade do git no
  container não é necessária: testado com o lint-staged 17 sem nenhuma configuração de sistema (`GIT_CONFIG_NOSYSTEM=1`),
  o backup e a reaplicação funcionam; os commits são feitos no host.
- **Alternatives considered**: hook chamando `npx` no host (exige Node); remover os hooks (decisão do usuário: ficam);
  `pre-commit` (framework Python, exige Python no host).

## R4. Uid do host

- **Decision**: o usuário `node` da imagem de dev recebe o uid e o gid de `DEV_UID`/`DEV_GID` (build args, padrão 1000,
  lidos do ambiente pelo Compose). Com o padrão, nada muda na imagem.
- **Rationale**: tudo o que o container escreve no bind mount (`dist/`, arquivos formatados, `.git/index`, `.husky/_`)
  fica com o dono do host. O volume `node_modules` e o cache do npm continuam com o dono `node`.
- **Alternatives considered**: `user:` em tempo de execução (o usuário sem entrada em `/etc/passwd` não tem `HOME` e não
  escreve no cache do npm nem no volume criado como `node`).

## R5. CI

- **Decision**: sem mudança. O CI roda `npm ci`, `format:check`, `lint`, `typecheck`, `test:cov`, `openapi:export`,
  `migration:run`, `test:e2e` e `test:timing`, todos mantidos no `package.json`.

## R6. `docker-compose.yml`

- **Decision**: continua, só com o comentário do topo ajustado: serve para rodar a imagem de produção localmente (perfil
  `app`). O modo "infraestrutura para a API no host" deixa de ser documentado no README (exige Node no host).
