# Build the browser application independently from the API/runtime container.
FROM oven/bun:1 AS web-build
WORKDIR /workspace

COPY package.json bun.lock package-lock.json ./
RUN bun install --frozen-lockfile

COPY index.html vite.config.ts tsconfig.json metadata.json ./
COPY src ./src
COPY packages ./packages
COPY public ./public

# vite release-manifest plugin requires package-lock.json for dependencyLockDigest
RUN bun run build

# The web tier serves only static assets. API paths are reverse-proxied by nginx.conf.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS web-runtime
COPY deploy/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build --chown=nginx:nginx /workspace/dist /usr/share/nginx/html
USER nginx

EXPOSE 8080
