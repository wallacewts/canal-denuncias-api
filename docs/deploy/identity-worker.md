# identity-worker em produção

Serviço isolado que guarda e abre a identificação opcional do denunciante (IDV-06; decisões D24 e D101 a D107 em
`docs/adr/README.md`; contrato interno em `specs/014-identity-vault/contracts/identity-worker.md`). É o único processo
com credencial na `identity-kek`: invadir a API não basta para descobrir quem denunciou.

## O que roda

- Mesma imagem da API, outro comando: `node dist/identity-worker/main.js`, num container próprio.
- Escuta HTTPS (TLS 1.3) em `IDENTITY_WORKER_PORT` (padrão 8443), **só na rede interna**: não publique a porta nem
  coloque o serviço atrás do proxy público. Quem fala com ele é só a API.
- Exige certificado de cliente da CA do canal com o nome `IDENTITY_WORKER_CLIENT_NAME` (padrão `canal-denuncias-api`).
- Mesmas regras de memória da API (`docs/deploy/vault/README.md`, seção 6): sem core dump, sem `--inspect`, sem heap
  snapshot.

## Credenciais

| O quê                | Valor                                                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Vault                | AppRole `identity-worker` (política `policies/identity-worker.hcl`): `VAULT_ROLE_ID`, `VAULT_SECRET_ID`; `VAULT_TOKEN` é recusado em produção |
| Banco                | perfil `app_identity_worker` (`IDENTITY_WORKER_DATABASE_URL`): só lê `reporter_identities` e `identity_reveal_requests`, só insere na trilha  |
| TLS do servidor      | `IDENTITY_WORKER_TLS_CA_FILE`, `IDENTITY_WORKER_TLS_CERT_FILE`, `IDENTITY_WORKER_TLS_KEY_FILE`                                                |
| TLS do cliente (API) | `IDENTITY_WORKER_URL`, `IDENTITY_WORKER_CA_FILE`, `IDENTITY_WORKER_CERT_FILE`, `IDENTITY_WORKER_KEY_FILE` (na API)                            |

- A API **nunca** recebe a credencial do AppRole `identity-worker` nem a URL do perfil `app_identity_worker`.
- Arquivos entregues por segredo do orquestrador (Docker secrets ou equivalente), nunca no repositório.

## Perfil de banco

Crie o perfil antes de aplicar a migration `IdentityVault` (ela concede as permissões só se o perfil existir):

```sql
CREATE ROLE app_identity_worker LOGIN PASSWORD '<senha forte>';
```

Se o perfil for criado depois da migration, rode de novo as concessões da migration (`GRANT USAGE ON SCHEMA public`,
`GRANT SELECT ON reporter_identities, identity_reveal_requests`, `GRANT SELECT, INSERT ON audit_logs`,
`GRANT USAGE, SELECT ON SEQUENCE audit_logs_id_seq`) com o perfil `app_migrator`.

## Certificados

Use a CA interna da empresa ou um mount PKI do próprio Vault exclusivo deste canal (como em dev, `pki-identity`):

1. CA própria do canal (não reutilize a CA pública nem a do proxy).
2. Certificado do servidor com o nome DNS usado na `IDENTITY_WORKER_URL` (ex.: `identity-worker`).
3. Certificado do cliente com CN `canal-denuncias-api` (ou o valor de `IDENTITY_WORKER_CLIENT_NAME`).
4. Validade curta (ex.: 30 a 90 dias) e renovação antes do fim: os dois processos leem os arquivos na inicialização (o
   worker) ou na primeira chamada (a API); reinicie os dois depois de trocar.

Em desenvolvimento, `docker/identity-worker/issue-dev-certs.mjs` emite tudo pelo Vault de dev, com o token root: isso
é **só** de desenvolvimento.

## Falhas

- Worker fora do ar, lento ou com certificado errado: o envio com identificação e a abertura respondem 503
  `IDENTITY_SERVICE_UNAVAILABLE`; o envio anônimo continua funcionando.
- Logs do worker: JSON no stdout, só rota, status e código (nunca corpo, identificação ou justificativa).
- Cada lacre grava `IDENTITY_SEALED` e cada abertura (ou recusa) grava `IDENTITY_DECRYPTED` na trilha, pelo próprio
  worker.
