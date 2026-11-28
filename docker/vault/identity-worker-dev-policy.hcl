# Serviço isolado de identidade no Vault de DESENVOLVIMENTO (IDV-06, D24, D105): único perfil com acesso à
# identity-kek. Igual a docs/deploy/vault/policies/identity-worker.hcl (conferido por
# test/crypto/vault-policies.e2e-spec.ts).
path "transit/datakey/plaintext/identity-kek" { capabilities = ["update"] }
path "transit/decrypt/identity-kek"           { capabilities = ["update"] }
