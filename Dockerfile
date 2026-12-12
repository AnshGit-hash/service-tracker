# syntax=docker/dockerfile:1
# SmartCare single-firm image (docs/ARCHITECTURE.md P2.13.1). Build from the repository root:
#   docker build --build-arg VERSION=1.0.0 --build-arg FEATURE_LINE=2027.1 --build-arg FEATURE_LINE_DATE=2027-01-15 \
#                --build-arg GIT_SHA=$(git rev-parse --short HEAD) -t smartcare/app:1.0.0-single-firm .
# Stages: deps -> build (next build + edition/test-key check) -> pack (prune + listing check) -> runner (what ships).
# The build FAILS if scripts/check-edition-build.mjs fails or if the packed tree holds sources, tests or source maps.

# The Node base image is pinned by digest (tag 22-bookworm-slim, looked up 2026-12-12), because this image goes to customers. Update the digest
# on purpose (for the OS and Node security fixes) and check the build; the tag in front of it is only a label for people.
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

# ---- deps: install with the toolchain `canvas` needs when no prebuilt binary matches (cairo/pango headers) ----
FROM ${NODE_IMAGE} AS deps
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
# Command-line tools run inside the final image, which has NO TypeScript, no tsx and only the node_modules that Next's file tracing
# kept for the server (bcrypt, mongodb, next/dist parts, canvas ... but not zod, minio, nodemailer, archiver). So each tool is
# compiled to ONE ESM file with every pure-JS dependency bundled in; only what the standalone tree really has stays external:
#   bcrypt (native) and mongodb. `next/server` is replaced by docker/next-server-shim.mjs because next/server.js is not in standalone.
#   The banner gives bundled CommonJS packages a `require`. The `pack` stage smoke-runs every bundle against the real /out tree.
#   smartcare setup-code -> print-setup-code.mjs, smartcare import -> import-firm.mjs (launcher docker/import-entry.ts),
#   smartcare upgrade -> license-coverage.mjs (launcher docker/license-coverage-entry.ts).
RUN set -e; \
    bundle() { node_modules/.bin/esbuild "$1" --bundle --platform=node --format=esm --target=node22 --tsconfig=tsconfig.json \
      --alias:next/server=./docker/next-server-shim.mjs --external:bcrypt --external:mongodb \
      --banner:js='import { createRequire as __smartcareCreateRequire } from "node:module"; const require = __smartcareCreateRequire(import.meta.url);' \
      --outfile="/src/bin-out/$2.mjs"; }; \
    bundle scripts/lic/print-setup-code.ts print-setup-code; \
    bundle docker/import-entry.ts import-firm; \
    bundle docker/license-coverage-entry.ts license-coverage

# ---- pack: the exact tree that ships, pruned and checked ----
FROM build AS pack
RUN set -eux; \
    mkdir -p /out/.next /out/bin; \
    cp /src/bin-out/print-setup-code.mjs /src/bin-out/import-firm.mjs /src/bin-out/license-coverage.mjs /out/bin/; \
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
# Smoke-run every tool against the real /out tree: each must load (no ERR_MODULE_NOT_FOUND / SyntaxError). No database is reachable
# here, so each stops at its own error (a refusal or a connection failure) after loading.
RUN set -e; for b in /out/bin/*.mjs; do \
      out="$(cd /out && MONGODB_URI='mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=300' MONGODB_DB=build_only node "$b" 2>&1 || true)"; \
      case "$out" in *ERR_MODULE_NOT_FOUND*|*ERR_REQUIRE*|*SyntaxError*|*"Cannot find module"*|*"Cannot find package"*|*"Dynamic require"*) echo "$b does not load:"; echo "$out"; exit 1 ;; esac; \
      echo "ok: $b loads"; \
    done

# ---- runner ----
FROM ${NODE_IMAGE} AS runner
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
# true for a patch build that only carries security fixes on an existing feature line (always installable, P2.13.4)
ARG SECURITY_PATCH=false
LABEL org.opencontainers.image.title="SmartCare (single-firm)" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.created="${BUILD_DATE}" \
      version="${VERSION}" \
      featureLine="${FEATURE_LINE}" \
      featureLineDate="${FEATURE_LINE_DATE}" \
      buildDate="${BUILD_DATE}" \
      gitSha="${GIT_SHA}" \
      securityPatch="${SECURITY_PATCH}" \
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
