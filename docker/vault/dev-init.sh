#!/bin/sh
# SOMENTE DESENVOLVIMENTO (docker-compose.dev.yml, D72). Produção segue docs/deploy/vault/README.md.
#
# Idempotente, roda a cada `docker compose -f docker-compose.dev.yml up`:
#   1. só na primeira vez (Vault ainda não inicializado): `operator init` com 1 parte e guarda a chave de unseal e o
#      token root inicial no volume vault-keys (só de dev);
#   2. abre o Vault, se estiver selado;
#   3. garante o token root de dev com id fixo `dev-root-token` (usado pelos testes e pelo .env.example);
#   4. roda o init-transit.sh: Transit, KEKs (cria só as que não existem, nunca recria) e AppRoles com os ids fixos.
set -eu

KEYS=/vault-dev-keys
export VAULT_ADDR="${VAULT_ADDR:-http://vault:8200}"

vault_rc() {
  rc=0
  vault status >/dev/null 2>&1 || rc=$?
  echo "$rc"
}

# 0 = aberto, 2 = selado ou não inicializado, 1 = inacessível.
tries=0
while [ "$(vault_rc)" -eq 1 ]; do
  tries=$((tries + 1))
  [ "$tries" -le 60 ] || { echo "[vault-init] Vault inacessível em $VAULT_ADDR" >&2; exit 1; }
  sleep 1
done

if ! vault status -format=json 2>/dev/null | grep -q '"initialized": true'; then
  if [ -e "$KEYS/unseal-key" ]; then
    # Chave de um Vault que não existe mais (volume vault-data apagado): guarda em vez de sobrescrever.
    stamp=$(date +%Y%m%d%H%M%S)
    mv "$KEYS/unseal-key" "$KEYS/orphan-$stamp-unseal-key"
    [ -e "$KEYS/root-token" ] && mv "$KEYS/root-token" "$KEYS/orphan-$stamp-root-token"
    echo "[vault-init] AVISO: havia chave de um Vault anterior; movida para $KEYS/orphan-$stamp-*" >&2
  fi
  out=$(vault operator init -key-shares=1 -key-threshold=1)
  key=$(printf '%s\n' "$out" | awk -F': ' '/^Unseal Key 1:/ { print $2 }')
  root=$(printf '%s\n' "$out" | awk -F': ' '/^Initial Root Token:/ { print $2 }')
  [ -n "$key" ] && [ -n "$root" ] || { echo "[vault-init] saída inesperada do operator init" >&2; exit 1; }
  (
    umask 077
    printf '%s' "$key" >"$KEYS/unseal-key"
    printf '%s' "$root" >"$KEYS/root-token"
  )
  # O container `vault` roda como o usuário vault (uid 100) e lê a chave para se abrir sozinho.
  chown 100:1000 "$KEYS/unseal-key" "$KEYS/root-token"
  echo "[vault-init] Vault inicializado pela primeira vez (chave de unseal e token root no volume vault-keys)"
fi

if [ ! -s "$KEYS/unseal-key" ] || [ ! -s "$KEYS/root-token" ]; then
  echo "[vault-init] O Vault já foi inicializado, mas a chave de unseal não está no volume vault-keys." >&2
  echo "[vault-init] Sem ela os dados do Vault (e os campos cifrados do banco de dev) não abrem." >&2
  echo "[vault-init] Veja a seção Desenvolvimento do README (reset do ambiente de dev)." >&2
  exit 1
fi

if [ "$(vault_rc)" -eq 2 ]; then
  vault operator unseal "$(cat "$KEYS/unseal-key")" >/dev/null
fi
tries=0
until [ "$(vault_rc)" -eq 0 ]; do
  tries=$((tries + 1))
  [ "$tries" -le 30 ] || { echo "[vault-init] o Vault não abriu" >&2; exit 1; }
  sleep 1
done

if ! VAULT_TOKEN=$(cat "$KEYS/root-token") vault token lookup dev-root-token >/dev/null 2>&1; then
  VAULT_TOKEN=$(cat "$KEYS/root-token") vault token create -id=dev-root-token -policy=root -orphan \
    -display-name=dev-root >/dev/null
  echo "[vault-init] token root de dev 'dev-root-token' criado"
fi

export VAULT_TOKEN=dev-root-token
exec /bin/sh /init-transit.sh
