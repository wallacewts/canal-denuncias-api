# Canal de Denúncias — API

API do sistema de denúncias de vazamento de dados. Recebe relatos anônimos de colaboradores, parceiros e terceiros
sobre vazamentos, práticas inadequadas de segurança e atividades suspeitas, e precisa ser ela mesma um exemplo de
conformidade com a LGPD.

As decisões de arquitetura estão em [`docs/adr/`](docs/adr/README.md) e o backlog de implementação, quebrado em
tarefas por módulo, em [`docs/tarefas/`](docs/tarefas/README.md).

## Stack

|                   |                                                                                |
| ----------------- | ------------------------------------------------------------------------------ |
| Runtime           | Node.js 26 (LTS), ESM                                                          |
| Framework         | NestJS 12                                                                      |
| Banco             | PostgreSQL 18 + TypeORM 1.x                                                    |
| Chaves            | HashiCorp Vault (Transit), envelope encryption com `node:crypto` (AES-256-GCM) |
| Anexos            | Storage S3-compatível (SeaweedFS no ambiente local)                            |
| Filas             | Redis + BullMQ                                                                 |
| Validação         | zod 4 (`StandardSchemaValidationPipe`)                                         |
| Hash de senha     | scrypt (`PasswordHasher` do `@nestjs/authentication`)                          |
| Testes            | Vitest + Supertest                                                             |
| Lint / formatação | oxlint + Prettier                                                              |

## Desenvolvimento

Tudo roda em containers: a máquina de quem desenvolve precisa **só de Docker e Docker Compose**. Node, npm, asdf ou make
no host não são usados. Todo comando npm (instalação, testes, lint, build, migrations, CLI) roda dentro do container,
na mesma versão de Node e npm da imagem de dev (`docker/dev/Dockerfile`: Node 26.13.1 e npm 11.20.0; o `.tool-versions`
fica só como referência dessa versão).

O `docker-compose.dev.yml` sobe Postgres, Vault **persistente**, Redis, S3 (SeaweedFS), Mailpit, as migrations, a API em
watch e o identity-worker. É um projeto Compose próprio (`canal-denuncias-dev`), com volumes e rede separados do
`docker-compose.yml` (imagem de produção). Os dois usam as mesmas portas no host: rode um de cada vez.

A inicialização é toda automática, pelo entrypoint da imagem (`docker/dev/entrypoint.sh`): instala as dependências no
volume `node_modules` quando o `package-lock.json` muda, cria os perfis do banco que faltarem, aplica as migrations e
sobe a API em watch.

Os comandos abaixo são completos, para copiar e colar da raiz do repositório. Não há atalho em script nem Makefile.

### Subir

```bash
docker compose -f docker-compose.dev.yml up -d --wait   # sobe tudo e espera ficar saudável; API em http://localhost:3000
```

É o único comando, também na primeira vez (a primeira subida demora mais: constrói a imagem e instala as dependências).
Depois de mudar `docker/dev/`, acrescente `--build`. Sem `-d`, os logs ficam no terminal.

O uid e o gid do usuário do container são 1000, como no Linux e no WSL padrão, para os arquivos escritos no repositório
(`dist/`, formatação dos hooks) ficarem com o seu dono. Se `id -u` ou `id -g` der outro número, exporte antes do build:
`export DEV_UID=$(id -u) DEV_GID=$(id -g)`.

### Dia a dia

```bash
docker compose -f docker-compose.dev.yml up -d --wait                               # sobe (ou recria o que mudou)
docker compose -f docker-compose.dev.yml ps -a                                      # estado dos serviços
docker compose -f docker-compose.dev.yml logs -f --tail=200                         # logs de todos os serviços
docker compose -f docker-compose.dev.yml logs -f --tail=200 api                     # logs só da API
docker compose -f docker-compose.dev.yml down                                       # para e remove os containers; volumes (dados e chaves) ficam
docker compose -f docker-compose.dev.yml run --rm tools sh                          # shell no container de ferramentas
```

O ClamAV continua opcional: `docker compose -f docker-compose.dev.yml --profile av up -d clamav`. Sem ele, o envio de
anexos responde 503 `ANTIVIRUS_UNAVAILABLE` (falha fechada); os testes e2e usam um `clamd` falso.

### Hot reload

O `src/` entra nos containers por bind mount, e a API roda `npm run start:dev`: cada mudança em `src/` recompila e
reinicia a API em poucos segundos. O identity-worker tem o próprio watch: recompila só o código que ele usa e reinicia
quando esse código muda. Os dois compilam dentro do próprio container, não no `dist/` do repositório, que fica para os
comandos do `tools` (build, migrations, CLI, export do contrato): rodar um deles com tudo no ar não derruba a API nem o
worker. Com erro de compilação, cada um segue com a última versão boa. A API e o worker de dev não leem o `.env` (o
ambiente deles está no `docker-compose.dev.yml`). Os arquivos de configuração (`package.json`, `package-lock.json`,
`nest-cli.json`, `tsconfig*.json`) entram um a um; depois de mudar um deles,
`docker compose -f docker-compose.dev.yml up -d --wait --force-recreate api identity-worker`. O `node_modules` fica num
volume do container, não no host. Quando o `package-lock.json` muda (por exemplo, depois de um `git pull`), o próximo `up` ou
`run` reinstala as dependências sozinho, uma vez. Para adicionar uma dependência:
`docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm install <pacote>`.

### Testes e qualidade

Todos rodam no serviço `tools`. Com `--no-deps`, o comando não sobe os outros serviços (basta para o que não usa banco).

```bash
docker compose -f docker-compose.dev.yml run --rm tools npm test                      # unitários
docker compose -f docker-compose.dev.yml run --rm tools npm run test:cov              # unitários com cobertura
docker compose -f docker-compose.dev.yml run --rm tools npm run test:e2e              # e2e (um banco por suíte no Postgres de dev)
docker compose -f docker-compose.dev.yml run --rm tools npm run test:timing           # tempo constante da entrada; rode sozinho, sem outra carga
docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm run format:check
docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm run lint
docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm run typecheck
docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm run build
docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm run openapi:export   # contrato para o front (abaixo)
```

Só algumas suítes: `docker compose -f docker-compose.dev.yml run --rm tools npx vitest run --config vitest.config.e2e.ts test/contract/auth/`.

Os testes e2e criam e apagam os bancos `canal_test_*` no Postgres de dev, sem tocar no `canal_denuncias`. Não rode duas
suítes e2e ao mesmo tempo: as duas recriam o mesmo `canal_test_template`. O container monta `../canal-denuncias-web` só
para leitura (outro caminho: `CANAL_WEB_DIR=...`), para os testes de contrato com o front.

### Migrations

O `up` já aplica as migrations novas, num serviço próprio (`migrate`) que roda e termina antes da API; só ele recebe as
credenciais de dono do schema (`app_migrator`). Para gerar, conferir ou aplicar sem reiniciar:

```bash
docker compose -f docker-compose.dev.yml run --rm tools npm run migration:run      # aplica
docker compose -f docker-compose.dev.yml run --rm tools npm run migration:show     # lista
docker compose -f docker-compose.dev.yml run --rm tools npm run migration:revert   # desfaz a última
docker compose -f docker-compose.dev.yml run --rm tools npm run migration:generate -- src/database/migrations/Nome
docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm run migration:create -- src/database/migrations/Nome
```

### Criar a primeira Administradora

A senha é digitada no terminal, sem eco (o comando recusa rodar sem terminal interativo); o MFA é cadastrado no primeiro
login:

```bash
docker compose -f docker-compose.dev.yml run --rm tools dev-cli create-admin --name "Nome da Administradora" --email "admin@empresa.com"
```

O `dev-cli` (só dentro do container) compila e roda a CLI da API. Outros comandos: `verify-audit`,
`audit-maintenance [--dry-run]`, `retention-run [--cleanup]` (tabela em [Scripts](#scripts)).

### Hooks do git

A instalação das dependências no container configura os hooks (husky). No `git commit`, feito no host, o `pre-commit` roda o `lint-staged`
(formata e checa os arquivos no stage) e o `commit-msg` roda o `commitlint` (Conventional Commits), os dois **dentro** do
container `tools`, sem subir os outros serviços. O container enxerga o `.git` pelo bind mount; por isso os hooks não
funcionam em worktree ou submódulo, em que o `.git` aponta para fora do repositório.

### Testes manuais

| Endereço               | O que é                                                             |
| ---------------------- | ------------------------------------------------------------------- |
| http://localhost:3000  | API (`/health`, `/ready`, `/docs` com o Swagger)                    |
| http://localhost:8025  | Mailpit (e-mails enviados)                                          |
| http://localhost:8200  | Vault de dev (token `dev-root-token`)                               |
| localhost:5432         | Postgres (`postgres` / `dev_superuser_pw`, banco `canal_denuncias`) |
| localhost:6379 / :8333 | Redis / S3 (SeaweedFS)                                              |

O front alcança a API em `http://localhost:3000` (pelo navegador; CORS liberado para `:4200` e `:4300`). Para um
container do front falar direto com a API, ligue-o à rede Docker externa `canal-denuncias-dev` e use
`http://api:3000` (o serviço `api` também responde pelo alias `canal-denuncias-api`).

### Vault de desenvolvimento persistente

O Vault daqui **não** é o `server -dev` (que guarda tudo em memória e, ao ser recriado, gera KEKs novas: os campos
cifrados do banco ficam impossíveis de abrir). Ele roda em modo servidor, com storage em arquivo no volume
`canal-denuncias-dev_vault-data`:

- o `vault-init` inicializa o Vault só na primeira vez (1 parte de unseal) e guarda a chave de unseal e o token root
  inicial no volume `canal-denuncias-dev_vault-keys`, só de dev;
- o container `vault` se abre sozinho a cada início (restart, `down`/`up`, recriação);
- a cada subida, o `vault-init` garante o token `dev-root-token`, o Transit, as KEKs que faltarem (nunca recria uma
  existente) e os AppRoles com os ids fixos de dev (`dev-api-role-id`, `dev-maintenance-role-id`).

**Isto é só para desenvolvimento.** Chave de unseal em disco, ao lado do Vault, é inaceitável em produção, que segue
[`docs/deploy/vault/README.md`](docs/deploy/vault/README.md).

### Reset seguro

- `docker compose -f docker-compose.dev.yml down` **não** apaga dados nem chaves.
- **Nunca** use `down -v` sem querer perder tudo: o `-v` apaga o banco de dev **e** as chaves do Vault juntos.
- Apagar só o banco é seguro: as KEKs continuam e só os dados somem.

  ```bash
  docker compose -f docker-compose.dev.yml down
  docker volume rm canal-denuncias-dev_pgdata
  docker compose -f docker-compose.dev.yml up -d --wait   # recria os perfis e aplica as migrations
  ```

- Reinstalar as dependências do zero: `docker compose -f docker-compose.dev.yml down`,
  `docker volume rm canal-denuncias-dev_node_modules` e [suba](#subir) de novo (o entrypoint reinstala).
- Nunca apague `canal-denuncias-dev_vault-data` ou `canal-denuncias-dev_vault-keys` sozinhos: sem eles, tudo o que já
  foi cifrado no banco de dev fica ilegível. Para recomeçar do zero, pare o stack e apague os três juntos
  (`pgdata`, `vault-data` e `vault-keys`).

## Imagem de produção

O `docker-compose.yml` roda a imagem de produção (`Dockerfile` da raiz: sem código-fonte, sem npm, usuário não-root) com
a infraestrutura local, para conferir o build final. A implantação real segue [`docs/deploy/`](docs/deploy/proxy.md).

```bash
docker compose -f docker-compose.dev.yml down   # o ambiente de dev usa as mesmas portas
docker compose up -d --wait                     # sobe tudo; API em http://localhost:3000
docker compose logs -f --tail=200 api
docker compose run --rm api node dist/cli.js create-admin --name "Nome" --email "admin@empresa.com"
docker compose down                             # volumes ficam
```

A imagem tem um entrypoint (`docker/prod/entrypoint.sh`) com dois modos: `migrate`, usado pelo serviço `migrate`, que
roda uma vez e termina antes da API e é o único com as credenciais de dono do schema; e `start`, o padrão, que sobe a
API. As migrations tomam uma trava consultiva no Postgres: várias instâncias subindo juntas nunca migram ao mesmo tempo.
As dependências são instaladas no build da imagem.

O ClamAV é pesado (cerca de 1 GB de RAM) e fica num perfil próprio: `docker compose --profile av up -d clamav`. A
manutenção da trilha roda à parte (em produção, por agendador): `docker compose run --rm audit-maintenance`. O Vault
desse compose é o `server -dev` (em memória): recriar o container perde as chaves e os dados cifrados do banco desse
compose.

## Criptografia

Todo conteúdo sensível passa pelo `CryptoModule` (`src/modules/crypto`): uma chave de dados por denúncia,
protegida pela `report-kek` no Vault, formato de campo cifrado v1 com contexto do registro, arquivos em blocos
autenticados (STREAM v1) e segredos da aplicação cifrados direto no Vault. Detalhes em
`src/modules/crypto/` e operação do Vault em `docs/deploy/vault/README.md`.

Depois de girar a `report-kek`, recifre as chaves das denúncias com o perfil de manutenção:

```bash
docker compose -f docker-compose.dev.yml run --rm -e VAULT_TOKEN= -e VAULT_ROLE_ID=dev-maintenance-role-id \
  -e VAULT_SECRET_ID=dev-maintenance-secret-id tools dev-cli rewrap-keys --kek report-kek
```

## Primeiro administrador

O primeiro ADMIN é criado pela CLI. A senha é digitada no terminal, sem eco, e nunca vai em argumento, variável de
ambiente ou pipe (o comando recusa rodar sem terminal interativo).

```bash
# ambiente de desenvolvimento:
docker compose -f docker-compose.dev.yml run --rm tools dev-cli create-admin --name "Nome" --email "admin@empresa.com"
# imagem de produção:
docker compose run --rm api node dist/cli.js create-admin --name "Nome" --email "admin@empresa.com"
```

- Recusa se já existir um ADMIN ativo, a menos que receba `--force` (a criação forçada também é auditada).
- Senha com no mínimo 12 caracteres e fora da lista de senhas comuns.
- Grava `USER_CREATED` na trilha de auditoria, na mesma transação. O cadastro do MFA é exigido no primeiro login.

## Parâmetros do sistema

Prazos de SLA, de resposta do denunciante, janela de revelação e prazos de retenção ficam na tabela `settings`, com os
valores padrão da migration `SeedCatalog`, e são alterados pela tela de Configurações (ADMIN para SLA e prazos, DPO
para retenção, de 30 a 3.650 dias). Cada valor é validado contra o catálogo de parâmetros
(`src/modules/catalog/settings-catalog.ts`) também na inicialização: um parâmetro ausente ou inválido no banco (por
exemplo, alterado à mão) impede a API de subir, com o erro `SETTING_INVALID` e o nome da chave no log, sem o valor.
Corrija o valor no banco, dentro dos limites, e suba de novo. Mudança de retenção só vale para encerramentos futuros.
Os prazos da denúncia (`due_at`, `reply_due_at`) e a data de expurgo (`retention_until`) são gravados na mudança de
status e não são recalculados quando um parâmetro muda.
A quantidade de anexos do denunciante por denúncia (`attachments.reporterMaxFiles`, de 1 a 20, padrão 5) também fica
em `settings`; o tamanho máximo do arquivo fica no ambiente (`MAX_ATTACHMENT_BYTES`), porque precisa ser igual ao
`client_max_body_size` do proxy.

## Notificações

A equipe recebe avisos por e-mail: nova denúncia (Gestoras), atribuição (a Analista), mensagem do
denunciante (a responsável ou, sem ela, as Gestoras), pedido e decisão de revelação de identidade (DPOs; quem pediu) e o
resumo diário de prazos (só os números de vencidas e a vencer em 24 h, às 08:00 de São Paulo por padrão). Nenhum e-mail
leva dado da denúncia: só o tipo do aviso e o link do backoffice. O envio passa pela fila `notifications` e só sai para
quem está ativo na hora do envio; o denunciante nunca recebe e-mail. Em desenvolvimento os e-mails chegam no
Mailpit (http://localhost:8025); nos testes, numa caixa em memória (`MAIL_TRANSPORT=memory`).

| Variável                          | Para quê                                                                   |
| --------------------------------- | -------------------------------------------------------------------------- |
| `SMTP_HOST`, `SMTP_PORT`          | Servidor de e-mail da empresa                                              |
| `SMTP_USER`, `SMTP_PASSWORD`      | Credencial do SMTP (opcional)                                              |
| `SMTP_FROM`                       | Remetente (obrigatório em produção)                                        |
| `SMTP_SECURE`, `SMTP_REQUIRE_TLS` | TLS direto (porta 465) ou STARTTLS exigido; `false` por padrão (Mailpit)   |
| `BACKOFFICE_URL`                  | Link dos e-mails, só a raiz do backoffice (obrigatório em produção)        |
| `NOTIFICATIONS_SLA_DIGEST_CRON`   | Horário do resumo diário (cron de 5 campos no fuso de São Paulo, ou `off`) |

## Retenção e expurgo

Toda denúncia encerrada tem a data de expurgo gravada no encerramento (`retention_until`). Um job diário (03:00 de
São Paulo por padrão, fila `maintenance`, uma execução por vez em todo o sistema) expurga por crypto-shredding as
vencidas sem legal hold: apaga os anexos no storage, as mensagens, as notas, a identificação, os
pedidos de revelação, os bloqueios e o histórico do hold, zera as justificativas do histórico, o relato e a chave de dados
(`wrapped_dek`), troca o hash da chave pelo marcador `SHREDDED` e grava `REPORT_SHREDDED`. Ficam só os dados estatísticos
(categoria, tipo, datas, status, desfecho, prioridade, protocolo). O DPO suspende o expurgo de uma denúncia com o legal
hold (`PUT /api/admin/v1/reports/:id/legal-hold`, com justificativa) e vê a lista em `GET
/api/admin/v1/retention/upcoming?days=30`. Outro job (03:30) apaga sessões vencidas há mais de 30 dias e grava `EXPIRED`
nos pedidos de revelação com a janela vencida. Para rodar fora do horário: `docker compose -f docker-compose.dev.yml run --rm tools dev-cli retention-run [--cleanup]`
(precisa de uma instância da API no ar, que executa o job).

**Backups (risco registrado):** são mantidos por tempo indeterminado e o expurgo não os alcança. Um backup anterior
ao expurgo continua com o relato e a chave de dados protegida, decifráveis enquanto a KEK do Vault existir. Isso precisa
constar no RIPD.

No stack de dev, a API em watch registra os dois agendamentos no Redis de dev: o expurgo roda às 03:00 no banco de dev.
Para evitar, use `RETENTION_PURGE_CRON=off` (e `RETENTION_CLEANUP_CRON=off`).

| Variável                 | Para quê                                                             |
| ------------------------ | -------------------------------------------------------------------- |
| `RETENTION_PURGE_CRON`   | Horário do expurgo (cron de 5 campos no fuso de São Paulo, ou `off`) |
| `RETENTION_CLEANUP_CRON` | Horário da limpeza de dados auxiliares (cron de 5 campos, ou `off`)  |

## Scripts

Scripts do `package.json`. Todos rodam **dentro do container**: `docker compose -f docker-compose.dev.yml run --rm tools
<script>` (com `--no-deps` quando não usam banco). Na CLI, use `dev-cli <comando>` no lugar de `npm run cli -- <comando>`:
o `dev-cli` compila antes. Nenhum script chama Docker.

| Script                                                          | Faz                                                                     |
| --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `npm run start:dev`                                             | API com recarga automática                                              |
| `npm run build`                                                 | Compila para `dist/`                                                    |
| `npm test` / `npm run test:cov`                                 | Testes unitários (com cobertura)                                        |
| `npm run test:e2e`                                              | Testes e2e (precisa do Postgres com as migrations aplicadas)            |
| `npm run test:timing`                                           | Tempo constante da entrada e do acompanhamento, isolado e sozinho       |
| `npm run lint` / `npm run typecheck` / `npm run format:check`   | Qualidade                                                               |
| `npm run migration:create -- src/database/migrations/Nome`      | Migration vazia, escrita à mão                                          |
| `npm run migration:generate -- src/database/migrations/Nome`    | Migration gerada a partir das entidades                                 |
| `npm run migration:run` / `migration:revert` / `migration:show` | Aplica, desfaz a última, lista                                          |
| `npm run cli -- verify-audit`                                   | Verifica a cadeia da trilha de auditoria (0 íntegra, 1 quebrada)        |
| `npm run cli -- audit-maintenance [--dry-run]`                  | Partições da trilha à frente e expurgo de 5 anos (perfil de manutenção) |
| `npm run cli -- retention-run [--cleanup]`                      | Expurgo por retenção (ou limpeza auxiliar) agora, pela fila da API      |

## Banco de dados

- **Três perfis**, criados por [`docker/postgres/01-roles.sh`](docker/postgres/01-roles.sh):
  - `app_migrator`: dono do schema. Usado só pelas migrations (`DATABASE_MIGRATOR_URL`).
  - `app_runtime`: usado pela API (`DATABASE_URL`). Só DML, sem `UPDATE`/`DELETE` em `audit_logs` e sem acesso à
    tabela de migrations.
  - `app_identity_worker`: só o `identity-worker` (`IDENTITY_WORKER_DATABASE_URL`): lê
    `reporter_identities` e `identity_reveal_requests` e insere na trilha. A API não usa nem recebe a senha dele.
  - `app_audit_maintenance`: só para o comando `audit-maintenance` (`DATABASE_AUDIT_MAINTENANCE_URL`), que cria as
    partições da trilha e remove as que passaram de 5 anos. A API não usa.
- **Volume criado antes de um perfil novo:** no ambiente de dev, o serviço `postgres-roles` roda o mesmo script a cada subida
  e cria só o perfil que faltar (sem trocar senha de perfil existente). Nenhum passo manual.
- **`synchronize` nunca é ligado.** Toda mudança de schema passa por migration.
- **Revise toda migration gerada antes do commit.** O TypeORM tenta criar mais de uma vez os enums usados em mais de
  uma tabela (`actor_type`, `report_status`, `report_outcome`). A `InitialSchema` já foi corrigida à mão.
- **Toda entidade nova entra em [`src/database/entities.ts`](src/database/entities.ts)**, a lista usada pela API e
  pela CLI.
- O CI falha se as entidades e o banco divergirem (roda `migration:generate` e exige "No changes").

| Migration              | Conteúdo                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Extensions`           | `citext`                                                                                                                                                           |
| `InitialSchema`        | 16 tabelas, enums, índices, FKs e CHECKs                                                                                                                           |
| `AuditImmutability`    | Triggers que bloqueiam `UPDATE`/`DELETE`/`TRUNCATE` em `audit_logs` + `REVOKE` para `app_runtime`                                                                  |
| `SeedCatalog`          | 3 categorias e valores padrão de SLA e retenção                                                                                                                    |
| `AuditLogPartitioning` | `audit_logs` particionada por mês, `audit_purges` e as funções de manutenção; operação em [`docs/deploy/audit/README.md`](docs/deploy/audit/README.md) |
| `CaseManagement`       | Atribuição aberta única com autor do encerramento, bloqueio por conflito com id próprio e encerramento lógico, CHECKs de encerramento, expurgo e prazo |

## Variáveis de ambiente

A lista completa, com regras e padrões, está no schema validado na inicialização
([`src/config/env.schema.ts`](src/config/env.schema.ts)) e no [`.env.example`](.env.example).
A API não sobe com configuração inválida ou insegura: em produção, `VAULT_TOKEN` é recusado (use AppRole), segredos
precisam de no mínimo 32 bytes e `PASSWORD_HASH_LOG_N` não pode ser menor que 17. A mensagem de erro cita só o nome
da variável, nunca o valor.

## Contrato da API para o front

```bash
# gera openapi/public.json e openapi/admin.json, sem banco nem rede
docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm run openapi:export
```

O front gera um cliente para cada arquivo (`api:sync`, no repositório do front). Mudou rota ou schema: rode o export e commite
`openapi/`. O CI falha se o contrato versionado estiver desatualizado.

## Testes de integração

Os testes `*.e2e-spec.ts` usam Postgres, Vault, Redis e S3 reais (os do stack de dev, rodando no container `tools`), com um banco clonado por
suíte e captura de log para provar que nada sensível vaza. Veja [`test/support/README.md`](test/support/README.md).

### Autenticação e autorização (testes de contrato)

`test/contract/auth/` prova a escolha das bibliotecas de autenticação e autorização (`docs/adr/0053-autenticacao-e-autorizacao.md`): a suíte de
contrato oficial do `@nestjs/authentication` contra os stores Postgres, login com MFA, expirações de sessão (com
relógio controlado), área pública sem cookie, negação por padrão, escopo na consulta e o encaixe com o `create-admin`
e a auditoria. As rotas e a política de `test/contract/auth/example/` são só de teste, nunca importadas por `src/`.

```bash
docker compose -f docker-compose.dev.yml run --rm tools npx vitest run --config vitest.config.e2e.ts test/contract/auth/
```

O teste de login imprime a diferença de tempo entre e-mail inexistente e senha errada.

## Implantação

O proxy reverso também protege o anonimato do denunciante. Use a configuração de referência e o teste de fumaça de
[`docs/deploy/proxy.md`](docs/deploy/proxy.md).

## Regras de privacidade que o código precisa seguir

- **Rotas públicas (`/api/public/v1/*`) nunca registram IP, user-agent nem cabeçalhos.** O logger já descarta IP,
  cabeçalhos, query string e corpo de todas as requisições (veja `src/config/logger.config.ts` e o teste ao lado).
- **Nenhuma rota leva protocolo, chave ou dado pessoal no caminho da URL.** Esses dados vão no corpo da requisição.
- **Conteúdo de denúncia nunca vai para log, auditoria (`metadata`) ou mensagem de erro.**
- **Acompanhamento do denunciante sem rastro**: a credencial do acompanhamento é um valor aleatório opaco,
  guardado no Redis só como HMAC por 15 minutos; o limite de tentativas conta por protocolo (HMAC) e no total, nunca por
  IP (`TRACKING_RATE_LIMIT_*`); protocolo inexistente, chave errada e denúncia expurgada têm a mesma resposta e o mesmo
  tempo.
- **Gestão do caso sem texto fora do cofre**: justificativas de mudança de status, notas internas e
  motivos de conflito de interesse são cifrados com a chave da denúncia; a trilha recebe só ids, códigos e contagens.
- **Mensagens sem rastro de horário para o denunciante**: o texto é cifrado com a chave da denúncia; o
  denunciante vê a equipe só como `TEAM` ("Equipe de apuração" no front), só datas e um id opaco (o UUID v7 embute o
  horário); o limite de envio conta por denúncia (HMAC) e no total, nunca por IP (`REPORTER_MESSAGE_RATE_LIMIT_*`).
- **Anexos sem rastro do denunciante**: tipo decidido pelo conteúdo, antivírus antes de abrir o arquivo,
  metadados (GPS, autor, aparelho, revisões de PDF) removidos, arquivo cifrado com a chave da denúncia e nunca em claro
  em disco; o nome enviado pelo denunciante é descartado (`anexo-N.ext`); limite de envio por denúncia (HMAC) e no
  total, nunca por IP (`REPORTER_ATTACHMENT_RATE_LIMIT_*`).
- **Identidade do denunciante fora do alcance da API**: a identificação opcional é lacrada e aberta só pelo
  `identity-worker` (processo e container próprios, único com a `identity-kek`); a equipe vê só `hasIdentity`; a
  revelação exige pedido justificado, aprovação do DPO (nunca de quem pediu) e janela curta, e cada abertura fica na
  trilha. Quem não se identifica envia exatamente como antes. Operação em [`docs/deploy/identity-worker.md`](docs/deploy/identity-worker.md).
- **Nenhuma telemetria sai para serviços externos.** O projeto foi gerado com o NestJS Observe, que foi removido de
  propósito.

## Estrutura

```
src/
├── main.ts                     helmet, CORS, prefixo /api, Swagger fora de produção
├── app.module.ts
├── config/                     variáveis de ambiente (zod) e logger
├── common/                     enums do domínio e decorators compartilhados
├── database/                   opções do TypeORM, lista de entidades, data source da CLI e migrations
└── modules/                    16 módulos (auth, users, access-control, reports, public-tracking,
                                case-management, messages, attachments, identity-vault, crypto, audit,
                                notifications, retention, catalog, reporting, health)
```

## Commits

Conventional Commits, validados pelo `commitlint` no hook `commit-msg`. O `lint-staged` formata e roda o lint nos
arquivos alterados no `pre-commit`. Os dois rodam dentro do container `tools` (veja [Hooks do git](#hooks-do-git)).
