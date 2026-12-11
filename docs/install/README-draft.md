# SmartCare single-firm: install package (DRAFT, T-230)

Draft for the developers and the first install. T-232 writes the full guides (self-hosted, Founder-hosted, DNS/TLS, WhatsApp, SMTP, upgrades). Nothing here has been run on a real server yet (see "Not verified").

## What the package is

| File | Purpose |
|---|---|
| `Dockerfile` (repo root) | Builds the image with `SMARTCARE_EDITION=single-firm`, runs `scripts/check-edition-build.mjs` on the build, then packs only `.next/standalone`, `.next/static` and `public`. |
| `docker/docker-compose.yml` | `app`, `mongo` (single-node replica set `rs0`, keyfile and auth), `minio`, `minio-init` (buckets), `caddy` (automatic HTTPS). Only Caddy publishes ports 80/443. |
| `docker/Caddyfile` | HTTPS for the firm's domain. `/storage/<bucket>/*` goes to MinIO (GET/HEAD only), everything else to the app. |
| `docker/smartcare` | The CLI: `install`, `status`, `logs`, `backup`, `restore`, `setup-code`. (`upgrade` is T-231.) |
| `docker/mongo-*.sh`, `docker/minio-init.sh` | Keyfile handling, app DB user, bucket creation and policies. |
| `docker/verify-image.sh`, `docker/verify-image-listing.mjs` | Checks a built image has no sources, tests, source maps or env files and that `canvas` draws. |

The package folder given to a firm contains: `smartcare`, `docker-compose.yml`, `Caddyfile`, `mongo-entrypoint.sh`, `mongo-init-app-user.sh`, `minio-init.sh`, and the image tarball `smartcare-image.tar` (made with `docker save`; the release pipeline in T-231 builds the folder).

## Bundled third-party images (offline install)

Each release (T-231) includes `docker save` tarballs of ALL pinned images: the SmartCare app, Silo (MinIO-compatible object storage), its client, MongoDB and Caddy, with a SHA-256 list. `smartcare install` loads every tarball it finds next to the script before starting the stack, so the server needs no internet access to Docker Hub for the images (Let's Encrypt still needs outbound access for HTTPS). Versions, licences and source locations: `docker/THIRD_PARTY.md`. In customer-facing text call the storage "MinIO-compatible object storage", not MinIO.

Status as of T-230: the install script loads `smartcare-image.tar` (the app) and pulls the others if absent; loading all tarballs is wired by T-231.

MongoDB 8 needs AVX (x86-64) or ARMv8.2-A (ARM). `install` stops with a clear message on an x86 CPU without AVX and warns on an older ARM CPU. On a VM, set the CPU type to `host`.

## Install on a clean server (2 vCPU, 4 GB RAM, 40 GB disk, Docker Engine with the compose plugin)

1. Point the domain's DNS A record at the server. Open ports 80 and 443.
2. Copy the package folder to the server and run:
   ```
   cd smartcare-package
   ./smartcare install --domain service.example.com --email admin@example.com --timezone Asia/Kolkata   # --email optional: certificate expiry notices
   ```
3. It generates every secret into `.env` (mode 600), loads the image, starts the stack, waits for health and prints the URL and the one-time setup code (from `/app/bin/print-setup-code.mjs`, the esbuild-compiled `scripts/lic/print-setup-code.ts`, which reads the code file the app writes at first boot).
4. Open the URL, enter the setup code, follow the wizard.
5. Copy `.env` and `secrets/mongo-keyfile` to a safe place off the server. A backup cannot be restored on a new server without them.

Test locally with `--domain localhost`: Caddy then uses its own local CA (the browser warns about the certificate).

## Day to day

```
./smartcare status                 containers, /api/health, disk, backups
./smartcare logs app               follow one service (app, mongo, minio, caddy); --no-follow for a snapshot
./smartcare backup --keep 14       mongodump + both buckets + app data + secrets into ./backups/<UTC time>, with SHA-256 sums
./smartcare restore backups/<time> replaces data with the backup (asks you to type 'restore')
./smartcare setup-code [--new]     show the setup code until the wizard is finished; --new issues a fresh one (runs the compiled /app/bin/print-setup-code.mjs)
```

Restore on a new server: install Docker, copy the package folder and the backup folder, then run `./smartcare restore <backup-folder>` WITHOUT running install first. With no `.env` present it takes the secrets from the backup. Backups contain secrets: keep them private.

Backups use `mongodump` of `smartcare` and `smartcare_tally` (one archive each, `mongo-<db>.archive.gz`; the admin database is not included; backups made before this change have a single `mongo.archive.gz`, which `restore` still accepts) while the app runs (not a point-in-time snapshot across the database and the files). Run them at a quiet hour.

## Storage

- Public bucket `smart-care`: anonymous GET of single objects only (no listing), reached through Caddy at `https://<domain>/storage/smart-care/<object>` (`STORAGE_PUBLIC_URL=https://<domain>/storage`).
- Private bucket `smart-care-private` (data exports): no anonymous policy. `minio-init` sets it and fails the stack start if it finds one. Caddy never routes to it. Check by hand: `docker compose run --rm mc -c 'mc alias set l http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc anonymous get l/smart-care-private'` (from `docker/`, `--profile tools` is implied by naming the service).
- MinIO's console is bound to 127.0.0.1 inside its container and not published.

## Build and verify the image (developer machine with Docker)

```
docker build --build-arg VERSION=1.0.0 --build-arg FEATURE_LINE=2027.1 --build-arg FEATURE_LINE_DATE=2027-01-15 \
  --build-arg GIT_SHA=$(git rev-parse --short HEAD) --build-arg BUILD_DATE=$(date -u +%FT%TZ) \
  -t smartcare/app:1.0.0-single-firm .
docker/verify-image.sh smartcare/app:1.0.0-single-firm
node docker/verify-image-listing.mjs --self-test          # rules check, no Docker
cd docker && SMARTCARE_DOMAIN=x JWT_SECRET_KEY=x CRON_SECRET=x SETTINGS_ENCRYPTION_KEY=x MONGO_ROOT_PASSWORD=x MONGO_APP_PASSWORD=x MINIO_ROOT_USER=x MINIO_ROOT_PASSWORD=x docker compose config -q
```

The `docker build` fails if `scripts/check-edition-build.mjs single-firm` fails (edition not inlined, or test key material in the output) or if the packed tree contains `.ts` sources, tests, source maps, env files or git data. Never push the image to a registry from a developer machine; the release pipeline (T-231) does that step.

`next.config.mjs` turns on `output: 'standalone'` only when `SMARTCARE_STANDALONE=1` (set by the Dockerfile), so the SaaS build and `next start` on smarttcare.com are unchanged.

## Not verified yet

Docker was not available on the machine where this was written. The Dockerfile, compose file and CLI were validated statically only (shellcheck, YAML parse, listing-rule self-test); see the report to the Manager for the exact list. The first real run must check: image build, `canvas` PDF render, replica-set start with keyfile, bucket policies, HTTPS issuance and the install timing.

## Added in the R3 fix round

- Object storage: the app uses a bucket-scoped service user (`MINIO_APP_USER` / `MINIO_APP_PASSWORD`, generated by `install`), never the Silo root account. `minio-init` creates it with a policy limited to the two buckets (object get/put/delete, multipart, list, and read of the bucket policy so the app can check that the export bucket is private). Installs made before this change need the two variables added and `minio-init` re-run; T-231 `upgrade` should do that.
- Import (US-019): `./smartcare import --from <export-folder> [--execute] [--undo <id>]` runs `/app/bin/import-firm.mjs` (compiled from `scripts/lic/import-firm.ts`) in a one-off container, folder mounted read-only, `--db smartcare` added unless given. Other flags are passed through unchanged. Dry run is the importer's default.
- `install` validates `--email`, `--timezone`, `--image` strictly (no line breaks or odd characters). `backup`/`restore` no longer put the Mongo root password in process arguments, and a failed backup removes its partial folder.
- The shipped compose file has no `build:` section and `pull_policy: never` for the app. Developers build with `-f docker-compose.yml -f docker-compose.build.yml`.
