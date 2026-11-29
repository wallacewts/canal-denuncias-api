#!/bin/sh
# Entrypoint único da imagem de produção. As dependências já vêm instaladas do build (npm ci no Dockerfile).
#
#   migrate -> aplica as migrations pendentes com o perfil app_migrator (DATABASE_URL ou DATABASE_MIGRATOR_URL do
#              serviço one-shot de migrations), com trava consultiva no Postgres: várias instâncias subindo juntas
#              nunca migram ao mesmo tempo
#   start   -> sobe a API (padrão)
#   outro   -> roda como veio (ex.: node dist/cli.js verify-audit, node dist/identity-worker/main.js)
set -eu
cd /app

case "${1:-start}" in
  migrate) exec node dist/database/migrate.js ;;
  start) exec node dist/main.js ;;
esac

exec "$@"
