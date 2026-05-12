# syntax=docker/dockerfile:1

FROM node:22-bookworm AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runner
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates tini util-linux \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 10001 dash \
  && useradd --system --uid 10001 --gid dash --home-dir /app --shell /bin/sh dash \
  && mkdir -p /app/data \
  && chown -R dash:dash /app

COPY docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8787
ENV DB_PATH=/app/data/lm-dash.db

COPY --from=builder --chown=dash:dash /app/node_modules ./node_modules
COPY --from=builder --chown=dash:dash /app/package.json /app/package-lock.json ./
COPY --from=builder --chown=dash:dash /app/server/package.json ./server/
COPY --from=builder --chown=dash:dash /app/client/package.json ./client/
COPY --from=builder --chown=dash:dash /app/server/dist ./server/dist
COPY --from=builder --chown=dash:dash /app/client/dist ./client/dist

EXPOSE 8787 8788

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["node", "server/dist/index.js"]
