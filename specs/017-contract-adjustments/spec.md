# Feature Specification: Ajustes de contrato (TRV-13) e medição de memória dos anexos

**Feature Branch**: `main` (nenhuma branch criada: não há hook `before_specify` registrado, como nas features anteriores)

**Created**: 2026-11-28

**Status**: Approved (decisão do usuário em 2026-11-28: o bloqueio por conflito aceita só pessoas ativas com perfil que
lê denúncias; fora disso, 409 com código estável)

**Input**: User description: "Feature pequena que junta ajustes pendentes. (1) TRV-13 (`docs/tarefas/00-transversal.md`):
`Retry-After` declarado no 429 de `POST /auth/sign-in` e `POST /auth/mfa/challenge`; `PUT /settings/:key` com `value`
inteiro no schema e 400 com `code` estável; `POST /categories` com `code` com `minLength` coerente com a regex; 503
(cofre indisponível) documentado nas rotas que cifram: notas, mensagens (`POST /reports/:id/messages` e
`POST /me/messages`) e `access-blocks`; `Retry-After` declarado no 429 de `POST /api/public/v1/me/messages`; o
`POST /reports/:id/access-blocks` passa a aceitar só pessoas ATIVAS com perfil que lê denúncias (Analista, Gestora, DPO);
fora disso, 409 com `code` estável (`BLOCK_TARGET_INVALID`, que já existe), coberto por e2e e registrado no ADR.
(2) Teste de memória dos anexos: `test/attachments/upload-memory.e2e-spec.ts` falha mesmo rodando sozinho (551 MB contra
o teto de 520 MB do SC-006 da feature 013). Investigar se o código mudou depois da 013 ou se a medição é frágil; corrigir
o código ou ajustar o teste de forma justificada, sem afrouxar o teto."

## Escopo

Ajustes pedidos pelo front (features 008 e 010 do backoffice) para o `openapi/*.json` descrever o que a API já faz, uma
regra nova no bloqueio por conflito de interesse e a correção do teste obrigatório de memória do envio de anexos.

**Tarefas do backlog cobertas**: TRV-13 (todos os critérios, mais o `Retry-After` do envio de mensagem do denunciante e
o 503 da autodeclaração de conflito, que cifra o motivo como o bloqueio pela Gestora).

**O que já existe e não é reespecificado**:

- **Limites de tentativas** (features 006 e 012, D57, D90): o 429 de `sign-in`, `mfa/challenge` e `POST /me/messages` já
  envia `Retry-After` em segundos; o do acompanhamento (`POST /tracking/sessions`) já o declara no contrato.
- **Parâmetros do sistema** (feature 008, D65): ordem 404 (chave fora do catálogo) → 403 (habilidade da chave) → valor.
- **Categorias** (feature 008): código no formato `^[A-Z][A-Z0-9_]{1,39}$`, imutável.
- **Cofre de chaves indisponível** (feature 002): 503 genérico, sem código, nada gravado; a transição com justificativa
  já documenta esse 503.
- **Bloqueio por conflito** (feature 011, D85, D93): a lista de quem pode ser bloqueado já mostra só pessoas ativas com
  perfil que lê denúncias; `BLOCK_TARGET_INVALID` já existe para pessoa inexistente.
- **SC-006 da feature 013**: crescimento da memória do processo abaixo de 520 MB com 4 envios simultâneos de JPEG de
  24 MP perto de 10 MB, medido em teste obrigatório.

**Fora do escopo**: mudança de comportamento das rotas além do bloqueio e do código do 400 dos parâmetros; 503 nas
leituras que decifram (notas, mensagens, bloqueios, linha do tempo); `Retry-After` no 429 do envio de anexos; mudança do
teto de 520 MB; telas do front.

## User Scenarios & Testing _(mandatory)_

### User Story 1 - O front lê no contrato a espera do limite de tentativas (Priority: P1)

O backoffice e o portal mostram quanto tempo falta para tentar de novo quando a API responde 429. O contrato publicado
passa a declarar o cabeçalho `Retry-After` (inteiro, segundos) no 429 do login, do desafio do segundo fator e do envio de
mensagem do denunciante.

**Why this priority**: o front já depende do cabeçalho; sem ele no contrato, o cliente gerado não o conhece e o teste de
contrato do front não protege a leitura.

**Independent Test**: ler `openapi/admin.json` e `openapi/public.json` e conferir o cabeçalho no 429 das três rotas;
provocar o 429 e conferir que o cabeçalho chega como inteiro positivo.

**Acceptance Scenarios**:

1. **Given** o contrato publicado, **When** o front lê o 429 de `POST /auth/sign-in` ou `POST /auth/mfa/challenge`,
   **Then** encontra o cabeçalho `Retry-After` do tipo inteiro (mínimo 1), com o código `TOO_MANY_ATTEMPTS`.
2. **Given** o contrato público, **When** o front lê o 429 de `POST /me/messages`, **Then** encontra `Retry-After` do tipo
   inteiro (mínimo 1), com o código `TOO_MANY_MESSAGES`.

---

### User Story 2 - Parâmetros e categorias com validação descrita como é (Priority: P1)

O Administrador e o DPO editam parâmetros e categorias pelo backoffice. O contrato passa a dizer que `value` é inteiro e o
valor fora dos limites passa a vir com código estável; o código da categoria declara o mínimo de 2 caracteres que a regex
já exige.

**Why this priority**: o front valida o campo antes de enviar e mostra o erro no campo certo; hoje o contrato aceita
decimal e o 400 dos limites não tem código para o front distinguir.

**Independent Test**: enviar valor acima do máximo e conferir 400 com o código; enviar decimal e texto e conferir 400 de
validação; ler o contrato e conferir `type: integer` em `value` e `minLength: 2` no código da categoria.

**Acceptance Scenarios**:

1. **Given** uma chave do catálogo e quem pode editá-la, **When** envia valor inteiro fora dos limites, **Then** 400 com
   o código `SETTING_VALUE_OUT_OF_RANGE` e `details` só com o mínimo e o máximo da chave, sem eco do valor, e nada muda.
2. **Given** a mesma chave, **When** envia decimal, texto ou campo a mais, **Then** 400 de validação (lista de problemas
   por campo, sem eco) e nada muda.
3. **Given** o contrato de `POST /categories`, **When** o front lê o campo `code`, **Then** vê `minLength: 2`,
   `maxLength: 40` e a regex; um código de 1 caractere recebe 400 de validação.

---

### User Story 3 - O 503 do cofre de chaves aparece onde a API cifra (Priority: P2)

Quando o cofre de chaves está fora do ar, as rotas que cifram texto com a chave da denúncia respondem 503 genérico sem
gravar nada. O contrato passa a declarar esse 503 nas notas, nas mensagens da equipe e do denunciante e nos bloqueios
por conflito (pela Gestora e autodeclarado).

**Why this priority**: o front trata o 503 como "tente em instantes"; sem ele no contrato, o teste de contrato do front
acusa resposta não documentada.

**Independent Test**: simular o cofre indisponível em cada rota e conferir 503 documentado e no formato de erro da API,
sem nada gravado.

**Acceptance Scenarios**:

1. **Given** o cofre indisponível, **When** a equipe cria nota, envia mensagem, bloqueia alguém ou se autodeclara em
   conflito, **Then** 503 genérico sem código, documentado no contrato da rota, e nenhum registro gravado.
2. **Given** o cofre indisponível, **When** o denunciante envia mensagem, **Then** 503 genérico, e o contrato descreve no
   mesmo 503 as duas causas (credenciais do acompanhamento ou cofre de chaves).

---

### User Story 4 - O bloqueio por conflito só vale para quem lê denúncias (Priority: P1)

A Gestora bloqueia por conflito de interesse só pessoas que poderiam ler a denúncia: ativas e com perfil de Analista,
Gestora ou DPO. Bloquear pessoa desativada ou bloqueada, Administrador ou Auditor sem perfil de leitura passa a ser
recusado com 409 `BLOCK_TARGET_INVALID`, como já acontece com pessoa inexistente.

**Why this priority**: o bloqueio de quem não lê denúncias não protege nada e polui a lista dos bloqueios e a trilha; a
lista de quem pode ser bloqueado (CASE-09) já segue essa regra e a escrita precisa seguir a mesma.

**Independent Test**: tentar bloquear um Administrador, um Auditor, uma Analista desativada e uma Analista com situação
bloqueada; conferir 409 `BLOCK_TARGET_INVALID`, nenhuma linha nova e nenhuma trilha de bloqueio; bloquear Analista, DPO e
outra Gestora ativas continua 201.

**Acceptance Scenarios**:

1. **Given** uma denúncia no escopo da Gestora, **When** ela bloqueia pessoa inexistente, desativada, com situação
   bloqueada ou sem perfil que lê denúncias (só Administrador ou só Auditor), **Then** 409 `BLOCK_TARGET_INVALID`, sem
   linha em `report_access_blocks`, sem `REPORT_ACCESS_BLOCKED` e sem mexer na atribuição.
2. **Given** uma pessoa com Administrador e Analista ao mesmo tempo, ativa, **When** a Gestora a bloqueia, **Then** 201
   (o perfil de Analista lê denúncias).
3. **Given** um bloqueio já existente de pessoa que depois foi desativada, **When** a Gestora o encerra, **Then** o
   desbloqueio continua funcionando (a regra vale só para bloqueios novos).
4. **Given** a ordem das recusas, **When** a pessoa é válida e já está bloqueada, **Then** 409 `ALREADY_BLOCKED`, como
   antes.

---

### User Story 5 - O teste obrigatório de memória dos anexos é confiável (Priority: P1)

O teste que comprova o SC-006 da feature 013 mede o crescimento da memória durante 4 envios simultâneos de imagens de
24 MP. Ele passa a medir a memória do envio de forma estável, sem contar a memória que o próprio teste ocupa, mantendo o
teto de 520 MB.

**Why this priority**: o teste falha de forma intermitente (551 MB numa execução isolada); um teste obrigatório instável
ou é ignorado ou bloqueia o CI sem motivo real.

**Independent Test**: rodar o teste isolado várias vezes e conferir que passa sempre, com folga registrada, e com o teto
inalterado.

**Acceptance Scenarios**:

1. **Given** o código do envio de anexos, **When** comparado com o da entrega da feature 013, **Then** a investigação
   registra se houve mudança que explique o aumento.
2. **Given** o teste ajustado, **When** roda isolado 5 vezes seguidas, **Then** passa nas 5 com o teto de 520 MB.
3. **Given** a medição, **When** há memória do próprio teste no processo (antivírus falso, cliente HTTP), **Then** ela não
   cresce com cópias inteiras dos arquivos que não existem no processo da API.

### Edge Cases

- Parâmetro com valor decimal para chave fora do catálogo: 400 de validação (o tipo é conferido antes da chave). Valor
  inteiro para chave fora do catálogo continua 404, e sem a habilidade continua 403.
- Pessoa com situação bloqueada (`BLOCKED`, por tentativas) não é ativa: recusada no bloqueio por conflito.
- Pessoa que se autodeclara em conflito é sempre ativa e lê a denúncia (a rota exige `reports.read`): a regra nova não a
  afeta.
- A Gestora que bloqueia a si mesma continua com 204.
- `Retry-After` é sempre inteiro positivo nas três rotas (o limite arredonda para cima).

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: O contrato DEVE declarar o cabeçalho `Retry-After` (inteiro, mínimo 1, segundos) no 429 de
  `POST /api/admin/v1/auth/sign-in`, `POST /api/admin/v1/auth/mfa/challenge` e `POST /api/public/v1/me/messages`, sem
  mudar os códigos (`TOO_MANY_ATTEMPTS`, `TOO_MANY_MESSAGES`).
- **FR-002**: `PUT /api/admin/v1/settings/:key` DEVE declarar `value` como inteiro no schema de entrada. Decimal, texto ou
  campo a mais → 400 de validação, sem eco.
- **FR-003**: Valor inteiro fora dos limites da chave DEVE responder 400 com o código `SETTING_VALUE_OUT_OF_RANGE` e
  `details` `{ min, max }` da chave, sem o valor recebido; a ordem 404 → 403 → limites continua para valores inteiros.
- **FR-004**: `POST /api/admin/v1/categories` DEVE declarar `code` com `minLength` 2 (coerente com a regex), mantendo
  `maxLength` 40 e a regex.
- **FR-005**: O contrato DEVE declarar 503 (cofre de chaves indisponível, genérico, sem código, nada gravado) em
  `POST /reports/:id/notes`, `POST /reports/:id/messages`, `POST /reports/:id/access-blocks`,
  `POST /reports/:id/access-blocks/me` e `POST /api/public/v1/me/messages` (neste, no mesmo 503 das credenciais do
  acompanhamento).
- **FR-006**: `POST /reports/:id/access-blocks` DEVE aceitar só pessoa existente, com situação `ACTIVE` e com ao menos um
  perfil que lê denúncias pelo catálogo de habilidades (`reports.read`: Analista, Gestora, DPO). Fora disso, 409
  `BLOCK_TARGET_INVALID`, sem gravar nada. A conferência roda na transação, com a denúncia travada, antes da do bloqueio
  ativo.
- **FR-007**: O desbloqueio, a lista dos bloqueios e a autodeclaração NÃO DEVEM mudar de comportamento.
- **FR-008**: A decisão do FR-006 DEVE ser registrada no ADR e no contrato da gestão do caso.
- **FR-009**: O teste obrigatório de memória do envio DEVE continuar medindo o crescimento da memória do processo durante
  4 envios simultâneos de JPEG de 24 MP perto de 10 MB, com teto de 520 MB, a partir de uma base medida depois de uma
  coleta de lixo efetiva, e sem que o antivírus falso do teste guarde cópias inteiras dos arquivos.
- **FR-010**: A investigação da memória (o que mudou desde a 013, medições, causa) e o método da medição DEVEM ficar
  registrados na pesquisa da feature e no ADR.
- **FR-011**: `npm run openapi:export` DEVE refletir FR-001 a FR-005, e os testes de contrato DEVEM conferir as respostas
  reais contra o contrato publicado.

### Key Entities

- Nenhuma entidade nova. Usa `users` (situação e perfis), `report_access_blocks` e `settings`, sem mudança de schema.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: As 3 rotas com limite de tentativas citadas declaram `Retry-After` inteiro no 429 do contrato publicado.
- **SC-002**: 100% das recusas de valor fora dos limites dos parâmetros trazem o código estável; nenhuma ecoa o valor.
- **SC-003**: As 5 rotas de escrita que cifram com a chave da denúncia citadas têm 503 documentado, e o teste de contrato
  confere a resposta real de cada uma.
- **SC-004**: 0 bloqueios novos de pessoa inativa ou sem perfil de leitura de denúncias, coberto por e2e para os 5 casos
  (inexistente, desativada, situação bloqueada, só Administrador, só Auditor).
- **SC-005**: O teste de memória passa em 5 execuções isoladas seguidas com o teto de 520 MB inalterado.

## Assumptions

- O código `SETTING_VALUE_OUT_OF_RANGE` é novo e o front ainda não depende do 400 sem código.
- O tipo do valor (inteiro) ser conferido antes da chave e da habilidade não revela nada: é só o formato do corpo, igual
  para toda chave.
- `BLOCK_TARGET_INVALID` continua um código só para os motivos de recusa da pessoa: a lista de quem pode ser bloqueado já
  orienta o front, e distinguir o motivo diria a situação de uma pessoa sem necessidade.
