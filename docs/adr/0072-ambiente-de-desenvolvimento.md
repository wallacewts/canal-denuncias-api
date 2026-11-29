# 0072. Ambiente de desenvolvimento em Docker Compose, com Vault persistente

- **Status:** decidido (D72); atalhos `npm run dev:*` alterados pela D122; builds em watch pela D124
- **Data:** 2026-11-28

## Contexto

O `docker-compose.yml` sobe a infraestrutura para rodar a API no host e, no perfil `app`, a imagem de produção. Faltava
um ambiente de desenvolvimento todo em containers, com hot reload, que servisse para os testes unitários e e2e e para
os testes manuais com o front.

O Vault desse compose roda `server -dev`, que guarda tudo em memória. Em 2026-11-28, um `docker compose up` recriou o
container do Vault, o `init-transit.sh` criou KEKs novas e todos os campos cifrados do banco de dev (entre eles os
segredos do autenticador da equipe) ficaram impossíveis de abrir. Pela envelope encryption (princípio III), perder a
KEK é perder o dado: o banco de dev precisava ser jogado fora.

## Decisão

1. **Arquivo e projeto próprios:** `docker-compose.dev.yml` com `name: canal-denuncias-dev`, não um override do
   `docker-compose.yml`. Um override herdaria o Vault `-dev`, o volume `canal-denuncias_pgdata` e o perfil `app` da
   imagem de produção, e qualquer mudança no arquivo base mudaria o ambiente de dev junto. Com projeto próprio, os
   volumes (`canal-denuncias-dev_*`) e a rede (`canal-denuncias-dev`) não se misturam com os do stack antigo, que fica
   intocado, assim como o CI. As portas no host são as mesmas (o `.env` e os testes no host funcionam contra
   qualquer um dos dois), então só um stack roda por vez.
2. **API em watch:** imagem só de dev (`docker/dev/Dockerfile`, `node:26.13.1-alpine` e npm 11.20.0, iguais ao
   `.tool-versions`), repositório por bind mount, `node_modules` num volume do container instalado pelo entrypoint
   quando o `package-lock.json` muda (com lock, porque `api` e `tools` dividem o volume). O `dist/` é o do host: o Nest
   apaga o diretório de saída a cada build, e um volume montado nele não pode ser apagado.
   Pela D124, a API e o identity-worker não usam mais esse `dist/`: cada um compila na camada do próprio container,
   porque cada `npm run build` do `tools` (e cada build da API, no caso do worker) apagava o `dist/` debaixo deles. O
   `dist/` do host fica para o `tools` e o `migrate`.
3. **Ferramentas no container `tools`** (perfil `tools`, só com `run`): testes, lint, typecheck, migrations e CLI,
   com o mesmo ambiente dos testes no host (token `dev-root-token`, `TEST_ADMIN_DATABASE_URL`). A API usa o AppRole de
   dev. Os scripts `npm run dev:*` do início foram removidos pela D122: os comandos vão pelo `docker compose`, e o host
   não precisa de Node.
4. **Vault de dev persistente:** modo servidor com storage em arquivo no volume `vault-data`. O `vault-init`, só na
   primeira vez, faz `operator init` com 1 parte e guarda a chave de unseal e o token root inicial no volume
   `vault-keys`. A cada subida ele abre o Vault, garante o token root de id fixo `dev-root-token` (usado pelos testes),
   o Transit, as KEKs que faltarem e os AppRoles com os ids fixos de dev. KEK existente nunca é recriada. O próprio
   container do Vault se abre a cada início com a chave do volume, então sobrevive a restart e a recriação.

## Consequências

- Recriar containers (`up`, `down`/`up`, `--force-recreate`) não perde mais chaves nem dados. `down -v` continua
  apagando tudo de uma vez (banco e chaves juntos, sem dado órfão), e isso fica escrito no README e no `AGENTS.md`.
- Apagar só `vault-data` ou só `vault-keys` deixa o banco de dev ilegível. O `vault-init` recusa seguir quando o Vault
  já foi inicializado e a chave não está no volume, e guarda (não sobrescreve) uma chave órfã.
- A chave de unseal em disco, ao lado do Vault, é aceitável só em desenvolvimento. Produção segue
  `docs/deploy/vault/README.md` (várias partes de Shamir, TLS, nada de chave junto do Vault).
- Os testes de rotação giram a `report-kek` do Vault de dev, que acumula versões. Nada de `min_decryption_version`
  nem apagar chave: o que foi cifrado antes continua abrindo.
- O stack antigo e o de dev não rodam juntos (mesmas portas).

## Alternativas consideradas

- **Override do `docker-compose.yml`:** descartado pelos motivos do item 1.
- **Manter o `server -dev` com um volume:** o modo dev não usa storage persistente; recriar o container sempre perde
  as chaves.
- **Abrir o Vault só pelo `vault-init`:** um `docker restart` do Vault o deixaria selado até o próximo `up`. Por isso
  o container também se abre sozinho.
- **Portas diferentes no stack de dev:** permitiria os dois stacks juntos, mas o front e o `.env` esperam a API em
  `localhost:3000` e os serviços nas portas padrão.
