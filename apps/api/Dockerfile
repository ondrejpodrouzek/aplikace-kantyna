# syntax=docker/dockerfile:1
# Multi-stage build of the @kantyna/api workspace.
#  - `deps`      installs full deps once for caching
#  - `build`     compiles TS → dist/
#  - `runtime`   re-installs only production deps and copies compiled output
#
# By default the image runs the HTTP API:
#     docker run -p 3000:3000 -e DATABASE_URL=... kantyna-api
# For the worker process (same image, different command):
#     docker run -e REDIS_URL=... kantyna-api node apps/api/dist/worker.js

FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
# Install everything once; both stages can re-use the cache layer.
RUN npm ci --workspace=@kantyna/api --include-workspace-root

FROM deps AS build
COPY tsconfig.base.json ./
COPY apps/api ./apps/api
RUN npm run build --workspace=@kantyna/api

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S kantyna && adduser -S kantyna -G kantyna
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
RUN npm ci --workspace=@kantyna/api --omit=dev --include-workspace-root \
    && npm cache clean --force
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY apps/api/drizzle ./apps/api/drizzle
USER kantyna
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
