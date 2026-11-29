# Quickstart: validação da feature 019

Todos os comandos na raiz do repositório, num shell sem Node no `PATH`
(`env -i HOME=$HOME PATH=/usr/local/bin:/usr/bin:/bin bash -c '...'`). Prefixo:
`DC="docker compose -f docker-compose.dev.yml"`.

## 1. Subir com o worker novo

```bash
$DC up -d --wait
$DC ps identity-worker     # healthy
$DC logs --tail=20 identity-worker   # "Found 0 errors" e "identity-worker no ar"
```

## 2. Envio identificado (prova de cada cenário)

```bash
cat=$(curl -s localhost:3000/api/public/v1/categories | jq -r '.items[0].code')   # ajustar ao formato da resposta
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:3000/api/public/v1/reports \
  -H 'content-type: application/json' \
  -d "{\"categoryCode\":\"$cat\",\"description\":\"<100+ caracteres>\",\"identity\":{\"name\":\"Teste\"}}"   # 201
```

## 3. Cenários (3 vezes cada)

1. `$DC restart api identity-worker`, esperar os dois saudáveis, conferir o worker e o envio.
2. `$DC run --rm --no-deps tools npm run build` (e variar com `migration:run`/`openapi:export`), conferir o worker
   durante e depois, e o envio.
3. Mudar um arquivo em `src/` (inclusive um usado pelo worker), esperar a recompilação, conferir o worker e o envio;
   desfazer a mudança.

## 4. Teste intermitente

```bash
for i in $(seq 1 10); do $DC run --rm tools npx vitest run --config vitest.config.e2e.ts \
  test/attachments/reporter-download.e2e-spec.ts || break; done
```

## 5. Checagens

`format:check`, `lint`, `typecheck`, `npm test`, `npm run test:e2e`, `npm run test:timing`, `build`, cada um em
separado pelo `tools`. `git diff --stat Dockerfile docker-compose.yml` vazio.
