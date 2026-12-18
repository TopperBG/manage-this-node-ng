FROM node:22-alpine

ENV NODE_ENV=production \
    CONFIG_FILE=/config/config.json \
    PROXY_MODE=port \
    PROXY_PORT_BASE=3100

RUN apk add --no-cache su-exec tini

WORKDIR /opt/manage-this-node-ng

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .
RUN chmod +x docker-entrypoint.sh bin/www

VOLUME /config

# 3000: dashboard. 3101-3199: one port per proxied service (PROXY_PORT_BASE + service _id).
EXPOSE 3000 3101-3199

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${APP_PORT:-3000}/healthz" || exit 1

ENTRYPOINT ["/sbin/tini", "--", "/opt/manage-this-node-ng/docker-entrypoint.sh"]
CMD ["node", "./bin/www"]
