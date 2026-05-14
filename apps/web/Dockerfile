# syntax=docker/dockerfile:1
# Multi-stage build for the SPA. Output is static HTML/JS/CSS served by nginx.

FROM node:20-alpine AS build
WORKDIR /app
# Install across the workspace so npm can resolve symlinks correctly.
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
RUN npm ci --include-workspace-root
# Source
COPY tsconfig.base.json ./
COPY apps/web ./apps/web
RUN npm run build --workspace=@kantyna/web

FROM nginx:1.27-alpine AS runtime
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
