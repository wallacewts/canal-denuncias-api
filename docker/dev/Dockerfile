# syntax=docker/dockerfile:1
# Imagem SÓ DE DESENVOLVIMENTO (docker-compose.dev.yml, D72). Não tem código: o repositório entra por bind mount em
# /app e o node_modules fica num volume do container (instalado pelo entrypoint quando o package-lock.json muda).
# A imagem de produção continua sendo o Dockerfile da raiz (target runtime).
#
# Mesmas versões do .tool-versions: Node 26.13.1 e npm 11.20.0.
FROM node:26.13.1-alpine

ARG NPM_VERSION=11.20.0
RUN [ "$(npm -v)" = "$NPM_VERSION" ] || npm install -g "npm@$NPM_VERSION"

# Sem telemetria nem consulta de versão do npm; husky não instala hooks dentro do container (eles rodam no host).
ENV HUSKY=0 \
  NPM_CONFIG_UPDATE_NOTIFIER=false \
  NPM_CONFIG_FUND=false \
  NPM_CONFIG_AUDIT=false

WORKDIR /app
# Os pontos de montagem dos volumes nascem com o dono `node`, e os volumes novos herdam esse dono.
RUN mkdir -p /app/node_modules /home/node/.npm && chown -R node:node /app /home/node/.npm

COPY --chmod=755 entrypoint.sh /usr/local/bin/dev-entrypoint.sh
COPY --chmod=755 cli.sh /usr/local/bin/dev-cli

USER node
EXPOSE 3000
ENTRYPOINT ["dev-entrypoint.sh"]
CMD ["npm", "run", "start:dev"]
