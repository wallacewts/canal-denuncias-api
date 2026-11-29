# Feature Specification: Identity-worker estável no dev e teste de horário sem falso positivo

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-29

**Status**: Approved (pedido do usuário em 2026-11-29, com as opções de correção a avaliar e o critério de prova)

**Input**: User description: "Corrigir dois problemas. (1) O identity-worker de dev cai: roda `node --watch` sobre
`/app/dist/identity-worker/main.js`, num `dist/` compartilhado com a API (`nest start --watch`) e com o `tools`
(`migration:run`, `dev-cli`, `openapi:export` fazem `npm run build`); quando um deles recompila, o Nest apaga o diretório
de saída, o worker reinicia no meio, não acha o `main.js`, fica parado e o healthcheck marca `unhealthy`; a API responde
503 `IDENTITY_SERVICE_UNAVAILABLE` no envio identificado. Corrigir de forma robusta, sem mudar a imagem de produção, e
provar com `restart api identity-worker`, build pelo `tools` e mudança em `src/`, 3 vezes cada, com o worker saudável e
um envio identificado com 201. (2) `test/attachments/reporter-download.e2e-spec.ts` usa a regex
`/\d{2}:\d{2}|T\d{2}|Z"/` para provar que a resposta pública não tem horário, e ela casa por acaso com o id público
aleatório em base64url. Corrigir sem olhar os ids, com garantia igual ou mais forte, e procurar o mesmo padrão em outras
suítes."

## Escopo

Duas correções independentes, sem mudança de código da aplicação, de rotas, de schema ou de contrato:

1. **Ambiente de desenvolvimento**: o identity-worker do `docker-compose.dev.yml` deixa de depender da pasta de build que
   a API e o `tools` apagam e recriam; a API em watch, que tinha o mesmo problema com os builds do `tools` (achado na
   validação), também passa a ter a própria saída.
2. **Testes de privacidade das rotas públicas**: a checagem de "nenhum horário na resposta" deixa de olhar os ids
   opacos, nas suítes de anexos, mensagens e acompanhamento.

**O que já existe e não é reespecificado**: o isolamento do identity-worker (D101, D105: AppRole, perfil de banco,
canal TLS, sem porta publicada, repositório só para leitura), a regra das datas para o denunciante (D69,
`toReporterDate`), os ids públicos opacos (D87, D98), os comandos pelo container (D122) e a subida com um comando (D123).

**Fora do escopo**: a imagem de produção (`Dockerfile`) e o `docker-compose.yml`, que continuam iguais; o CI; o `tools`
e o `migrate`, que continuam usando o `dist/` do host; o identity-worker que os testes sobem em processo.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Identity-worker de dev sempre de pé (Priority: P1)

Quem desenvolve trabalha com o stack de dev no ar: muda código, reinicia a API, roda migrations, a CLI ou o export do
contrato. Em nenhum desses momentos o identity-worker pode cair e deixar o envio identificado em 503.

**Why this priority**: hoje acontece várias vezes por dia e exige intervenção manual; o envio identificado é um fluxo
central da API.

**Independent Test**: com o stack no ar, repetir cada cenário (reinício da API e do worker, build pelo `tools`, mudança
em `src/`) três vezes e conferir, depois de cada um, o worker saudável e um envio identificado com 201.

**Acceptance Scenarios**:

1. **Given** o stack de dev no ar, **When** a pessoa reinicia a API e o identity-worker juntos, **Then** o worker volta
   saudável sozinho e o envio identificado responde 201.
2. **Given** o stack de dev no ar, **When** a pessoa roda um comando que compila pelo `tools` (migrations, CLI, export do
   contrato, build), **Then** o worker continua saudável o tempo todo e o envio identificado responde 201.
3. **Given** o stack de dev no ar, **When** a pessoa muda um arquivo em `src/`, **Then** a API recompila, o worker
   continua (ou volta) saudável sem intervenção e o envio identificado responde 201.
4. **Given** uma mudança em código usado pelo worker, **When** a pessoa salva o arquivo, **Then** o worker passa a rodar
   a versão nova sem intervenção (hot reload continua).

---

### User Story 2 - Teste de "sem horário" que não falha por acaso (Priority: P1)

Quem roda a suíte e2e não pode ver uma falha aleatória porque um id opaco, gerado por HMAC, contém por acaso uma
sequência parecida com horário; e a prova de que a resposta pública não traz horário continua valendo.

**Why this priority**: um teste intermitente mina a confiança na suíte e esconde regressões reais.

**Independent Test**: rodar a suíte de anexos do denunciante 10 vezes seguidas sem falha; e conferir que a nova checagem
falha quando a resposta traz um horário (em campo de data ou em qualquer outro campo que não seja id).

**Acceptance Scenarios**:

1. **Given** uma resposta pública com ids opacos quaisquer, **When** a checagem de horário roda, **Then** ela não olha o
   conteúdo dos ids (só confere que estão no formato opaco esperado).
2. **Given** um campo de data da resposta, **When** a checagem roda, **Then** o valor precisa ser exatamente `AAAA-MM-DD`
   (ou nulo, onde o contrato permite).
3. **Given** qualquer outro valor de texto ou número da resposta, **When** contém algo com cara de horário, fuso ou
   instante (`hh:mm`, `T` seguido de hora, `Z` de UTC, deslocamento de fuso, marca de tempo numérica), **Then** a checagem
   falha.

---

### Edge Cases

- Compilação com erro de tipo no meio do trabalho: o worker continua rodando a última versão boa (não cai).
- Reinício só do worker, só da API ou dos dois juntos, em qualquer ordem.
- Build pelo `tools` enquanto a API também recompila (dois processos apagando o `dist/` compartilhado).
- Primeira subida num clone limpo, sem `dist/` no host: o worker sobe sozinho.
- `package-lock.json` mudou: o worker usa as dependências já instaladas pelo entrypoint antes de subir.
- Id opaco terminado em `Z`, com `T` seguido de dois dígitos, ou com `-` seguido de quatro dígitos.
- Campo de data nulo (ex.: prazo de resposta fora de `AWAITING_REPORTER`).

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: No ambiente de dev, o identity-worker NÃO DEVE executar arquivos de uma pasta de build que outro processo
  (API em watch, `tools`) apague ou recrie.
- **FR-001a**: Pelo mesmo motivo, a API em watch NÃO DEVE executar arquivos do `dist/` do host, que os comandos do
  `tools` e o `migrate` apagam e recriam (achado na validação: o build pelo `tools` derrubava também a API, com o mesmo
  `Cannot find module`, e o envio identificado falhava por ela).
- **FR-002**: O identity-worker de dev DEVE recompilar e reiniciar sozinho quando o código que ele usa mudar, e só depois
  de uma compilação completa e sem erro.
- **FR-003**: O identity-worker de dev DEVE manter o isolamento atual: repositório só para leitura, dependências só para
  leitura, sem porta publicada, sem credencial da API, sem o `.env` do host.
- **FR-004**: A imagem de produção e o `docker-compose.yml` NÃO DEVEM mudar de comportamento (nenhuma mudança nesses
  arquivos).
- **FR-005**: A subida continua com um comando (`up -d --wait`), sem passo manual, e o worker não depende mais da saúde da
  API para subir.
- **FR-006**: A checagem de "sem horário" das respostas públicas DEVE conferir cada campo de data pelo formato exato
  `AAAA-MM-DD` (ou nulo onde o contrato permite), conferir os ids só pelo formato opaco e procurar padrões de horário,
  fuso e instante em todos os demais valores, incluindo números.
- **FR-007**: A checagem DEVE ser única e compartilhada pelas suítes de anexos, mensagens e acompanhamento do
  denunciante, e cada suíte declara quais campos são datas e quais são ids.
- **FR-008**: A checagem DEVE ter teste próprio que prova que ela falha com horário em campo de data, com horário em
  outro campo e com campo de data fora do formato, e que não falha por causa do conteúdo de um id.
- **FR-009**: README e `AGENTS.md` DEVEM descrever o novo funcionamento do worker no dev; a decisão entra no ADR como
  D124.

### Key Entities

N/A (nenhum dado novo).

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: Cada cenário (reinício de API e worker, build pelo `tools`, mudança em `src/`) repetido 3 vezes termina com
  o worker saudável e um envio identificado com 201, sem intervenção manual.
- **SC-002**: A suíte `test/attachments/reporter-download.e2e-spec.ts` passa 10 vezes seguidas.
- **SC-003**: A checagem nova falha nos 3 casos negativos do FR-008 e passa com ids que casariam com a regex antiga.
- **SC-004**: Formatação, lint, typecheck, unitários, e2e completo, timing e build passam no container.
- **SC-005**: Nenhuma linha muda no `Dockerfile` nem no `docker-compose.yml`.

## Assumptions

- O código do worker em dev pode ser compilado pelo próprio container dele, a partir do mesmo `src/`, com a mesma
  configuração de build usada em produção (a saída fica só dentro do container do worker).
- Rodar o TypeScript direto (sem compilar) não é viável: o Nest depende de metadados de decorators, que a remoção de
  tipos nativa do Node não gera, e um carregador de terceiros seria dependência nova.
- O tempo de subida do worker cresce poucos segundos (compilação só do código que ele importa).
