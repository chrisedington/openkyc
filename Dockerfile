# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS builder
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.30.3 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/adapters/package.json packages/adapters/
COPY packages/agents/package.json packages/agents/
COPY packages/sdk/package.json packages/sdk/
COPY packages/mcp/package.json packages/mcp/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY apps/www/package.json apps/www/

RUN pnpm install --frozen-lockfile --ignore-scripts

COPY brand ./brand
COPY packages ./packages
COPY apps/web ./apps/web
COPY apps/worker ./apps/worker

RUN pnpm --filter @openkyc/web build

FROM oven/bun:1-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV APP_ENV=production
ENV PORT=3000

RUN addgroup -S openkyc && adduser -S openkyc -G openkyc \
  && mkdir -p /app/data/storage && chown -R openkyc:openkyc /app

COPY --from=builder --chown=openkyc:openkyc /app/package.json /app/pnpm-workspace.yaml /app/tsconfig.base.json ./
COPY --from=builder --chown=openkyc:openkyc /app/node_modules ./node_modules
COPY --from=builder --chown=openkyc:openkyc /app/brand ./brand
COPY --from=builder --chown=openkyc:openkyc /app/packages ./packages
COPY --from=builder --chown=openkyc:openkyc /app/apps/web ./apps/web
COPY --from=builder --chown=openkyc:openkyc /app/apps/worker ./apps/worker

USER openkyc
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "run", "apps/web/server/index.ts"]
