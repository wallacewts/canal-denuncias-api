#!/bin/sh
# Somente desenvolvimento: habilita o Transit, cria as 3 KEKs do sistema, os AppRoles da API, de manutenção e do
# identity-worker, com IDs fixos, e o PKI que emite os certificados do canal API <-> identity-worker (D101).
# Em produção o Vault roda em modo servidor, com unseal por Shamir e as políticas de CRYPTO-07.
# Idempotente: cria só o que falta e nunca recria KEK existente. Usado pelo docker-compose.yml (Vault -dev), pelo CI
# e pelo docker/vault/dev-init.sh (Vault persistente do docker-compose.dev.yml, D72).
set -eu

vault secrets list | grep -q '^transit/' || vault secrets enable transit
for key in report-kek identity-kek app-kek; do
  vault read "transit/keys/$key" >/dev/null 2>&1 || vault write -f "transit/keys/$key" type=aes256-gcm96
done

vault policy write api-dev /api-dev-policy.hcl
vault auth list | grep -q '^approle/' || vault auth enable approle
vault write auth/approle/role/api token_policies=api-dev token_ttl=1h token_max_ttl=4h secret_id_ttl=0
vault write auth/approle/role/api/role-id role_id=dev-api-role-id
vault list auth/approle/role/api/secret-id >/dev/null 2>&1 \
  || vault write auth/approle/role/api/custom-secret-id secret_id=dev-api-secret-id

# Perfil de manutenção (D43): só para o comando rewrap-keys.
vault policy write maintenance-dev /maintenance-dev-policy.hcl
vault write auth/approle/role/maintenance token_policies=maintenance-dev token_ttl=1h token_max_ttl=4h secret_id_ttl=0
vault write auth/approle/role/maintenance/role-id role_id=dev-maintenance-role-id
vault list auth/approle/role/maintenance/secret-id >/dev/null 2>&1 \
  || vault write auth/approle/role/maintenance/custom-secret-id secret_id=dev-maintenance-secret-id

# Serviço isolado de identidade (D24, D105): único perfil com acesso à identity-kek.
vault policy write identity-worker-dev /identity-worker-dev-policy.hcl
vault write auth/approle/role/identity-worker token_policies=identity-worker-dev token_ttl=1h token_max_ttl=4h \
  secret_id_ttl=0
vault write auth/approle/role/identity-worker/role-id role_id=dev-identity-worker-role-id
vault list auth/approle/role/identity-worker/secret-id >/dev/null 2>&1 \
  || vault write auth/approle/role/identity-worker/custom-secret-id secret_id=dev-identity-worker-secret-id

# CA interna do canal API <-> identity-worker (D101), só de dev/CI/testes. Nunca recria a CA existente.
vault secrets list | grep -q '^pki-identity/' || {
  vault secrets enable -path=pki-identity pki
  vault secrets tune -max-lease-ttl=87600h pki-identity
}
vault list pki-identity/issuers >/dev/null 2>&1 \
  || vault write -field=certificate pki-identity/root/generate/internal \
    common_name="canal-denuncias identity-worker CA (dev)" ttl=87600h >/dev/null
vault write pki-identity/roles/identity-tls allowed_domains="identity-worker,canal-denuncias-api,localhost" \
  allow_bare_domains=true allow_subdomains=false allow_localhost=true allow_ip_sans=true enforce_hostnames=false \
  server_flag=true client_flag=true key_type=ec key_bits=256 max_ttl=8760h >/dev/null

echo "Vault pronto: report-kek, identity-kek, app-kek, AppRoles 'api', 'maintenance' e 'identity-worker' e PKI 'pki-identity'"
