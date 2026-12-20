# syntax=docker/dockerfile:1

# Node runs the service; Bun only installs packages (bun.lock), like web/.
FROM node:26-slim AS base

COPY --from=oven/bun:1-slim /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app

FROM base AS deps

COPY package.json bun.lock ./

RUN bun install --frozen-lockfile

FROM deps AS dev

ENV AI_PORT=3001

COPY . .

EXPOSE 3001

CMD ["bun", "run", "dev"]

FROM deps AS build

COPY . .

RUN bun run build

FROM base AS prod-deps

COPY package.json bun.lock ./

RUN bun install --frozen-lockfile --production

FROM node:26-slim AS prod

ENV NODE_ENV=production
ENV AI_PORT=3001

WORKDIR /app

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./

USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.AI_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

CMD ["node", "dist/bootstrap/app.js"]
