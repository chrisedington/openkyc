# syntax=docker/dockerfile:1.7

# Base images are pinned by digest, so a rebuild uses exactly the same ones. Debian rather than
# Alpine: onnxruntime-node, which runs the face models, ships glibc builds only.
ARG NODE_IMAGE=node:26.15.1-trixie-slim@sha256:4c639e467eb49f2898bf18c790355d70dbc50d4b179af2370e202e30e57d96bf
ARG BUN_IMAGE=oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643

# The face and OCR models, each checked against the SHA-256 pinned in models.json. The running
# server never downloads anything.
FROM ${BUN_IMAGE} AS models
WORKDIR /src
COPY packages/vision/models.json packages/vision/
COPY packages/vision/src/models-registry.ts packages/vision/src/
COPY packages/vision/scripts/fetch-models.ts packages/vision/scripts/
RUN bun packages/vision/scripts/fetch-models.ts

# DB-IP's free City and ASN databases, so the server places applicants' addresses itself. DB-IP
# publishes one edition a month and removes old ones, so nothing can be pinned; Docker reuses the
# download it has. Build with --build-arg IP_DATA_EDITION=$(date +%Y-%m) to fetch the month's new
# edition. A failed download leaves the image without them: case pages then say the address was
# not looked up, and the server says so when it starts.
FROM ${BUN_IMAGE} AS ipdata
ARG IP_DATA_EDITION=
WORKDIR /src
COPY packages/adapters/scripts/fetch-ip-data.ts packages/adapters/scripts/
COPY packages/adapters/src/ip-data-dir.ts packages/adapters/src/
RUN echo "IP data edition: ${IP_DATA_EDITION:-latest cached}" \
  && (bun packages/adapters/scripts/fetch-ip-data.ts \
    || (echo "IP location databases could not be downloaded; the image will not place addresses." >&2 \
      && mkdir -p packages/adapters/ip-data))

# Every workspace package.json and nothing else, found rather than listed so a new package
# cannot be left out. Dependencies are installed again only when one of these files changes.
FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps ./apps
COPY packages ./packages
RUN find apps packages -type f ! -regex '\(apps\|packages\)/[^/]*/package\.json' -delete \
  && find apps packages -type d -empty -delete

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
RUN npm install -g corepack@0.36.0 && corepack enable && corepack prepare pnpm@10.30.3 --activate
COPY --from=manifests /app ./
COPY tsconfig.base.json ./
# Only what the web server and the worker need; the marketing site is built separately.
RUN pnpm install --frozen-lockfile --filter '@openkyc/web...' --filter '@openkyc/worker...'
COPY brand ./brand
COPY packages ./packages
COPY apps/web ./apps/web
COPY apps/worker ./apps/worker
RUN pnpm --filter @openkyc/web build \
  && rm -rf node_modules apps/*/node_modules packages/*/node_modules \
  && pnpm install --frozen-lockfile --prod --offline --filter '@openkyc/web...' --filter '@openkyc/worker...'
# What the image does not need: tests and fixtures, and onnxruntime's builds for other systems
# (it ships macOS, Windows and both Linux architectures, about 270 MB of them).
RUN rm -rf packages/*/test apps/web/server/*.test.ts apps/worker/src/*.test.ts \
  && arch="$(node -p process.arch)" \
  && for bin in node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v*; do \
       find "$bin" -mindepth 1 -maxdepth 1 ! -name linux -exec rm -rf {} + ; \
       find "$bin/linux" -mindepth 1 -maxdepth 1 ! -name "$arch" -exec rm -rf {} + ; \
     done \
  && test -n "$(find node_modules/.pnpm/onnxruntime-node@*/node_modules/onnxruntime-node/bin -path "*/linux/$arch/*.node")"

FROM ${BUN_IMAGE} AS runtime
WORKDIR /app
# ORT_DISABLE_TELEMETRY: ONNX Runtime otherwise sends usage telemetry to Microsoft.
ENV NODE_ENV=production \
  APP_ENV=production \
  PORT=3000 \
  OPENKYC_STORAGE_DIR=/app/data/storage \
  ORT_DISABLE_TELEMETRY=1

# The code belongs to root and cannot be changed by the server; only the data directory is writable.
RUN groupadd --system openkyc \
  && useradd --system --gid openkyc --no-create-home --home-dir /app openkyc \
  && mkdir -p /app/data/storage \
  && chown -R openkyc:openkyc /app/data

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml /app/tsconfig.base.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/brand ./brand
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/web ./apps/web
COPY --from=builder /app/apps/worker ./apps/worker
COPY --from=models /src/packages/vision/models ./packages/vision/models
COPY --from=ipdata /src/packages/adapters/ip-data ./packages/adapters/ip-data

USER openkyc
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "run", "apps/web/server/index.ts"]
