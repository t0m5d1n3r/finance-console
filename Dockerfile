# syntax=docker/dockerfile:1
# Finance Console – schlankes, gehaertetes Runtime-Image (keine npm-Abhaengigkeiten)
ARG NODE_VERSION=22.24.0
FROM node:${NODE_VERSION}-alpine

LABEL org.opencontainers.image.title="Finance Console" \
      org.opencontainers.image.description="Self-hosted web app for comdirect accounts and depot with an encrypted credential vault" \
      org.opencontainers.image.source="https://github.com/t0m5d1n3r/finance-console" \
      org.opencontainers.image.licenses="MIT"

# Sicherheitsupdates, nur benoetigte Pakete; Paketmanager entfernen (Angriffsflaeche)
RUN apk upgrade --no-cache \
 && apk add --no-cache openssl tini \
 && rm -rf /usr/local/lib/node_modules /opt/yarn* \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/corepack \
 && mkdir -p /data && chown node:node /data && chmod 700 /data

WORKDIR /app
COPY --chown=root:root --chmod=0644 app/package.json app/*.mjs /app/
COPY --chown=root:root app/public/ /app/public/
COPY --chown=root:root app/demo/ /app/demo/
RUN chmod -R a+rX,go-w /app
COPY --chown=root:root --chmod=0755 entrypoint.sh /usr/local/bin/entrypoint.sh

ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=8443

USER node
VOLUME ["/data"]
EXPOSE 8443
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "const t=process.env.TLS!=='off';(t?require('https'):require('http')).get({host:'127.0.0.1',port:process.env.PORT||8443,path:'/healthz',rejectUnauthorized:false},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]

ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "/app/server.mjs"]
