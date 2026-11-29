# Quickstart: validação da feature 018

Todos os comandos rodam num shell sem Node no `PATH`, para provar que o host não usa Node:

```bash
env -i HOME=$HOME PATH=/usr/local/bin:/usr/bin:/bin bash -c 'command -v node npm npx || echo sem-node; <comando>'
```

1. `grep -c docker package.json` devolve 0 para a seção de scripts (só o README e o compose falam de Docker).
2. Instalação: `docker compose -f docker-compose.dev.yml run --rm --no-deps tools npm ci` termina com sucesso, grava
   `core.hooksPath=.husky/_` e, num `run` seguinte, o entrypoint não reinstala.
3. Subida: `docker compose -f docker-compose.dev.yml up -d --build --wait --wait-timeout 600` termina com a API e o
   identity-worker `healthy`.
4. Qualidade: `format:check`, `lint`, `typecheck`, `build` e `openapi:export` (sem diferença em `openapi/`) pelo `tools`.
5. Testes: `npm test`, `npm run test:e2e` (com a trava do e2e) e `npm run test:timing` pelo `tools`.
6. Migrations: `npm run migration:run` pelo `tools` (sem migration pendente: "No migrations are pending").
7. `create-admin`: `script -qc '<comando do README>' /dev/null` mostra o prompt da senha; interromper sem criar.
8. Hooks, num clone temporário com as mudanças: commit com mensagem `mensagem invalida` é recusado; commit `test: x` com um
   `.ts` mal formatado entra formatado.
9. No fim: `docker compose -f docker-compose.dev.yml ps` com API e identity-worker `healthy`.
