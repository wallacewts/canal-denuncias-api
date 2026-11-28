# Research: Cofre de identidade do denunciante

Decisões técnicas da feature 014. Cada uma vira linha no `docs/adr/README.md` (D101 a D107) antes do código.

## R1. Canal entre a API e o `identity-worker`: HTTPS com certificado dos dois lados (D101)

- **Decision**: o `identity-worker` expõe um servidor `node:https` (TLS 1.3 mínimo) só na rede interna, com
  `requestCert` e `rejectUnauthorized`: aceita só cliente com certificado emitido pela CA do canal e com o nome
  esperado (`IDENTITY_WORKER_CLIENT_NAME`, padrão `canal-denuncias-api`). A API fala com ele por `node:https` com um
  `Agent` próprio (CA, certificado e chave do cliente), confere o nome do servidor pelo host da URL e limita o tempo
  (`IDENTITY_WORKER_TIMEOUT_MS`, padrão 3 s) e o tamanho da resposta. Duas operações: lacrar e abrir. Certificados vêm
  de arquivos (Docker secrets em produção). Em desenvolvimento, CI e testes, a CA é um mount PKI do próprio Vault
  (`pki-identity`, criado pelo `init-transit.sh` e pelo `global-setup` dos testes); em produção, a CA interna da
  empresa ou o mesmo PKI do Vault (passo a passo em `docs/deploy/identity-worker.md`).
- **Rationale**: o backlog deixa "HTTP com mTLS ou fila no Redis". A revelação precisa devolver a identidade em claro
  à API dentro da requisição: com fila, a identidade iria para o Redis (persistido, sem controle de acesso por
  registro) ou exigiria um protocolo de cifragem próprio (proibido: princípio III, nada de criptografia caseira), e o
  payload de job só aceita UUID, enum e número. O mTLS é padrão, sem dependência nova (`node:https`), e autentica os
  dois lados. O Vault já existe em todos os ambientes; o PKI dele evita gerar certificado com ferramenta que a imagem
  não tem (`openssl` não está na imagem Alpine) e evita chave privada commitada (gitleaks).
- **Alternatives considered**: fila BullMQ (descartada acima); HTTP sem TLS na rede interna (identidade em claro na
  rede); TLS só do servidor com segredo compartilhado (o segredo vazaria com a API e não autentica no transporte);
  `@nestjs/microservices` com TCP e TLS (dependência nova, sem ganho sobre `node:https`); socket Unix em volume
  compartilhado (não funciona com containers em hosts diferentes).

## R2. Quem grava a identificação: a API, com o lacre feito pelo `identity-worker` (D102)

- **Decision**: no envio, a API manda a identificação ao `identity-worker` **antes** da transação (como toda chamada ao
  Vault); ele gera a DEK na `identity-kek`, lacra, registra `IDENTITY_SEALED` na trilha e devolve só a DEK protegida e o
  conteúdo lacrado. A API grava `reporter_identities` e `reports.has_identity = true` **na mesma transação** da
  denúncia e descarta a identificação. O perfil do worker (`app_identity_worker`) só lê `reporter_identities` e
  `identity_reveal_requests` e insere na trilha. O perfil da API perde o `SELECT` das colunas lacradas
  (`wrapped_dek`, `payload_enc`) de `reporter_identities`: grava (`INSERT`) e apaga (`DELETE`, no expurgo), mas não lê
  o lacre.
- **Rationale**: o IDV-01 exige a gravação na mesma transação da denúncia e o IDV-06 diz que o worker grava; as duas
  coisas juntas não são possíveis com perfis de banco diferentes. A atomicidade vence: sem ela, uma falha deixaria
  denúncia com `has_identity` e sem identificação (ou o contrário). A identificação em claro continua só na memória da
  requisição da API e do worker; o que a API grava ela não consegue abrir nem ler de volta.
- **Alternatives considered**: worker grava depois da API (não atômico); worker grava antes, com a denúncia gravada
  depois (linha órfã e FK); API grava a denúncia e o worker completa por fila (identidade em claro na fila).
- **Consequência aceita**: se o lacre der certo e a gravação da denúncia falhar, a trilha do worker tem um
  `IDENTITY_SEALED` de uma denúncia que não existe (sem dado da pessoa). É fiel ao que aconteceu: o lacre foi feito e
  descartado.

## R3. Formato do lacre

- **Decision**: envelope igual ao da denúncia: DEK de 32 bytes por `transit/datakey/plaintext/identity-kek`, guardada
  como `vault:vN:...` em `wrapped_dek`; conteúdo `{ v: 1, name, jobTitle?, contact? }` selado com o formato de campo v1
  (`sealField`) e contexto `reporter_identities.payload_enc:<id da denúncia>` (entra em `ENCRYPTED_FIELDS`); na
  abertura, schema da versão validado e nada parcial devolvido (`RecordCipher`); DEK zerada no `finally`.
- **Rationale**: reaproveita o formato e as funções puras já testadas (CRYPTO-01, CRYPTO-03) e mantém o
  `rewrap-keys --kek identity-kek` possível no futuro (CRYPTO-06 já prevê `reporter_identities`).
- **Alternatives considered**: `transit/encrypt` direto (D42; o backlog pede DEK própria e a política do worker só tem
  `datakey` e `decrypt`).

## R4. Trilha

- **Decision**: ações novas no catálogo: `IDENTITY_SEALED` e `IDENTITY_DECRYPTED` (gravadas pelo worker, ator `SYSTEM`
  por `runAsSystem`) e `IDENTITY_REVEAL_REQUESTS_VIEWED` (lista do DPO). Metadata:
  - `REPORT_CREATED`: `{ hasIdentity: true }` só no envio identificado (o anônimo segue sem metadata);
  - `IDENTITY_SEALED`: nenhuma (recurso `identity`, id da denúncia);
  - `IDENTITY_DECRYPTED`: `{ requestId, requestedById }` no sucesso; `{ requestId, reason }` na recusa (`result =
DENIED`, `reason` ∈ `NOT_APPROVED`, `EXPIRED`, `NOT_REQUESTER`, `SAME_DECIDER`, `NOT_FOUND`);
  - `IDENTITY_REVEAL_REQUESTED`, `IDENTITY_REVEAL_REJECTED`, `IDENTITY_REVEALED`: `{ reportId }` (recurso `identity`, id
    do pedido);
  - `IDENTITY_REVEAL_APPROVED`: `{ reportId, expiresAt }`;
  - `IDENTITY_REVEAL_REQUESTS_VIEWED`: `{ count }` (com o filtro de status, se houver).
- **Rationale**: D45 e D46 (ator pelo contexto; o worker não é pessoa da equipe e não confia na API para isso; quem pediu
  vai em `requestedById`). A lista decifra justificativas: princípio V prevalece sobre o "nenhuma auditoria" do IDV-03,
  como na lista de bloqueios (D85, D93).

## R5. Rotas e status efetivo (D103)

- **Decision**: seis rotas administrativas e o campo público (contrato em `contracts/identidade-api.md`). O status
  `APPROVED` com `expires_at` vencido aparece como `EXPIRED` em toda leitura (calculado com o `REPORTS_CLOCK`); a
  gravação de `EXPIRED` acontece na tentativa de abertura (gravação condicionada). Nenhum job.
- A rota de pedidos da denúncia (`GET /reports/:id/identity-reveal-requests`) não está no backlog: o front precisa dela
  para mostrar o pedido pendente em vez de um novo formulário (BIDV-01) e o fim da janela (BIDV-04). Devolve `{ items }`
  sem paginação (teto de 100, mais recentes primeiro): poucos pedidos por denúncia, como a linha do tempo (D86).
- **Rotas com id do pedido**: a busca do pedido vem antes do `resolve` da denúncia (o id da denúncia sai do pedido).
  Pedido inexistente responde 404 com `ACCESS_DENIED` (`IDENTITY`, `reason: NOT_FOUND`); na abertura, pedido de outra
  pessoa responde o mesmo 404, pela mesma consulta e a mesma escrita (`reason: OUT_OF_SCOPE`). Depois, o `resolve` da
  denúncia com a habilidade da rota (404/410 padrão) e o `authorize`.

## R6. Banco: pendente único, consistência da decisão e perfis (D104)

- **Decision**: migration `IdentityVault`:
  - índice único parcial `UQ_identity_reveal_pending` em `identity_reveal_requests (report_id) WHERE status =
'PENDING'` (violação → 409 `REVEAL_REQUEST_PENDING`);
  - CHECK `reveal_decision_consistency`: pendente sem decisão; rejeitado com decisor e data, sem janela; aprovado ou
    expirado com decisor, data e `expires_at > decided_at`;
  - `REVOKE SELECT ON reporter_identities FROM app_runtime` e `GRANT SELECT (report_id, created_at)` (o `INSERT` do
    TypeORM devolve `created_at`; o `DELETE` filtra por `report_id`);
  - se existir o perfil `app_identity_worker`: `USAGE` no schema, `SELECT` em `reporter_identities` e
    `identity_reveal_requests`, `SELECT, INSERT` em `audit_logs` e a sequência dela (o elo anterior da cadeia), nada
    mais. O perfil é criado pelo `docker/postgres/01-roles.sh` (volume novo), pelo `global-setup` dos testes e, num
    volume de dev antigo, por um comando no README.
- **Rationale**: princípio VI (regra crítica também no banco); FR-027 (acesso mínimo dos dois lados).

## R7. Revelação: ordem das checagens

- **Decision**: API — (1) pedido do próprio usuário (senão 404 auditado); (2) `resolve(user, reportId,
'identity.request', { content: true })`; (3) `authorize(IdentityRevealPolicy, 'request')`; (4) status: pendente ou
  rejeitado → 403 `REVEAL_NOT_APPROVED`; expirado → 403 `REVEAL_EXPIRED`; aprovado com janela vencida pelo
  `REPORTS_CLOCK` → gravação condicionada para `EXPIRED` e 403 `REVEAL_EXPIRED`; (5) ordem ao worker com `requestId` e
  `requesterId`; (6) `IDENTITY_REVEALED`; (7) resposta. Worker — numa leitura só: pedido existe, `APPROVED`,
  `expires_at > now()` do banco, `decided_by_id` não nulo e diferente de `requested_by_id`, `requested_by_id =
requesterId`; identificação existe; abre; `IDENTITY_DECRYPTED`; responde. Qualquer falha: `IDENTITY_DECRYPTED` com
  `DENIED` e o motivo, 403 (ou 404 sem identificação) sem decifrar.
- **Rationale**: FR-021, FR-022. O worker usa o relógio do banco (não confia no da API); nos testes, a checagem dele é
  provada gravando a janela vencida direto no banco.

## R8. Processo e operação do `identity-worker` (D105)

- **Decision**: entrypoint `src/identity-worker/main.ts` (mesma imagem: `node dist/identity-worker/main.js`), módulo
  próprio sem o `AppModule`: `ConfigModule` com schema próprio (`worker-env.schema.ts`), `TypeOrmModule` com a URL do
  perfil `app_identity_worker` e só a entidade `AuditLog`, `AuditService`, cliente próprio do Vault para a
  `identity-kek` (`IdentityKeyClient`, sobre `vault-http`/`VaultAuth`, que nunca aceita outra chave) e o servidor
  `node:https`. Log JSON do `ConsoleLogger` do Nest (só códigos e ids, nunca corpo). AppRole `identity-worker` (política
  já existente; em dev, `identity-worker-dev`, com ids fixos `dev-identity-worker-role-id`/`-secret-id`). Sem porta
  publicada: no compose de dev e no `docker-compose.yml` (perfil `app`), o serviço fica só na rede interna. Em dev, o
  worker roda `node --watch` sobre o `dist/` que o watch da API compila; os certificados de dev saem do PKI do Vault por
  um serviço de uma execução (`identity-tls-init`) para um volume próprio.
- **Rationale**: IDV-06 ("processo separado, container próprio, mesma imagem, sem porta exposta"); D24.
- **Alternatives considered**: worker como segundo app HTTP do Nest (`NestFactory.create` com HTTPS) — traz pipes,
  interceptors e o roteador inteiros para duas rotas internas; `@nestjs/microservices` (dependência nova).

## R9. Envio anônimo inalterado (D106)

- **Decision**: o envio sem `identity` segue byte a byte o caminho atual: nenhuma chamada ao worker, mesma resposta,
  `REPORT_CREATED` sem metadata. O identificado responde no mesmo formato.
- **Rationale**: "sem diferença observável" lido como "o envio anônimo não muda". Igualar o tempo do anônimo ao do
  identificado exigiria chamar o worker em todo envio (o canal anônimo cairia junto com ele) sem esconder nada: o
  tamanho da requisição já revela a presença da identificação para quem observa a rede. Teste prova que o anônimo não
  toca o cliente do worker.

## R10. Expurgo (D107)

- **Decision**: `IdentityVaultService.deleteAllForReport(manager, reportId)` apaga pedidos e identificação da denúncia
  na transação de quem chama; idempotente, sem decifrar; exportado para o RET-02. Apagar a linha apaga a DEK protegida
  (crypto-shredding da identificação); backups seguem a D26.
- **Rationale**: FR-028; mesmo padrão do `AttachmentsService.deleteAllForReport` (D100).

## R11. Testes do worker

- **Decision**: unitários do servidor e das regras do worker com chave e banco falsos; e2e com o worker real em
  processo (`test/identity-vault/support.ts`): certificados emitidos pelo PKI do Vault de teste, perfil
  `app_identity_worker` no banco da suíte e token do Vault com a política `identity-worker-dev`; a API da suíte usa o
  AppRole `api` (`vault: 'api'`). Provas de isolamento: 403 do Vault para o AppRole da API na `identity-kek`, recusas do
  banco para os dois perfis, conexão recusada sem certificado de cliente e com certificado de outro nome.
