#!/bin/sh
# Somente desenvolvimento (D72). Instala as dependências no volume node_modules quando o package-lock.json (ou a
# versão do Node) muda e depois executa o comando do container. O lock fica no volume do cache do npm, compartilhado
# entre os containers `api` e `tools`, para dois `npm ci` nunca rodarem ao mesmo tempo no mesmo volume.
set -eu
cd /app

stamp=node_modules/.dev-install-stamp
want="node $(node -v) npm $(npm -v) lock $(sha256sum package-lock.json | cut -d' ' -f1)"

(
  flock 9
  if [ "$(cat "$stamp" 2>/dev/null || true)" != "$want" ]; then
    echo "[dev] package-lock.json ou Node mudou: npm ci no volume node_modules"
    npm ci
    printf '%s\n' "$want" >"$stamp"
  fi
) 9>/home/node/.npm/.dev-install.lock

exec "$@"
