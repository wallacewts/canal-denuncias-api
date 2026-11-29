#!/bin/sh
# Somente desenvolvimento: entrypoint único da imagem de dev. Instala as dependências no volume node_modules quando o package-lock.json (ou a
# versão do Node) muda e depois executa o comando do container. O lock fica no volume do cache do npm, compartilhado
# entre os containers `api` e `tools`, para dois `npm ci` nunca rodarem ao mesmo tempo no mesmo volume.
#
# Um `npm ci`/`npm install` pedido explicitamente (ex.: `docker compose -f docker-compose.dev.yml run --rm --no-deps
# tools npm ci`) roda dentro da mesma trava e grava o carimbo no fim, para o próximo `up` não reinstalar tudo de novo.
set -eu
cd /app

stamp=node_modules/.dev-install-stamp
lock=/home/node/.npm/.dev-install.lock

current() {
  echo "node $(node -v) npm $(npm -v) lock $(sha256sum package-lock.json | cut -d' ' -f1)"
}

case "${1:-} ${2:-}" in
  'npm ci' | 'npm install' | 'npm i' | 'npm uninstall' | 'npm update')
    (
      flock 9
      "$@"
      current >"$stamp"
    ) 9>"$lock"
    exit 0
    ;;
esac

(
  flock 9
  if [ "$(cat "$stamp" 2>/dev/null || true)" != "$(current)" ]; then
    echo "[dev] package-lock.json ou Node mudou: npm ci no volume node_modules"
    npm ci
    current >"$stamp"
  fi
) 9>"$lock"

# Modos da inicialização (um serviço do compose para cada, para as credenciais de dono do schema ficarem só no
# `migrate`): `migrate` aplica as migrations com o perfil app_migrator e a trava consultiva; `start` sobe a API em watch.
# Qualquer outro comando roda como veio (ex.: `npm test` no serviço `tools`).
case "${1:-}" in
  migrate) exec npm run migration:run ;;
  start) exec npm run start:dev ;;
esac

exec "$@"
