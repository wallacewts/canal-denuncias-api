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

## Banco de dados

- **Três perfis**, criados por [`docker/postgres/01-roles.sh`](docker/postgres/01-roles.sh):
  - `app_migrator`: dono do schema. Usado só pelas migrations (`DATABASE_MIGRATOR_URL`).
  - `app_runtime`: usado pela API (`DATABASE_URL`). Só DML, sem `UPDATE`/`DELETE` em `audit_logs` e sem acesso à
    tabela de migrations.
  - `app_audit_maintenance`: só para o comando `audit-maintenance` (`DATABASE_AUDIT_MAINTENANCE_URL`), que cria as
    partições da trilha e remove as que passaram de 5 anos (D50). A API não usa.
- **Volume local criado antes da feature 003:** o script de perfis só roda num volume novo. Para criar o
  `app_audit_maintenance` sem apagar o banco local (não use `docker compose down -v`), rode uma vez, **antes** de
  `npm run migration:run`:

  ```bash
  docker compose exec -T postgres psql -U postgres -d canal_denuncias -c \
    "CREATE ROLE app_audit_maintenance LOGIN PASSWORD 'dev_audit_maintenance_pw'; GRANT USAGE ON SCHEMA public TO app_audit_maintenance;"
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
