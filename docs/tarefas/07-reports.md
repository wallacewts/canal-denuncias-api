# 07 · reports

**Objetivo:** criar e ler denúncias. Gera protocolo e chave, cifra o relato inteiro e mostra para a equipe só o que
cada perfil pode ver.

**Depende de:** CRYPTO-03, AUDIT-02, CAT-03, CAT-04. As rotas administrativas dependem de ACL-02 e ACL-03.

> **Feito na feature 009 (D67 a D71, `specs/009-reports-submission-reading/`).** Contrato em
> `specs/009-reports-submission-reading/contracts/denuncias-api.md`. Como as próximas tarefas reaproveitam:
>
> - **Chave do denunciante** (PUB-01): `AccessKeyHasher.verify(canonicalAccessKey(entrada), hash)` (exportado pelo
>   `CryptoModule`; `canonicalAccessKey` em `src/modules/reports/protocol.ts`). Devolve falso para hash malformado,
>   sem lançar. Nunca registre a entrada.
> - **Datas para o denunciante** (PUB-03, exportações): `toReporterDate()` de `src/common/time/reporter-date.ts`.
> - **Leitura pela equipe** (CASE, MSG, IDV): o detalhe em `ReportsQueryService.detail()` é o modelo de rota por id
>   (`resolve` → `authorize` → leitura → abertura do conteúdo → trilha antes da resposta). Listagem com
>   `scopeReportsFor` e `paginateByDue` (D71).
> - **Relógio**: `REPORTS_CLOCK` (`src/modules/reports/reports-clock.ts`) para recebimento, prazo e vencimento.

---

### REP-01 · Protocolo e chave do denunciante

**Estimativa:** P · **Marco:** MVP

- **Arquivos:** `src/modules/reports/protocol.ts`.
- **Entidades:** `Report.protocol`, `Report.accessKeyHash`.

**Critérios de aceite**

- [x] Protocolo no formato `DV-XXXXX-XXXXX` em base32 Crockford (sem I, L, O, U), gerado com `crypto.randomInt`.
      Nunca sequencial. Cabe em `varchar(16)`.
- [x] Chave com pelo menos 128 bits de entropia, exibida em grupos para facilitar anotar: 28 caracteres base32
      Crockford (140 bits) em 7 grupos de 4 separados por hífen (feature 009, Q2).
- [x] No banco fica só o hash argon2id da forma canônica da chave (maiúsculas, sem hífens nem espaços), conforme a
      constituição (princípio I) e as decisões D05 e D32. Não é o algoritmo das senhas da equipe (scrypt, D32). A
      consulta (PUB-01) normaliza a entrada do mesmo jeito antes de verificar.
- [x] Protocolo duplicado (violação de unique) gera outro e tenta de novo, até 3 vezes.
- [x] Testes: formato, alfabeto, tentativa nova em colisão.

### REP-02 · Envio da denúncia

**Estimativa:** G · **Marco:** MVP · **Depende de:** REP-01

- **Entidades:** `Report`, `ReportStatusHistory` (e `ReporterIdentity` quando IDV-01 estiver pronta).
- **Endpoints:** `POST /api/public/v1/reports` (público).
- **Auditoria:** `REPORT_CREATED` com `actorType = REPORTER`, sem IP.

Corpo: `reporterType`, `categoryCode` e os campos de `ReportContentV1` (`description`, `occurredOn`, `location`,
`affectedSystems`, `dataTypes`, `involved`, `howKnown`, `evidenceNotes`).

**Critérios de aceite**

- [x] Limites: `description` de 100 a 10.000 caracteres; os demais textos até 2.000; até 20 envolvidos, com `name` e
      `role` de até 200 caracteres cada (minimização; feature 009, Q1).
- [x] Resposta com `receivedOn` no fuso fixo `America/Sao_Paulo` (feature 009, Q3).
- [x] `dataTypes` aceita só `PERSONAL`, `FINANCIAL`, `CREDENTIALS` e `OTHER`, sem repetição. O contrato do REP-02
      (schema de entrada e `ReportContentV1Schema`) valida esses valores e recusa qualquer outro com 400. Lista proposta
      pelo front (feature 002 do repositório web), que já usa esses códigos no wizard.
- [x] Ordem: gera o id (UUID v7) na aplicação, pede a DEK ao Vault, cifra o JSON com AAD
      `reports.content_enc:<id>` e só então abre a transação. Na transação: insere a denúncia (`status = RECEIVED`,
      `due_at` pelo CAT-04), o histórico (`RECEIVED`, ator `REPORTER`) e a auditoria.
- [x] Resposta 201 com `protocol`, `accessKey` (única vez em que aparece) e `receivedOn` (só a data).
- [x] Teste: nenhum trecho da descrição aparece no banco em claro, no log da requisição, na auditoria nem em
      resposta de erro.
- [x] Teste: a auditoria tem `ip` e `user_agent` nulos.
- [x] Se o formulário trouxer identificação antes de IDV-01 estar pronta, a API recusa (400). A identificação
      opcional só é liberada junto com IDV-01.

### REP-03 · Listagem para a equipe

**Estimativa:** M · **Marco:** MVP · **Depende de:** ACL-03, TRV-08

- **Endpoints:** `GET /api/admin/v1/reports?status=&categoryId=&priority=&assignedTo=me|<id>&overdue=&after=&limit=`.
- **Auditoria:** `REPORT_LIST_VIEWED` (metadata: filtros).

**Critérios de aceite**

- [x] Retorna só metadados em claro (protocolo, categoria, tipo de denunciante, status, prioridade, responsável,
      `received_at`, `due_at`, vencido ou não). **Nada é decifrado na listagem.**
- [x] Filtrado pela política (ACL-03).
- [x] Ordenação padrão: vencidas primeiro, depois por `due_at`.

### REP-04 · Detalhe da denúncia

**Estimativa:** M · **Marco:** MVP · **Depende de:** ACL-02, CRYPTO-03

- **Endpoints:** `GET /api/admin/v1/reports/:id`.
- **Auditoria:** `REPORT_VIEWED`.

**Critérios de aceite**

- [x] Decifra `content_enc` e devolve o relato junto com os metadados.
- [x] Não inclui identidade, só `hasIdentity` (a identidade só sai pelo fluxo de IDV-05).
- [x] Denúncia expurgada responde 410.
- [x] Toda abertura gera `REPORT_VIEWED`, inclusive repetida.

### REP-05 · Testes de não vazamento

**Estimativa:** M · **Marco:** MVP · **Depende de:** REP-02, REP-04

**Critérios de aceite**

- [x] Teste e2e que envia uma denúncia com textos-marcador e verifica que nenhum deles aparece em: linhas de log,
      `audit_logs.metadata`, respostas de erro forçado e tabelas em claro (consulta direta ao banco).
