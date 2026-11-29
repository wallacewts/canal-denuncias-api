# Research: Identity-worker estável no dev e teste de horário sem falso positivo

## R1. Causa da queda do identity-worker de dev

**Achado**: o `nest-cli.json` tem `deleteOutDir: true`. Toda compilação pelo Nest (o `nest start --watch` da API, a cada
início e a cada mudança, e o `npm run build` do `tools`, chamado por `migration:*`, `dev-cli` e `openapi:export`) apaga
`/app/dist` e o recria. O worker roda `node --watch --watch-path=/app/dist /app/dist/identity-worker/main.js` sobre esse
mesmo `dist/` (bind mount do repositório). Qualquer evento no `dist/` reinicia o worker; se o reinício cai entre a
remoção e a escrita do `main.js` (ou de um módulo que ele importa), o Node sai com `Cannot find module` e o `--watch`
fica em "Waiting for file changes before restarting". O processo continua vivo, então o `restart: unless-stopped` não
age, e o healthcheck (porta 8443) marca `unhealthy`. A recuperação depende de um novo evento no `dist/` chegar por sorte
(reproduzido em 2026-11-29: `restart api identity-worker` → "Failed running ... Waiting for file changes", recuperado só
porque o build da API ainda escreveu um arquivo depois).

## R2. Opções avaliadas

| Opção                                                                                                  | Avaliação                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Worker compila sozinho, saída só dentro do container dele (`nest start --watch` com config própria) | **Escolhida.** Nenhum outro processo enxerga ou apaga a pasta. O Nest só reinicia o processo depois de uma compilação completa e sem erro; com erro de tipo, mantém a versão anterior rodando. Usa a mesma CLI e o mesmo `tsconfig.build.json` da produção. |
| B. `tools` compila em outra pasta                                                                      | Resolve só metade: a API em watch continua apagando o `dist/` que o worker usa (a cada mudança em `src/` e a cada reinício da API).                                                                                                                         |
| C. Watcher tolerante (laço que espera o `main.js` voltar e reinicia)                                   | Continua correndo contra a escrita: o `main.js` pode voltar antes dos módulos que ele importa, ou um arquivo pode ser lido pela metade. Seria um script novo para manter, e o `dist/` compartilhado continua com dois escritores.                           |
| D. Worker direto do TypeScript                                                                         | A remoção de tipos nativa do Node 26 não gera os metadados de decorators (`emitDecoratorMetadata`) de que a injeção do Nest depende; exigiria um carregador de terceiros (`tsx`, `@swc-node`), dependência nova sem necessidade (princípio IX).             |

## R3. Onde fica a saída do worker

**Decisão**: o worker monta só o que precisa para compilar, cada item só para leitura: `src/`, `package.json`,
`nest-cli.json`, `tsconfig.json`, `tsconfig.build.json`, o novo `tsconfig.identity-worker.json` e o volume
`node_modules`. O `/app` do container vem da imagem de dev (dono `node`), então `dist/` e o `.tsbuildinfo` do worker são
escritos na camada do container, fora do repositório e fora de qualquer volume.

**Por que não uma pasta própria no repositório ou num volume**: a saída precisa ficar sob `/app` (o Node resolve
`node_modules` subindo a partir do arquivo, e o `"type": "module"` vem do `package.json` mais próximo); uma pasta no
repositório exigiria montar o repositório com escrita no worker (perde o "só leitura"), e um volume ou `tmpfs` como pasta
de saída quebra o `deleteOutDir` (não se apaga um ponto de montagem) e exige o ponto de montagem existir no host.

**Alternativas rejeitadas**: montar o repositório inteiro só para leitura e um `tmpfs` em `/app/dist` (o `.tsbuildinfo`
iria para a raiz só de leitura, o `deleteOutDir` falharia no ponto de montagem e o `dist/` precisaria existir no host).

**Efeito colateral aceito**: arquivo montado sozinho (os `tsconfig*.json`, `package.json`, `nest-cli.json`) não acompanha
editor que salva trocando o arquivo; mudou um deles, `up -d --force-recreate identity-worker`. São arquivos que quase
nunca mudam; o `src/` é diretório e acompanha tudo.

## R4. O que o worker compila

**Decisão**: `tsconfig.identity-worker.json` estende o `tsconfig.build.json` e inclui só `src/identity-worker/main.ts`;
o `tsc` segue os imports, então compila só o grafo do worker (38 arquivos em cerca de 3 s, medido) e o watch reage só a
mudanças nesse grafo. A saída mantém o layout da produção (`dist/identity-worker/main.js`, `rootDir` `src`). A produção
continua compilando tudo pelo `nest build` com o `tsconfig.build.json` (sem mudança).

**Comando**: `node node_modules/@nestjs/cli/bin/nest.js start --watch -p tsconfig.identity-worker.json --entryFile
identity-worker/main`, direto como entrypoint (sem o entrypoint de dev, que instalaria dependências: o worker só lê o
volume `node_modules`, já instalado pelo `migrate`).

## R5. Dependência de subida do worker

**Decisão**: o worker passa a depender de `migrate` (concluído: dependências instaladas e schema em dia),
`vault-init` (AppRole do worker) e `identity-tls-init`, não mais da API saudável. A dependência da API existia só para o
`dist/` estar pronto. A API fala com o worker sob demanda (503 enquanto ele não responde), então a ordem entre os dois
não importa. `start_period` do healthcheck do worker sobe para 120 s, como o da API (a compilação acontece na subida).

**Risco conhecido (igual ao de antes)**: se o worker falhar ao iniciar por causa de outro serviço (Vault ou Postgres fora
do ar), o `nest start --watch` espera mudança de arquivo, como o `node --watch` esperava. Não é o problema desta feature
e o `up --wait` acusa o `unhealthy`.

## R6. Causa do teste intermitente

**Achado**: `expect(JSON.stringify(res.body)).not.toMatch(/\d{2}:\d{2}|T\d{2}|Z"/)` em
`test/attachments/reporter-download.e2e-spec.ts` olha o corpo inteiro, ids opacos incluídos. Os ids públicos são 16
bytes de HMAC em base64url (22 caracteres de `[A-Za-z0-9_-]`): `T` seguido de dois dígitos aparece em algum id com
probabilidade perto de 0,8% por id, e um id terminado em `Z` (seguido da aspa no JSON) em 1/64 por id. Com 4 ids por
resposta, a suíte falha em alguns por cento das execuções.

**Outras suítes**:

- `test/messages/reporter-read.e2e-spec.ts`: `/[+-]\d{2}:?\d{2}"/` casa com id terminado em `-` e quatro dígitos, e
  `/\dZ"/` com id terminado em dígito e `Z` (cerca de 0,25% por id; até 8 ids por execução). Frágil.
- `test/public-tracking/report.e2e-spec.ts`: `/T\d{2}:\d{2}|Z"|[+-]\d{2}:\d{2}"/`; a resposta não tem ids, mas o `Z"`
  casaria com qualquer texto terminado em `Z`, e o código da categoria do teste é aleatório (hoje termina em hexadecimal,
  então não casa por sorte de formato). Frágil por construção; trocado pela mesma checagem.
- Demais `not.toMatch` das suítes procuram palavras fixas (`XQZ`, nomes de campos), sem relação com ids aleatórios.

## R7. Nova checagem

**Decisão**: `test/support/reporter-dates.ts` com `reporterTimeLeaks(body, { dates, ids })` (lista de problemas) e
`expectNoTimeOfDay(body, shape)`. Percorre o JSON inteiro:

- chave em `dates`: valor `null` ou exatamente `^\d{4}-\d{2}-\d{2}$`;
- chave em `ids`: valor `null` ou exatamente o formato opaco `^[A-Za-z0-9_-]{22}$` (conteúdo não inspecionado);
- qualquer outra chave com nome de instante (`...At`, `...Time`, `timestamp`): problema;
- qualquer outro texto: sem `\d:\d\d` (hora), `\dT\d` (data e hora ISO), dígito seguido de `Z` no fim de palavra (UTC) e
  deslocamento de fuso no fim (`[+-]hh:mm` ou `[+-]hhmm`);
- qualquer número: menor que 10⁹ (marca de tempo em segundos ou milissegundos não passa).

Mais forte que a regex antiga: confere o formato exato das datas, pega horário escondido em qualquer campo (inclusive
número e nome de chave) e não depende do acaso dos ids. O código da categoria do teste de acompanhamento passa a ser fixo
e sem dígitos, para a busca de padrões não depender de valor aleatório. Teste unitário próprio em
`test/support/reporter-dates.spec.ts` (roda no `npm test`).

## R8. A API tinha o mesmo problema (achado na validação)

**Achado**: na primeira rodada do cenário 2, o `npm run migration:run` pelo `tools` apagou o `dist/` do host; o
`nest start --watch` da API detectou a mudança, reiniciou o processo e caiu com `Cannot find module '/app/dist/main'`,
parado em "Waiting for file changes" (o envio respondeu com conexão recusada até um novo evento, 113 s depois). O worker,
já com a correção, ficou de pé o tempo todo (nenhuma sonda falhou).

**Decisão**: a mesma da R3 para a API: monta `src/`, `package.json`, `package-lock.json`, `nest-cli.json`,
`tsconfig.json` e `tsconfig.build.json` só para leitura, o volume `node_modules` com escrita (o entrypoint instala quando o
lock muda; na prática o `migrate`, que sobe antes, já instalou) e compila na camada do container, com o mesmo
`npm run start:dev`. O `dist/` do host fica só para os comandos de uma vez (`tools`, `migrate`), que não ficam em watch.

**Efeitos aceitos**: a API de dev deixa de ler o `.env` do host (o `start:dev` usa `--env-file-if-exists`; o compose já
define todo o ambiente da API, e as chaves que sobram no `.env` de exemplo não são usadas pela API); `npm ci` disparado
pela API (só se o `migrate` não tiver instalado antes) não configura os hooks do git, que o `migrate` e o `tools`
configuram; mudança nos arquivos de configuração montados um a um pede `up -d --force-recreate api identity-worker`.
