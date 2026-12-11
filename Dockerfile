# syntax=docker/dockerfile:1
# SmartCare single-firm image (docs/ARCHITECTURE.md P2.13.1). Build from the repository root:
#   docker build --build-arg VERSION=1.0.0 --build-arg FEATURE_LINE=2027.1 --build-arg FEATURE_LINE_DATE=2027-01-15 \
#                --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t smartcare/app:1.0.0-single-firm .
# Stages: deps -> build (next build + edition/test-key check) -> pack (prune + listing check) -> runner (what ships).
# The build FAILS if scripts/check-edition-build.mjs fails or if the packed tree holds sources, tests or source maps.

ARG NODE_VERSION=22

# ---- deps: install with the toolchain `canvas` needs when no prebuilt binary matches (cairo/pango headers) ----
FROM node:${NODE_VERSION}-bookworm-slim AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates python3 make g++ pkg-config \
      libcairo2-dev libpango1.0-dev libjpeg-dev libgif-dev librsvg2-dev \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---- build ----
FROM deps AS build
WORKDIR /src
COPY . .
# Baked in at build time. next.config.mjs inlines SMARTCARE_EDITION; the runtime environment cannot change it.
ENV SMARTCARE_EDITION=single-firm \
    SMARTCARE_STANDALONE=1 \
    NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
# Dummy, non-secret values so build-time module evaluation does not fail (same set as .github/workflows/ci.yml).
# Nothing connects to them and they are not copied into the final image (only this stage has them).
RUN JWT_SECRET_KEY=build-only-not-a-secret-build-only-not-a-secret \
    CRON_SECRET=build-only \
    CLIENT_IP_HEADER=x-real-ip \
    MONGODB_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' MONGODB_DB=build_only \
    MONGODB_TALLY_URI='mongodb://127.0.0.1:27017/?replicaSet=rs0' MONGODB_TALLY_DB=build_only_tally \
    MINIO_ENDPOINT=127.0.0.1 MINIO_PORT=9000 STORAGE_USE_SSL=false \
    MINIO_ACCESS_KEY=build-only MINIO_SECRET_KEY=build-only MINIO_PUBLIC_URL=http://127.0.0.1:9000 \
    WHATSAPP_API_VERSION=v21.0 \
    npx next build
# Proves the edition is inlined and no test license key is in the output. A non-zero exit fails the whole build.
RUN node scripts/check-edition-build.mjs single-firm
# `smartcare setup-code` needs scripts/lic/print-setup-code.ts without shipping TypeScript or tsx: compile it to one ESM file.
# Third-party packages stay external and resolve from /app/node_modules (the same copies the app uses).
# --alias:next/server=next/server.js: Node's ESM resolver needs the extension (next has no "exports" map), so a bare `next/server`
# import in an .mjs bundle fails with ERR_MODULE_NOT_FOUND before any code runs. The bundles are smoke-run in the next step.
RUN node_modules/.bin/esbuild scripts/lic/print-setup-code.ts --bundle --platform=node --format=esm --target=node22 \
      --packages=external --alias:next/server=next/server.js --tsconfig=tsconfig.json --outfile=/src/bin-out/print-setup-code.mjs
# `smartcare import` runs the SaaS -> lifetime importer (scripts/lic/import-firm.ts) the same way, through a tiny launcher.
RUN node_modules/.bin/esbuild docker/import-entry.ts --bundle --platform=node --format=esm --target=node22 \
      --packages=external --alias:next/server=next/server.js --tsconfig=tsconfig.json --outfile=/src/bin-out/import-firm.mjs

# ---- pack: the exact tree that ships, pruned and checked ----
FROM build AS pack
RUN set -eux; \
    mkdir -p /out/.next /out/bin; \
    cp /src/bin-out/print-setup-code.mjs /src/bin-out/import-firm.mjs /out/bin/; \
    cp -a .next/standalone/. /out/; \
    cp -a .next/static /out/.next/static; \
    cp -a public /out/public; \
    rm -rf /out/public/uploads; \
    find /out \( -name '*.map' -o -name '*.tsbuildinfo' \) -type f -delete; \
    find /out/node_modules \( -name '*.ts' -o -name '*.tsx' -o -name '*.mts' -o -name '*.cts' \) -type f -delete; \
    rm -rf /out/.git /out/.env /out/.env.*
# Fail the build if anything that must not ship is still there (rules: docker/verify-image-listing.mjs).
RUN find /out -type f | node docker/verify-image-listing.mjs --root /out
RUN du -sh /out; test -f /out/server.js

# ---- runner ----
FROM node:${NODE_VERSION}-bookworm-slim AS runner
# Runtime libraries for `canvas` (PDF and barcode rendering) plus fonts, and tini as PID 1. No compilers.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini \
      libcairo2 libpango-1.0-0 libpangocairo-1.0-0 libjpeg62-turbo libgif7 librsvg2-2 \
      fontconfig fonts-dejavu-core fonts-liberation fonts-noto-core \
 && fc-cache -f \
 && rm -rf /var/lib/apt/lists/*

ARG VERSION=0.0.0
ARG FEATURE_LINE=unknown
ARG FEATURE_LINE_DATE=unknown
ARG GIT_SHA=unknown
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="SmartCare (single-firm)" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      version="${VERSION}" \
      featureLine="${FEATURE_LINE}" \
      featureLineDate="${FEATURE_LINE_DATE}" \
      buildDate="${BUILD_DATE}" \
      gitSha="${GIT_SHA}" \
      edition="single-firm"

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    SMARTCARE_APP_VERSION="${VERSION}" \
    SMARTCARE_FEATURE_LINE="${FEATURE_LINE}" \
    SMARTCARE_FEATURE_LINE_DATE="${FEATURE_LINE_DATE}" \
    SETUP_CODE_FILE=/data/setup-code.txt
WORKDIR /app
# App code is owned by root and read-only to the runtime user (a code-execution bug cannot rewrite the server chunks).
COPY --from=pack /out/ /app/
# /data holds the setup code file and an optional license file; a named volume mounted here inherits this ownership.
# .next/cache is the only place Next may write at runtime.
RUN mkdir -p /data /app/.next/cache && chown node:node /data /app/.next/cache
VOLUME ["/data"]
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>r.json()).then(j=>process.exit(j.db==='ok'&&j.storage==='ok'?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
