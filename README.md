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

## Rodando localmente

Pré-requisitos: Node.js 26.13.1 (fixado no `.tool-versions`; com asdf, rode `asdf install` na raiz) e Docker com
Compose.

```bash
cp .env.example .env
npm ci
docker compose up -d          # Postgres, Vault, Redis, S3 e Mailpit
npm run migration:run         # aplica as migrations com o perfil app_migrator
npm run start:dev             # API em http://localhost:3000
```

| Endereço                     | O que é                                          |
| ---------------------------- | ------------------------------------------------ |
| http://localhost:3000/health | Liveness (não toca no banco)                     |
| http://localhost:3000/ready  | Readiness (verifica o banco)                     |
| http://localhost:3000/docs   | Swagger (desligado quando `NODE_ENV=production`) |
| http://localhost:8025        | Mailpit (e-mails enviados em desenvolvimento)    |
| http://localhost:8200        | Vault em modo dev (token `dev-root-token`)       |

Para subir tudo em containers, incluindo as migrations e a API:

```bash
docker compose --profile app up -d --build
```

O ClamAV é pesado (cerca de 1 GB de RAM) e fica num perfil próprio: `docker compose --profile av up -d`.

## Desenvolvimento

O `docker-compose.dev.yml` (D72) sobe tudo em containers, com a API em watch: Postgres, Vault **persistente**, Redis,
S3 (SeaweedFS), Mailpit, migrations e a API. Serve para desenvolver, rodar os testes unitários e e2e e testar à mão
com o front. É um projeto Compose próprio (`canal-denuncias-dev`), com volumes e rede separados do
`docker-compose.yml`, que continua igual. Os dois usam as mesmas portas no host: rode um de cada vez.

Pré-requisito: só Docker com Compose. A imagem de dev (`docker/dev/Dockerfile`) usa Node 26.13.1 e npm 11.20.0, os
mesmos do `.tool-versions`.

```bash
docker compose --profile app stop   # se o stack antigo (canal-denuncias-*) estiver rodando
npm run dev:up                      # sobe e espera tudo ficar saudável; API em http://localhost:3000
npm run dev:logs                    # logs de todos os serviços (ou: npm run dev:logs -- api)
npm run dev:down                    # para e remove os containers; volumes (dados e chaves) ficam
```

O ClamAV continua opcional: `docker compose -f docker-compose.dev.yml --profile av up -d clamav`. Sem ele, o envio de
anexos responde 503 `ANTIVIRUS_UNAVAILABLE` (falha fechada, feature 013); os testes e2e usam um `clamd` falso.

### Hot reload

O repositório entra no container por bind mount, e a API roda `npm run start:dev`: cada mudança em `src/` recompila
e reinicia a API em poucos segundos. O `node_modules` do container fica num volume próprio (não usa o do host); o
entrypoint roda `npm ci` sozinho quando o `package-lock.json` muda. O `dist/` é o mesmo do host.

### Testes e qualidade dentro do container

| Script                          | Faz (no container `tools`)                                       |
| ------------------------------- | ---------------------------------------------------------------- |
| `npm run dev:test`              | `npm test` (unitários)                                           |
| `npm run dev:test:e2e`          | `npm run test:e2e` (um banco por suíte no Postgres de dev)       |
| `npm run dev:test:timing`       | `npm run test:timing` (rode sozinho, sem outra carga na máquina) |
| `npm run dev:check`             | `format:check`, `lint` e `typecheck`                             |
| `npm run dev:migrate`           | Aplica migrations novas no banco de dev (o `dev:up` já aplica)   |
| `npm run dev:cli -- <comando>`  | Qualquer comando da CLI (ex.: `verify-audit`)                    |
| `npm run dev:create-admin -- …` | Cria a primeira Administradora (abaixo)                          |
| `npm run dev:sh`                | Shell no container de ferramentas                                |
| `npm run dev:ps`                | Estado dos serviços                                              |

Os testes e2e criam e apagam os bancos `canal_test_*` no Postgres de dev, sem tocar no `canal_denuncias`. O container
monta `../canal-denuncias-web` só para leitura (outro caminho: `CANAL_WEB_DIR=...`), para os testes de contrato com o
front. Os mesmos comandos continuam funcionando no host (`npm test`, `npm run test:e2e`), contra o stack de dev, pelas
mesmas portas do `.env`. Não rode a suíte e2e no host e no container ao mesmo tempo: as duas recriam o mesmo
`canal_test_template`.

### Testes manuais

Primeira Administradora (a senha é digitada no terminal, sem eco; o MFA é cadastrado no primeiro login):

```bash
npm run dev:create-admin -- --name "Nome da Administradora" --email "admin@empresa.com"
```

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
- o container `vault` se abre sozinho a cada início (restart, `dev:down`/`dev:up`, recriação);
- a cada subida, o `vault-init` garante o token `dev-root-token`, o Transit, as KEKs que faltarem (nunca recria uma
  existente) e os AppRoles com os ids fixos de dev (`dev-api-role-id`, `dev-maintenance-role-id`).

**Isto é só para desenvolvimento.** Chave de unseal em disco, ao lado do Vault, é inaceitável em produção, que segue
[`docs/deploy/vault/README.md`](docs/deploy/vault/README.md).

### Reset seguro

- `npm run dev:down` (ou `docker compose -f docker-compose.dev.yml down`) **não** apaga dados nem chaves.
- **Nunca** use `down -v` sem querer perder tudo: o `-v` apaga o banco de dev **e** as chaves do Vault juntos.
- Apagar só o banco (`docker volume rm canal-denuncias-dev_pgdata`, com o stack parado) é seguro: as KEKs continuam e
  só os dados somem. Depois, `npm run dev:up` recria os perfis e aplica as migrations.
- Nunca apague `canal-denuncias-dev_vault-data` ou `canal-denuncias-dev_vault-keys` sozinhos: sem eles, tudo o que já
  foi cifrado no banco de dev fica ilegível. Para recomeçar do zero, pare o stack e apague os três juntos
  (`pgdata`, `vault-data` e `vault-keys`).
- O stack antigo (`docker compose`, projeto `canal-denuncias`) e o volume `canal-denuncias_pgdata` não são usados nem
  alterados pelo de dev. Para voltar a ele: `npm run dev:down` e `docker compose --profile app up -d`.

## Criptografia

Todo conteúdo sensível passa pelo `CryptoModule` (`src/modules/crypto`, feature 002): uma chave de dados por denúncia,
protegida pela `report-kek` no Vault, formato de campo cifrado v1 com contexto do registro, arquivos em blocos
autenticados (STREAM v1) e segredos da aplicação cifrados direto no Vault. Detalhes em
`specs/002-envelope-encryption/` e operação do Vault em `docs/deploy/vault/README.md`.

Depois de girar a `report-kek`, recifre as chaves das denúncias com o perfil de manutenção:

```bash
npm run build
VAULT_TOKEN= VAULT_ROLE_ID=dev-maintenance-role-id VAULT_SECRET_ID=dev-maintenance-secret-id \
  npm run cli -- rewrap-keys --kek report-kek
```

## Primeiro administrador

O primeiro ADMIN é criado pela CLI. A senha é digitada no terminal, sem eco, e nunca vai em argumento, variável de
ambiente ou pipe (o comando recusa rodar sem terminal interativo).

```bash
npm run build && npm run cli -- create-admin --name "Nome" --email "admin@empresa.com"
# no container de produção:
docker compose --profile app run --rm api node dist/cli.js create-admin --name "Nome" --email "admin@empresa.com"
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
status (feature 011) e não são recalculados quando um parâmetro muda.
A quantidade de anexos do denunciante por denúncia (`attachments.reporterMaxFiles`, de 1 a 20, padrão 5) também fica
em `settings`; o tamanho máximo do arquivo fica no ambiente (`MAX_ATTACHMENT_BYTES`), porque precisa ser igual ao
`client_max_body_size` do proxy.

## Notificações

A equipe recebe avisos por e-mail (feature 015): nova denúncia (Gestoras), atribuição (a Analista), mensagem do
denunciante (a responsável ou, sem ela, as Gestoras), pedido e decisão de revelação de identidade (DPOs; quem pediu) e o
resumo diário de prazos (só os números de vencidas e a vencer em 24 h, às 08:00 de São Paulo por padrão). Nenhum e-mail
leva dado da denúncia: só o tipo do aviso e o link do backoffice. O envio passa pela fila `notifications` e só sai para
quem está ativo na hora do envio; o denunciante nunca recebe e-mail (D06). Em desenvolvimento os e-mails chegam no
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

Toda denúncia encerrada tem a data de expurgo gravada no encerramento (`retention_until`, D83). Um job diário (03:00 de
São Paulo por padrão, fila `maintenance`, uma execução por vez em todo o sistema) expurga por crypto-shredding as
vencidas sem legal hold (feature 016, D113): apaga os anexos no storage, as mensagens, as notas, a identificação, os
pedidos de revelação, os bloqueios e o histórico do hold, zera as justificativas do histórico, o relato e a chave de dados
(`wrapped_dek`), troca o hash da chave pelo marcador `SHREDDED` e grava `REPORT_SHREDDED`. Ficam só os dados estatísticos
(categoria, tipo, datas, status, desfecho, prioridade, protocolo). O DPO suspende o expurgo de uma denúncia com o legal
hold (`PUT /api/admin/v1/reports/:id/legal-hold`, com justificativa) e vê a lista em `GET
/api/admin/v1/retention/upcoming?days=30`. Outro job (03:30) apaga sessões vencidas há mais de 30 dias e grava `EXPIRED`
nos pedidos de revelação com a janela vencida. Para rodar fora do horário: `npm run cli -- retention-run [--cleanup]`
(precisa de uma instância da API no ar, que executa o job).

**Backups (D26, risco registrado):** são mantidos por tempo indeterminado e o expurgo não os alcança. Um backup anterior
ao expurgo continua com o relato e a chave de dados protegida, decifráveis enquanto a KEK do Vault existir. Isso precisa
constar no RIPD.

No stack de dev, a API em watch registra os dois agendamentos no Redis de dev: o expurgo roda às 03:00 no banco de dev.
Para evitar, use `RETENTION_PURGE_CRON=off` (e `RETENTION_CLEANUP_CRON=off`).

| Variável                 | Para quê                                                             |
| ------------------------ | -------------------------------------------------------------------- |
| `RETENTION_PURGE_CRON`   | Horário do expurgo (cron de 5 campos no fuso de São Paulo, ou `off`) |
| `RETENTION_CLEANUP_CRON` | Horário da limpeza de dados auxiliares (cron de 5 campos, ou `off`)  |

## Scripts

| Script                                                          | Faz                                                                     |
| --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `npm run start:dev`                                             | API com recarga automática                                              |
| `npm run build`                                                 | Compila para `dist/`                                                    |
| `npm test` / `npm run test:cov`                                 | Testes unitários (com cobertura)                                        |
| `npm run test:e2e`                                              | Testes e2e (precisa do Postgres com as migrations aplicadas)            |
| `npm run test:timing`                                           | Tempo constante da entrada (SC-002 da feature 006), isolado e sozinho   |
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
  - `app_identity_worker`: só o `identity-worker` (`IDENTITY_WORKER_DATABASE_URL`, feature 014): lê
    `reporter_identities` e `identity_reveal_requests` e insere na trilha. A API não usa nem recebe a senha dele.
  - `app_audit_maintenance`: só para o comando `audit-maintenance` (`DATABASE_AUDIT_MAINTENANCE_URL`), que cria as
    partições da trilha e remove as que passaram de 5 anos (D50). A API não usa.
- **Volume local criado antes da feature 003:** o script de perfis só roda num volume novo. Para criar o
  `app_audit_maintenance` sem apagar o banco local (não use `docker compose down -v`), rode uma vez, **antes** de
  `npm run migration:run`:

  ```bash
  docker compose exec -T postgres psql -U postgres -d canal_denuncias -c \
    "CREATE ROLE app_audit_maintenance LOGIN PASSWORD 'dev_audit_maintenance_pw'; GRANT USAGE ON SCHEMA public TO app_audit_maintenance;"
  ```

- **Volume local criado antes da feature 014:** crie o perfil do worker uma vez, **antes** de
  `npm run dev:migrate` (os testes e2e também o criam, porque perfis valem para o servidor inteiro):

  ```bash
  docker compose -f docker-compose.dev.yml exec -T postgres psql -U postgres -d canal_denuncias -c \
    "CREATE ROLE app_identity_worker LOGIN PASSWORD 'dev_identity_worker_pw';"
  ```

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
| `AuditLogPartitioning` | `audit_logs` particionada por mês, `audit_purges` e as funções de manutenção (D48 a D51); operação em [`docs/deploy/audit/README.md`](docs/deploy/audit/README.md) |
| `CaseManagement`       | Atribuição aberta única com autor do encerramento, bloqueio por conflito com id próprio e encerramento lógico, CHECKs de encerramento, expurgo e prazo (D83 a D85) |

## Variáveis de ambiente

A lista completa, com regras e padrões, está em
[`specs/001-transversal-infrastructure/contracts/environment.md`](specs/001-transversal-infrastructure/contracts/environment.md).
A API não sobe com configuração inválida ou insegura: em produção, `VAULT_TOKEN` é recusado (use AppRole), segredos
precisam de no mínimo 32 bytes e `PASSWORD_HASH_LOG_N` não pode ser menor que 17. A mensagem de erro cita só o nome
da variável, nunca o valor.

## Contrato da API para o front

```bash
npm run openapi:export   # gera openapi/public.json e openapi/admin.json, sem banco nem rede
```

O front gera um cliente para cada arquivo (`npm run api:sync`). Mudou rota ou schema: rode o export e commite
`openapi/`. O CI falha se o contrato versionado estiver desatualizado.

## Testes de integração

Os testes `*.e2e-spec.ts` usam Postgres, Vault, Redis e S3 reais (`docker compose up -d`), com um banco clonado por
suíte e captura de log para provar que nada sensível vaza. Veja [`test/support/README.md`](test/support/README.md).

### Autenticação e autorização (testes de contrato)

`test/contract/auth/` prova a escolha da D53 e da D54 (`docs/adr/0053-autenticacao-e-autorizacao.md`): a suíte de
contrato oficial do `@nestjs/authentication` contra os stores Postgres, login com MFA, expirações de sessão (com
relógio controlado), área pública sem cookie, negação por padrão, escopo na consulta e o encaixe com o `create-admin`
e a auditoria. As rotas e a política de `test/contract/auth/example/` são só de teste, nunca importadas por `src/`.

```bash
npx vitest run --config vitest.config.e2e.ts test/contract/auth/   # só estas suítes
```

O teste de login imprime a diferença de tempo entre e-mail inexistente e senha errada (SC-006).

## Implantação

O proxy reverso também protege o anonimato do denunciante. Use a configuração de referência e o teste de fumaça de
[`docs/deploy/proxy.md`](docs/deploy/proxy.md).

## Regras de privacidade que o código precisa seguir

- **Rotas públicas (`/api/public/v1/*`) nunca registram IP, user-agent nem cabeçalhos.** O logger já descarta IP,
  cabeçalhos, query string e corpo de todas as requisições (veja `src/config/logger.config.ts` e o teste ao lado).
- **Nenhuma rota leva protocolo, chave ou dado pessoal no caminho da URL.** Esses dados vão no corpo da requisição.
- **Conteúdo de denúncia nunca vai para log, auditoria (`metadata`) ou mensagem de erro.**
- **Acompanhamento do denunciante sem rastro** (feature 010): a credencial do acompanhamento é um valor aleatório opaco,
  guardado no Redis só como HMAC por 15 minutos; o limite de tentativas conta por protocolo (HMAC) e no total, nunca por
  IP (`TRACKING_RATE_LIMIT_*`); protocolo inexistente, chave errada e denúncia expurgada têm a mesma resposta e o mesmo
  tempo.
- **Gestão do caso sem texto fora do cofre** (feature 011): justificativas de mudança de status, notas internas e
  motivos de conflito de interesse são cifrados com a chave da denúncia; a trilha recebe só ids, códigos e contagens.
- **Mensagens sem rastro de horário para o denunciante** (feature 012): o texto é cifrado com a chave da denúncia; o
  denunciante vê a equipe só como `TEAM` ("Equipe de apuração" no front), só datas e um id opaco (o UUID v7 embute o
  horário); o limite de envio conta por denúncia (HMAC) e no total, nunca por IP (`REPORTER_MESSAGE_RATE_LIMIT_*`).
- **Anexos sem rastro do denunciante** (feature 013): tipo decidido pelo conteúdo, antivírus antes de abrir o arquivo,
  metadados (GPS, autor, aparelho, revisões de PDF) removidos, arquivo cifrado com a chave da denúncia e nunca em claro
  em disco; o nome enviado pelo denunciante é descartado (`anexo-N.ext`); limite de envio por denúncia (HMAC) e no
  total, nunca por IP (`REPORTER_ATTACHMENT_RATE_LIMIT_*`).
- **Identidade do denunciante fora do alcance da API** (feature 014): a identificação opcional é lacrada e aberta só pelo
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
arquivos alterados no `pre-commit`.
