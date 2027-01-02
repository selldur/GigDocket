FROM node:24-slim AS builder

WORKDIR /app

RUN npm install -g pnpm@10.34.10

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY index.html vite.config.ts tsconfig.json tsconfig.server.json tsconfig.server.build.json tsconfig.web.json ./
COPY public ./public
COPY src ./src

RUN pnpm build && pnpm prune --prod

FROM node:24-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/hivedocket.db \
    COOKIE_SECURE=true \
    LOG_LEVEL=info

RUN mkdir -p /data && chown -R node:node /data

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist

USER node

EXPOSE 3000
VOLUME ["/data"]

CMD ["node", "dist/server/server/index.js"]
