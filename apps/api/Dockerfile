# syntax=docker/dockerfile:1
# API + worker image. Build context = repository root:
#   docker build -f apps/api/Dockerfile -t pnpb-api:<tag> .

FROM node:26-trixie-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/*
# Node 25+ no longer ships corepack; pnpm version must match package.json "packageManager".
RUN npm install -g pnpm@12.26.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM base AS build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter "@pnpb/api..."
COPY packages/shared packages/shared
COPY apps/api apps/api
# Don't depend on the permissions of the checkout: everything readable, nothing writable by the app.
RUN chmod -R a+rX,go-w packages/shared apps/api \
 && pnpm --filter @pnpb/api build

FROM base AS prod-deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod --filter "@pnpb/api"

FROM node:26-trixie-slim AS runtime
# postgresql-client (v17, matches the postgres:17 server) is used by the worker for backups.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl postgresql-client \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules node_modules
COPY --from=prod-deps /app/apps/api/node_modules apps/api/node_modules
COPY --from=build /app/apps/api/package.json /app/apps/api/prisma.config.ts apps/api/
COPY --from=build /app/apps/api/prisma apps/api/prisma
COPY --from=build /app/apps/api/dist apps/api/dist
WORKDIR /app/apps/api
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/server.js"]
