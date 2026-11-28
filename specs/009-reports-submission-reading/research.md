# Research: Denúncias — envio anônimo, protocolo e chave, listagem e detalhe

Decisões técnicas da feature 009, conferidas em 2026-11-28 no código das features 001 a 008 (`CryptoModule`,
`AuditService`, `ReportAccessService`, `report-scope.ts`, `paginate()`, `SettingsService`/`computeDeadlines`,
`validation-error.mapper.ts`, `app.setup.ts`, fábricas de teste), no schema inicial (`reports`,
`report_status_history`), no contrato do front (`canal-denuncias-web/specs/002-report-submission-wizard/contracts/mock-api.md`,
`report-submission.types.ts`, `to-submission.ts`, `tools/mock-api/server.mjs`, `normalize-protocol.ts`, BREP-01/02) e
nas respostas do usuário (Q1 = B, Q2 = A, Q3 = A). As decisões novas viram linhas no `docs/adr/README.md` a partir do
próximo número livre (hoje D67), conferido na primeira tarefa. Nenhum ponto depende do usuário.

## R1. Hash argon2id da chave do denunciante

A constituição (princípio I) e a D05 exigem argon2id; a D32 manteve argon2id para a chave (o scrypt é só das senhas
da equipe). Nenhuma biblioteca de argon2 está nas dependências.

**Decision**: usar o argon2id **nativo do Node** (`crypto.argon2`, assíncrono, no pool do libuv), sem dependência nova,
num serviço `AccessKeyHasher` dentro do `CryptoModule` (`src/modules/crypto/access-key-hasher.ts`), reutilizado pela
PUB-01 para verificar.

- Parâmetros (mínimo recomendado pela OWASP para argon2id): `memory` 19.456 KiB (19 MiB), `passes` 2,
  `parallelism` 1, `tagLength` 32 bytes, `nonce` (sal) aleatório de 16 bytes por chave. Sem segredo adicional
  (pepper): a chave tem 140 bits de entropia (R2), força bruta é inviável mesmo com o banco vazado; o argon2id cumpre a
  constituição e protege contra pré-computação.
- Formato gravado: string PHC `$argon2id$v=19$m=19456,t=2,p=1$<sal base64 sem padding>$<hash base64 sem padding>`
  em `access_key_hash`, para que uma mudança futura de parâmetros conviva com hashes antigos (a verificação lê os
  parâmetros da própria string).
- Verificação: recalcula com os parâmetros e o sal da string e compara com `timingSafeEqual`; string malformada ou com
  parâmetros fora da faixa aceita → falso (nunca exceção com o valor). O hash fictício de tempo constante é da PUB-01.
- Entrada: sempre a forma canônica da chave (R2), em UTF-8.
- Medido: ~115 ms por hash na máquina de desenvolvimento (síncrono); dentro da meta de 2 s do envio (SC-006).

**Rationale**: a constituição pede `node:crypto` e o Vault, sem criptografia caseira, e "pacote oficial avaliado antes
de biblioteca de terceiros"; o próprio runtime já oferece argon2id (RFC 9106). Conferido:

- `crypto.argon2`/`argon2Sync` adicionados no Node v24.7.0, sem marcador de estabilidade próprio na documentação do
  Node 26 (herdam o "Stable" do módulo `crypto`), sem `ExperimentalWarning` ao executar.
- Funciona no Node 26.13.1 do projeto (OpenSSL 3.5.4) **e na imagem `node:26-alpine`** usada pelo `Dockerfile`
  (Node 26.13.1, OpenSSL 3.5.9, teste executado em 2026-11-28): nada a compilar, nenhum binário nativo extra, nenhuma
  diferença entre glibc e musl.
- Zero dependência nova: nada para o Trivy, nada de `node-gyp` no build, nenhuma licença a revisar.

**Alternatives considered** (versões conferidas no npm em 2026-11-28; todas MIT):

| Opção                     | Versão atual (publicação)                      | Nativo / prebuild                                                                   | Por que não                                                                                                                     |
| ------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `argon2`                  | 0.45.2 (2026-11-03); 1.0.0-beta.1 (2026-11-24) | addon C (`node-addon-api`, `node-gyp-build`) com prebuilds, inclusive musl          | dependência nativa sem necessidade; a 1.0 ainda é beta e tem menos de duas semanas                                              |
| `@node-rs/argon2`         | 2.2.2 (2026-10-06)                             | Rust/N-API, pacotes opcionais por plataforma (`linux-x64-musl`, `linux-arm64-musl`) | melhor alternativa de terceiros (sem compilação), mas ainda é dependência a mais; fica como plano B se o argon2 nativo regredir |
| `hash-wasm`               | 4.13.0 (2026-11-07)                            | WASM, sem nativo                                                                    | mais lento que o nativo e roda na thread principal (bloqueia o event loop)                                                      |
| scrypt (`PasswordHasher`) | já instalado (D32)                             | —                                                                                   | contraria a constituição e a D05 (o texto antigo do REP-01 foi corrigido)                                                       |

**Plano B registrado**: se uma atualização do Node mudar o status do `crypto.argon2`, trocar pela `@node-rs/argon2`
2.2.2 (versão exata) mantendo o formato PHC, que as duas leem — nenhuma migração de dados.

## R2. Geração do protocolo e da chave

**Decision**: `src/modules/reports/protocol.ts` com funções puras sobre o alfabeto base32 Crockford
`0123456789ABCDEFGHJKMNPQRSTVWXYZ` (32 símbolos, sem I, L, O, U), cada caractere sorteado com `crypto.randomInt(32)`.

- Protocolo: `DV-` + 5 + `-` + 5 caracteres (50 bits, 14 caracteres, cabe em `varchar(16)`). Nada derivado do id, da
  data ou de contador.
- Chave (Q2 = A): 28 caracteres (140 bits), entregue em 7 grupos de 4 com hífen (`XXXX-XXXX-…`, 34 caracteres).
- Forma canônica (entrada do hash, R1): maiúsculas, sem hífens e sem espaços em branco. A PUB-01 aplica a mesma função
  (`canonicalAccessKey`) antes de verificar; mapear I/L → 1 e O → 0 (regra de leitura do Crockford) pode ser
  acrescentado pela PUB-01 sem afetar os hashes já gravados, porque a chave gerada nunca contém essas letras.
- Teste estatístico simples (10.000 amostras): formato, alfabeto, distribuição de cada posição sem símbolo ausente.

**Rationale**: `randomInt` usa o CSPRNG e evita viés de módulo; o protocolo bate com o `normalizeProtocol` do front
(`DV` + 10 alfanuméricos); a chave em grupos de 4 é a que o front já mostra e guarda no comprovante.

**Alternatives considered**: `randomBytes` + codificação base32 (viés e corte de bits a tratar à mão); UUID ou ULID como
protocolo (longo para ditar e, no caso do ULID, revela o horário).

## R3. Ordem do envio, transação e nova tentativa por colisão

**Decision**: `ReportSubmissionService.submit()`:

1. Schema de entrada já validado pelo pipe (R5); procura a categoria ativa pelo código (uma consulta, fora de
   transação). Inativa ou inexistente → 400 com a issue `{ path: 'categoryCode', code: 'invalid_value' }` montada pelo
   `validationExceptionFactory` (mesmo formato do pipe). Nada foi pedido ao Vault.
2. `id = newRecordId()`; monta o `ReportContentV1` (`v: 1`, só os campos presentes; `dataTypes` vazio omitido) e
   confere com o `ReportContentV1Schema`.
3. `DataKeyService.createReportKey()` → `RecordCipher.sealJson()` com `encryptionContext('reports.content_enc', id)`.
4. Gera a chave e o hash (R1, R2) e lê o snapshot de SLA do `SettingsService`; `receivedAt` = relógio injetável
   `REPORTS_CLOCK`; `dueAt = computeDeadlines({ status: RECEIVED, since: receivedAt, settings }).dueAt`.
5. Até 3 tentativas: sorteia o protocolo e abre a transação que insere `reports` (com `received_at` e `due_at`
   explícitos), `report_status_history` (`null → RECEIVED`, `REPORTER`, mesmo instante) e `REPORT_CREATED` pelo
   `AuditService.record(…, manager)`. Violação de unicidade **da constraint do protocolo** (código 23505 com o nome da
   constraint) → nova tentativa com outro protocolo, reaproveitando cifra, chave e hash (a AAD depende do id, não do
   protocolo). A terceira colisão responde 409 com `DomainConflictError` de código `PROTOCOL_UNAVAILABLE` (D56,
   constituição VI) sem gravar nada; qualquer outro erro sobe para o filtro global sem gravar nada.
6. Responde `{ protocol, accessKey, receivedOn }` (R4).

**Rationale**: cumpre a regra "Vault antes da transação" e a atomicidade (FR-007, FR-008); o `received_at` vindo da
aplicação deixa `due_at` coerente com ele numa única escrita (sem `UPDATE` depois) e permite testar fuso e prazo com
relógio controlado.

**Alternatives considered**: `received_at` pelo `DEFAULT now()` do banco + `UPDATE` do prazo (duas escritas, ler e
depois gravar); gerar o protocolo por sequência embaralhada (previsível para quem conhece o algoritmo).

## R4. Data `receivedOn` no fuso do denunciante

**Decision** (Q3 = A): `src/common/time/reporter-date.ts` com `REPORTER_TIME_ZONE = 'America/Sao_Paulo'` e
`toReporterDate(instant): 'AAAA-MM-DD'` por `Intl.DateTimeFormat('en-CA', { timeZone })`. Usado aqui no `receivedOn` e,
depois, pelas datas da PUB e das exportações. No banco tudo continua `timestamptz` exato.

**Rationale**: o Node oficial (inclusive `node:26-alpine`) tem ICU completo — conferido: `2026-11-29T01:30Z` →
`2026-11-28`; o fuso é regra de produto, não configuração de ambiente (uma empresa, D02).

**Alternatives considered**: UTC (data errada à noite); variável de ambiente (configuração a mais sem caso de uso).

## R5. Schema de entrada do envio

**Decision**: `src/modules/reports/report-submission.schema.ts`, `strictObject` com:

- `reporterType`: `z.enum(ReporterType)`; `categoryCode`: regex do código de categoria (`^[A-Z][A-Z0-9_]{1,39}$`).
- `description`: `text({ min: 100, max: 10_000 })` + `refine` "não só espaços" (mensagem fixa).
- `location`, `affectedSystems`, `howKnown`, `evidenceNotes`: `text({ min: 1, max: 2_000 })` + "não só espaços",
  opcionais.
- `occurredOn`: regex do `ReportContentV1` + `refine` de data de calendário real (dia existe no mês); sem regra de
  futuro (fica no front).
- `dataTypes`: `z.array(z.enum(REPORT_DATA_TYPES))`, sem repetição (reutiliza a regra do conteúdo); vazio aceito.
- `involved`: até 20 `strictObject({ name, role })` com `text({ min: 1, max: 200 })` + "não só espaços", e `refine`
  "ao menos um dos dois" (Q1 = B; o `ReportContentV1Schema` já usa 200 e não muda).
- Textos guardados como recebidos (sem aparar), igual ao front.

Erros saem pelo pipe global (`{ path, code, message }`, sem valores). O front não depende dos códigos de cada issue
(conferido: nenhuma referência a `invalid_length`/`too_small` fora de testes no portal).

**Rationale**: reaproveita os helpers obrigatórios (`strictObject`, `text`) e o enum de tipos de dado do conteúdo, de
modo que entrada e armazenamento não divergem.

## R6. Limite do corpo JSON

O Express usa 100 kB por padrão. O maior envio válido tem 26.000 unidades de texto (10.000 + 4 × 2.000 + 20 × 400);
em JSON, um caractere fora do ASCII ocupa até 3 bytes e um caractere de controle escapado até 6 bytes (pior caso
≈ 156 kB). Só com acentos e emojis o maior envio fica em ≈ 78 kB; o que passa de 100 kB são textos colados com
caracteres de controle (escapados como `\u00XX`), que o zod aceita. Um envio válido assim receberia 413 (medido na
implementação: `test/reports/body-limit.e2e-spec.ts`).

**Decision**: `app.useBodyParser('json', { limit: '256kb' })` em `src/app.setup.ts` (vale para todo o app; todo texto
de entrada já tem limite pelo zod). Teste e2e com o maior corpo válido em caracteres de 3 bytes.

**Alternatives considered**: limite só na rota (o body parser global roda antes do roteamento; exigiria middleware
próprio); manter 100 kB (recusaria denúncias válidas).

## R7. Caixa: ordem, filtros e cursor

`paginate()` (TRV-08) ordena só por `id`. O REP-03 pede vencidas primeiro e depois por prazo.

**Decision**: ordem `due_at ASC NULLS LAST, id ASC` — equivale a "vencidas primeiro" porque as vencidas são exatamente
as de menor `due_at` (< agora), e as sem prazo (aguardando o denunciante, encerradas) vão para o fim. Cursor por
keyset composto em `src/common/pagination/cursor-due.ts` (`paginateByDue`): cursor opaco em base64url com o `due_at`
exato em microssegundos (lido do banco como inteiro, para não perder precisão no `Date` do JS) ou o marcador "sem
prazo", mais o id; validação estrita (malformado → 400, como o cursor atual).

- Consulta: `scopeReportsFor(user, qb)` primeiro, depois os filtros (`status`, `category_id`, `priority`,
  `assigned_to_id` = id de quem pede para `me` ou o id informado, `overdue`: `due_at < :now` ou
  `due_at IS NULL OR due_at >= :now`, com `:now` do `REPORTS_CLOCK`), depois o keyset e `LIMIT limit + 1`.
- Colunas: só metadados; `JOIN` em `categories` (código e nome) e `LEFT JOIN` em `users` (nome do responsável). Nunca
  `content_enc`, `wrapped_dek` nem `access_key_hash` (já fora do `select` padrão; teste confere).
- `overdue` no item: calculado com o mesmo `:now`.
- Índice novo `(due_at, id)` para a ordem padrão (migration de R8).
- Trilha: `REPORT_LIST_VIEWED` pelo `AuditService.record()` depois da consulta, com `filters` e `count`. O schema de
  metadata ganha `priority`, `overdue` e `assignedToMe` (booleano para `me`; `assignedToId` para id explícito) — só
  enums, ids e booleanos.

**Rationale**: keyset sem OFFSET, estável, um único `ORDER BY` simples; o mesmo `:now` evita item marcado vencido sem
estar no filtro.

**Alternatives considered**: `ORDER BY (due_at < now()) DESC, due_at` (expressão dependente do tempo quebra o cursor
entre páginas); `paginate()` por id e ordenar na memória (proibido: filtro e ordem depois de carregar).

## R8. Restrições no banco (princípio VI)

**Decision**: migration à mão `ReportsIntake` com `down()`:

- `CHECK reports.protocol ~ '^DV-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$'`.
- `CHECK reports.access_key_hash LIKE '$argon2id$%'` — o banco recusa qualquer gravação de chave que não seja hash
  argon2id (proteção contra regressão que grave a chave em claro).
- Índice `reports (due_at, id)`.

As fábricas de teste que inserem denúncias (`test/support/factories.ts`, `test/users/support.ts`,
`test/contract/auth/authorization.e2e-spec.ts`) passam a usar um gerador de protocolo válido e um hash de teste no
formato PHC (`testAccessKeyHash()`), na mesma tarefa da migration.

**Alternatives considered**: CHECK que exija conteúdo cifrado enquanto não expurgada (as fábricas "sem conteúdo" da
feature 007 dependem da ausência; regra adiada para a RET, que define o expurgo).

## R9. Detalhe e `REPORT_VIEWED`

**Decision**: `ReportsService.detail(user, id)`:

1. `ReportAccessService.resolve(user, id, 'reports.read', { content: true })` antes de tudo (404/410 da feature 007).
2. Lê a linha (metadados, `wrapped_dek`, `content_enc`, joins de categoria e responsável).
3. `DataKeyService.withReportKey()` → `RecordCipher.openJson(…, { 1: ReportContentV1Schema })`. Falha de abertura →
   erros do `CryptoModule` já mapeados (500 genérico; cofre fora → 503), sem `REPORT_VIEWED`. `ContentUnavailableError`
   (DEK nula sem `shredded_at`, estado inconsistente; o expurgo legítimo já deu 410 no passo 1) → 500 genérico com o
   motivo técnico no log (id e tipo do erro, nunca conteúdo), sem `REPORT_VIEWED`.
4. `AuditService.record({ action: REPORT_VIEWED, resourceType: REPORT, resourceId: id })` **antes** de devolver; se
   falhar, a resposta é erro e o relato não sai.
5. Resposta sem `v`, sem identidade, sem hash, sem chave de dados.

**Rationale**: o `@Audited` registra depois do handler e também grava `FAILURE` nos 404 (duplicando o `ACCESS_DENIED`
do `resolve`); a gravação explícita garante "uma abertura bem-sucedida = um `REPORT_VIEWED`".

## R10. Contrato público e compatibilidade com o front

**Decision**: o 201 tem exatamente `protocol`, `accessKey`, `receivedOn`, `Cache-Control: no-store` (interceptor
existente), sem `Set-Cookie`. Teste de contrato (`test/openapi/reports-contract.e2e-spec.ts`) valida o corpo real contra
o OpenAPI publicado e contra as regras de `toReceipt` do portal (campos preenchidos, `receivedOn` `AAAA-MM-DD`), e envia
o corpo no formato de `toSubmission` (com e sem opcionais). Depende do front: o wizard e o simulador passam o limite de
`name`/`role` para 200 (Q1 = B; o coordenador avisa o agente do front).

## R11. Testes de não vazamento (REP-05)

**Decision**: `test/reports/no-leak.e2e-spec.ts` com `createTestApp({ vault: 'api' })` e a `LogCapture` existente:
marcadores longos e curtos (`XQZ`, `QZX7`) em cada campo de texto e em nome/papel; varre linhas de log, `audit_logs`
(`metadata` e todas as colunas de texto), respostas de erro forçado (validação, categoria inválida, Vault fora pelo
modo de falha do `CryptoFixtureModule`, colisão esgotada simulada) e uma consulta direta a **todas** as tabelas do
schema `public` convertidas para texto (`row_to_json`), exceto `content_enc` comparado só como bytes. Também confere:
trilha com `ip` e `user_agent` nulos com `X-Forwarded-For`/`User-Agent`/`Cookie`, nenhum `Set-Cookie`, a chave em claro
não aparece em lugar nenhum (só o hash), a listagem não traz nenhum marcador.
