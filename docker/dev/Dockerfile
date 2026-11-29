# syntax=docker/dockerfile:1
# Imagem SÓ DE DESENVOLVIMENTO (docker-compose.dev.yml, D72 e D122). Não tem código: o repositório entra por bind mount
# em /app e o node_modules fica num volume do container (instalado pelo entrypoint quando o package-lock.json muda).
# Todo comando npm do projeto roda aqui dentro; o host só precisa de Docker e Compose.
# A imagem de produção continua sendo o Dockerfile da raiz (target runtime).
#
# Mesmas versões do .tool-versions (referência da imagem): Node 26.13.1 e npm 11.20.0.
FROM node:26.13.1-alpine

ARG NPM_VERSION=11.20.0
RUN [ "$(npm -v)" = "$NPM_VERSION" ] || npm install -g "npm@$NPM_VERSION"

# git: o husky (prepare) grava o core.hooksPath no .git montado e o lint-staged/commitlint dos hooks rodam aqui (D122).
# safe.directory: o git recusa repositório de outro dono (acontece em montagens do Docker Desktop).
# Os commits são feitos no host, com a identidade de quem commita; o container não precisa de identidade do git.
RUN apk add --no-cache git \
  && git config --system --add safe.directory /app

# O usuário `node` recebe o uid/gid do host (padrão 1000), para os arquivos escritos no bind mount (dist/, formatação
# do lint-staged, .git/index) ficarem com o dono do host.
ARG DEV_UID=1000
ARG DEV_GID=1000
RUN if [ "$DEV_UID" != "1000" ] || [ "$DEV_GID" != "1000" ]; then \
    apk add --no-cache --virtual .uid shadow \
    && groupmod -o -g "$DEV_GID" node \
    && usermod -o -u "$DEV_UID" -g "$DEV_GID" node \
    && apk del .uid; \
  fi

# Sem telemetria nem consulta de versão do npm.
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
  NPM_CONFIG_FUND=false \
  NPM_CONFIG_AUDIT=false

WORKDIR /app
# Os pontos de montagem dos volumes nascem com o dono `node`, e os volumes novos herdam esse dono.
RUN mkdir -p /app/node_modules /home/node/.npm && chown -R node:node /app /home/node

COPY --chmod=755 entrypoint.sh /usr/local/bin/dev-entrypoint.sh
COPY --chmod=755 cli.sh /usr/local/bin/dev-cli

USER node
EXPOSE 3000
ENTRYPOINT ["dev-entrypoint.sh"]
CMD ["start"]
