# Build the browser application independently from the API/runtime container.
FROM oven/bun:1 AS web-build
WORKDIR /workspace

# package-lock.json is required by the Vite release-manifest plugin (dependencyLockDigest).
COPY package.json bun.lock package-lock.json ./
RUN bun install --frozen-lockfile

COPY index.html vite.config.ts tsconfig.json metadata.json ./
COPY src ./src
COPY packages ./packages
COPY public ./public

# Docker build context has no .git; pass SHA from CI (or local) for release-manifest.
ARG GITHUB_SHA=
ARG AVAPARDAZ_GIT_SHA=
ARG GITHUB_REF_NAME=DETACHED
ENV GITHUB_SHA=${GITHUB_SHA}
ENV AVAPARDAZ_GIT_SHA=${AVAPARDAZ_GIT_SHA}
ENV GITHUB_REF_NAME=${GITHUB_REF_NAME}

RUN bun run build

# The web tier serves only static assets. API paths are reverse-proxied by nginx.conf.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS web-runtime
COPY deploy/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=web-build --chown=nginx:nginx /workspace/dist /usr/share/nginx/html
USER nginx

EXPOSE 8080
