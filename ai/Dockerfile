# syntax=docker/dockerfile:1

# Bun installs packages and runs the service in Docker. The code itself stays
# portable, so Node.js or Deno can run the same dist/ build.
FROM oven/bun:1-slim AS base

WORKDIR /app

# Like the API's FrankenPHP image, the health check lives in the image, so the
# dev and prod targets both report it without compose config.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.AI_PORT || 3001) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

FROM base AS deps

COPY package.json bun.lock ./

RUN bun install --frozen-lockfile

FROM deps AS dev

ENV AI_PORT=3001

COPY . .

EXPOSE 3001

CMD ["bun", "--watch", "bootstrap/app.ts"]

FROM deps AS build

COPY . .

RUN bun run build

FROM base AS prod-deps

COPY package.json bun.lock ./

RUN bun install --production

FROM base AS prod

# The base image's packages can be older than their latest security fixes.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*

# Not /app: compose bind-mounts the source at /app for development, and that
# mount must not hide the production build.
WORKDIR /srv/ai

ENV NODE_ENV=production
ENV AI_PORT=3001

COPY --from=prod-deps --chown=bun:bun /app/node_modules ./node_modules
COPY --from=build --chown=bun:bun /app/dist ./dist
COPY --chown=bun:bun database/migrations ./database/migrations
COPY --chown=bun:bun package.json ./

USER bun

EXPOSE 3001


CMD ["bun", "dist/bootstrap/app.js"]
