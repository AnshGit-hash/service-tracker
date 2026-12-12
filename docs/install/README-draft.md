# SmartCare single-firm: install package (DRAFT, T-230)

Draft for the developers and the first install. T-232 writes the full guides (self-hosted, Founder-hosted, DNS/TLS, WhatsApp, SMTP, upgrades). Nothing here has been run on a real server yet (see "Not verified").

## What the package is

| File | Purpose |
|---|---|
| `Dockerfile` (repo root) | Builds the image with `SMARTCARE_EDITION=single-firm`, runs `scripts/check-edition-build.mjs` on the build, then packs only `.next/standalone`, `.next/static` and `public`. |
| `docker/docker-compose.yml` | `app`, `mongo` (single-node replica set `rs0`, keyfile and auth), `minio`, `minio-init` (buckets), `caddy` (automatic HTTPS). Only Caddy publishes ports 80/443. |
| `docker/Caddyfile` | HTTPS for the firm's domain. `/storage/<bucket>/*` goes to MinIO (GET/HEAD only), everything else to the app. |
| `docker/smartcare` | The CLI: `install`, `start`, `status`, `logs`, `backup`, `restore`, `setup-code`, `import`, `upgrade`. |
| `docker/tests/` | `upgrade-stub.sh` runs the upgrade, rollback, interruption, refusal and install checks against a fake `docker` (no containers). |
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

## Upgrade and release package (T-231, reworked after the T-231 review)

This file is internal (it is NOT shipped). The customer guides are `docs/install/README.md`, `INSTALL.md`, `WHATSAPP.md`, `EMAIL.md` and `OPERATIONS.md`; the release pipeline copies exactly those into the package.

### Folder layout

- The **install folder** (for example `/opt/smartcare`, the folder of a flat install made earlier) holds what belongs to THIS server and is never replaced by a release: `.env`, `secrets/`, `backups/`, `caddy-global.d/`, `.upgrade-state` (only during an upgrade), and the Docker volumes (kept by the fixed compose project name, `COMPOSE_PROJECT_NAME` in `.env`, which every command passes with `-p`).
- It also holds the **release files** of the installed version: `docker-compose.yml`, `Caddyfile`, `minio-init.sh`, `mongo-entrypoint.sh`, `mongo-init-app-user.sh`, `mongo-health.js`, `THIRD_PARTY.md`, `VERSION` and the `smartcare` CLI. They are what pins Mongo, Silo and Caddy.
- A **new release is unpacked into its own folder** (anywhere else, for example `/opt/smartcare-2027.1.1/`) and given to `./smartcare upgrade --package <that folder>`. The install folder is not touched until the backup is finished.
- Every backup also keeps a copy of the current release files in `backups/<time>/support/`, and the `.env` in `backups/<time>/env`. That is what a rollback puts back.

### Upgrade steps, in order

`./smartcare upgrade --package <folder> [--image <tarball|image>] [--yes] [--dry-run]` (`--image` alone changes only the app image and leaves the release files as they are). `./smartcare upgrade --recover [--yes]` puts an unfinished upgrade right (below).

1. Lock (a second backup, restore, import, start or upgrade is refused). Refuse if an earlier upgrade or restore did not finish.
2. Check the package folder (compose file present, same project name, accepted by `docker compose config` with this server's `.env`), and `SMARTCARE_UPGRADE_WAIT` (a whole number of seconds, default 600).
3. Load and check the images: `SHA256SUMS` must list and match every `images/*.tar` that is loaded; every image named in `images/bundle.env` must resolve; the app image must be single-firm and for this CPU type. A new build that takes over the installed image's name is tagged back to it when the upgrade is refused, cancelled or a dry run, so every installed image ID stays as it was.
4. Refuse a LOWER version (numbers compared as numbers, 2027.10 is above 2027.9; an equal version is allowed; an unreadable version only warns). The message names `./smartcare restore <backup> --with-support`. There is no override.
5. License coverage (below). A refusal ends here: nothing changed.
6. Confirm (not with `--yes`). `--dry-run` ends here.
7. Write `.upgrade-state` (step `stopped`) and the log file `upgrade-<time>.log` in the install folder (everything printed is also written there; read it if your connection drops), then **stop Caddy and the app** (the site is closed). Until the commit point (step 10) any error, Ctrl-C, SIGTERM or lost terminal runs the recovery.
8. Backup as a separate process (database, both buckets, app data through a one-off container, `.env`, keyfile, release files, `caddy-global.d/`). State `backed-up`.
9. State `swapped`. Copy the new release files in (each replaced atomically), migrate `.env` (storage app user for older installs, image name and version, third-party image names from `images/bundle.env`). Start database and storage, wait for `minio-init`, start the app alone and wait for health up to `SMARTCARE_UPGRADE_WAIT` (migrations run now). The wait ends early when the app container has restarted 3 times or its log says `[migrations] STARTUP STOPPED` (only lines written since this start are read, so an old line from an earlier run cannot fail a good start).
10. COMMIT, before the site opens: check that the running container is the new image, record the release-file checksums, replace the CLI (a new file, checked), remove `.upgrade-state`. From here a failure NEVER restores data. If Caddy then cannot open, the message says the new version is installed and healthy and to run `./smartcare start`.
11. Only now start Caddy: the site opens.

Recovery (automatic before the commit, or `./smartcare upgrade --recover`): in steps `stopped` and `backed-up` nothing was changed, so the old site is started again. In `swapped` it restores the backup's `.env` and release files, the old image (by its name, or by the saved `smartcare/app-rollback:*` tag if a new build took the name), then runs `smartcare restore <backup> --yes` as its **own process** and reads its exit code. Exit code 0 is reported as "rolled back" and the CLI exits 0; "nothing was lost" is printed only when the site (Caddy) stayed closed. Otherwise it says the rollback ALSO failed, keeps `.upgrade-state` and tells what to run. Ctrl-C during the recovery itself is ignored by design. `--recover` writes `upgrade-recover-<time>.log` too. When the upgrade stopped BEFORE anything was replaced (step `stopped` or `backed-up`, for example after power loss during the backup) it only starts the old site again: no question, no "site is OPEN" refusal, and it works even if the backup was never finished. After the swap it asks you to type `recover` (or pass `--yes`), shows when the backup was made, and REFUSES while the site is open (Caddy running), because it would replace newer data with the backup. A missing backup or an unreadable state file gives a message that says what to restore by hand, never silence. When the rollback worked but Caddy cannot open, it says so (not "back and running") and exits non-zero. A manual `restore` clears `.upgrade-state`.

### Restore

`./smartcare restore <backup> [--yes] [--with-support] [--project <name>] [--skip-safety-backup]`. Order: checksums and a free-disk check (the disk check only warns in a rollback or with `--skip-safety-backup`, so it never blocks a way back), close the site (Caddy and app), take a safety backup of the CURRENT data (kind `safety`; not in a rollback, and not again while an earlier restore is unfinished; if it fails the site is opened again on the untouched install, "nothing was replaced"), then with `--with-support` replace `.env` and the release files, write the marker `.restore-unfinished`, `mongorestore --drop`, then (only after that succeeded) drop collections that are not in the backup, restore files and app data, start the app, wait for health, remove the marker and `.upgrade-state`, open the site. The backup keeps the collection names as one JSON line in `collections-<db>.json` (Tally collections are named after companies: spaces, commas and non-Latin letters are fine); the names are only compared as strings. A list that cannot be used, does not match the restored data, or is empty skips the clean-up with a warning; it never stops a restore and never drops a collection whose name might have been misread. Older backups (no list) skip the step with a notice. If only Caddy cannot open, the exit code is 2 (also for `start`). While the marker exists `start`, `backup`, `upgrade` and `import` refuse and tell you to run the restore again. Restoring into a NEW folder refuses a project name that another folder or existing volumes already use; `--project <name>` gives a practice copy its own name (use another `HTTP_PORT`/`HTTPS_PORT`). `--project` is only for a restore into a new folder. `--with-support` also puts back `.env`, the release files, `caddy-global.d/` and the CLI (last, as a new file).

### Backup

A backup is written to `<time>.partial` and renamed when complete. `manifest.txt` records `kind=normal`, `upgrade` (taken by `upgrade`) or `safety` (taken by a manual restore); no kind line means normal. `--keep N` counts and removes only normal backups, always keeps the newest upgrade backup and the newest safety backup (older ones of those kinds are removed), and never runs while an upgrade or restore is unfinished. `upgrade` checks free disk space (about twice the size of the last backup) BEFORE it closes the site.

### Coverage rule

One function, `coverage_decision` in `docker/smartcare` (change a policy there only). Covered when any of: same feature line AND same feature-line date as the installed build (whatever its labels and the license say); a build labelled `securityPatch=true` on the installed line (a patch on an existing line; or when the installed line cannot be told, with a warning); or the license is `active` and the release's `featureLineDate` is on or before `updatesUntil`. The installed line comes from its label, else from its version (`2027.1.3` is line `2027.1`), else from `SMARTCARE_VERSION` in `.env`; the value `unknown` never matches. A license that is not `active` counts as no valid license.

A REVOKED license is reported by the app as state `active` with the problem code `REVOKED`. `license-coverage` prints that code (a stored revocation answer for the same license and sequence number wins over a wrong-domain problem, which the app reports first) and `coverage_decision` refuses rule 3 (newer feature lines) for it, even when the line is dated within `updatesUntil`; rules 1 and 2 (same line and date, or a patch on the installed line) still install. The message shown is: "This license is no longer active for new versions. Fixes for your current version can still be installed. Please contact your provider." The problem codes WRONG_DOMAIN and SUPERSEDED do not refuse anything. The updates check reads unsigned image labels and can be skipped by someone who controls the server: it is an agreement, not a lock.

The license is read with `/app/bin/license-coverage.mjs` from the new image (the owner-only `GET /api/license` needs a session a command line does not have).

### Not supported

Rolling back across a MongoDB or Silo feature version: the restore puts the old data back, but a database written by a newer major server may not start on the old one. Patches on an existing line must not bump those images. Collections that a failed migration created are removed by a rollback from a backup made by this version (not from an older backup, which has no collection list).

### Release package (`.github/workflows/release.yml`)

Tag `v<major>.<minor>.<patch>` = strict release, manual run = trial (same checks, warnings instead of errors). The feature line's date always comes from `docker/feature-lines.txt`; a third number above 0 is a patch on an existing line. The guards: production license key list not empty, commit on master with every CI check completed and the named jobs (Web, both Builds, Docker image) successful, no test-key material anywhere in the image, no `DRAFT` or `<FOUNDER` text and no dead links in the packaged guides, licence texts downloaded and checked. The package: `smartcare-<version>.tar.gz` (+ `.sha256`) with the CLI and release files, the five guides, `licenses/`, and `images/` (app image and the four pinned third-party images saved under local names `smartcare/bundle-<service>:<version>-<digest>`, `bundle.env` that points the compose overrides at them, `SHA256SUMS`). Before upload the workflow unpacks the finished package, removes all images and runs `./smartcare install` from it. Everything is x86-64 only. Actions are pinned by commit; the Node base image by digest. Send the package's SHA-256 to the firm through a different channel than the download.

### Install options added with the review round

- `install --project <name>` (or `COMPOSE_PROJECT_NAME`): the Docker project name, default `smartcare`. Install refuses a name that another folder on this server already uses, or whose volumes already exist. A second copy on one server needs its own name and its own `HTTP_PORT`/`HTTPS_PORT` (or a front proxy).
- `install --trusted-proxies "<ip or cidr> ..."` (or `SMARTCARE_TRUSTED_PROXIES`): writes `caddy-global.d/trusted-proxies.caddy` so Caddy believes `X-Forwarded-For` from those front proxies only (the real client address then reaches the app as `X-Real-IP`). Default: nothing is trusted.
- `install --public-url https://host[:port]` (or `SMARTCARE_PUBLIC_URL`): the address printed by install, status and restore. Use it when a front proxy serves a different port than `HTTPS_PORT`.
- `FOUNDER_HOSTED` in `.env` is passed to the app (empty by default).
- `restore <backup> --with-support`: also puts back the `.env`, release files, `caddy-global.d/` and the CLI saved in the backup.
- `install --trusted-proxies` refuses a range that matches everyone (`/0`) and warns about `private_ranges`.
