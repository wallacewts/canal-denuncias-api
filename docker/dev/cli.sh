#!/bin/sh
# Somente desenvolvimento (D72): compila e roda um comando da CLI (dist/cli.js) no container `tools`.
# Ex.: dev-cli create-admin --name "Nome" --email "a@b.c"
set -eu
cd /app
npm run build --silent >/dev/null
exec node dist/cli.js "$@"
