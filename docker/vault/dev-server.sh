#!/bin/sh
# SOMENTE DESENVOLVIMENTO (docker-compose.dev.yml, D72). Produção segue docs/deploy/vault/README.md (Shamir com
# várias partes, unseal manual ou auto-unseal, TLS, nada de chave de unseal em disco ao lado do Vault).
#
# Sobe o Vault em modo servidor, com storage em arquivo no volume vault-data, e o abre sozinho a cada início
# (restart ou recriação do container) com a chave de unseal que o vault-init guardou no volume vault-keys. Assim as
# KEKs sobrevivem, e os campos cifrados do banco de dev continuam abrindo.
set -eu

KEY_FILE=/vault-dev-keys/unseal-key
export VAULT_ADDR=http://127.0.0.1:8200

docker-entrypoint.sh server &
server=$!
trap 'kill -TERM "$server" 2>/dev/null || true' TERM INT

(
  while kill -0 "$server" 2>/dev/null; do
    rc=0
    vault status >/dev/null 2>&1 || rc=$?
    if [ "$rc" -eq 0 ]; then
      echo "[vault-dev] Vault aberto"
      break
    fi
    # rc 2 = selado (ou ainda não inicializado: aí o vault-init cria a chave e esta volta abre em seguida).
    if [ "$rc" -eq 2 ] && [ -s "$KEY_FILE" ]; then
      vault operator unseal "$(cat "$KEY_FILE")" >/dev/null 2>&1 || true
    fi
    sleep 1
  done
) &

status=0
wait "$server" || status=$?
if kill -0 "$server" 2>/dev/null; then
  wait "$server" || status=$?
fi
exit "$status"
