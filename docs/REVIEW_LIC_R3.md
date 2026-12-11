# LIC Release 3 wave A: code and security review

- **Scope:** the uncommitted Release 3 wave A work on `feature/lic-r3`, on top of `16e03d8` (`git diff` plus untracked files):
  - T-210: `lib/services/directory.service.ts`, `app/api/directory/[code]/route.ts`, `app/api/firm-admin/connect-qr/route.ts`, issuer changes in `lib/services/licenseIssuer.service.ts`, `lib/modules/routes.ts`.
  - T-211: `lib/migrations/**`, `lib/version.ts`, `instrumentation.ts`, `lib/services/instance.service.ts`, `lib/license/install.ts`, `lib/license/revocation.ts`.
  - Follow-ups: `app/api/customer/pre-service-requests/route.ts` and `proxy.ts`.
  - T-212: `lib/services/firmTransfer.service.ts`, `scripts/lic/export-firm.ts`, `scripts/lic/import-firm.ts`, the newly exported `dataExport.service.ts` helpers.
  - T-220/T-221: `smart_care_flutter/lib/core/{instance_cert,trusted_keys,server_connect,api_client,session,whatsapp,entitlements}.dart`, `auth/{connect,login}_screen.dart`, `public/register_screen.dart`, `dashboard/**` changes.
  - T-225: `components/owner/connect-mobile.tsx`, `app/connect/page.tsx`, `components/branding/brand-provider.tsx`, the license version line, `firm-admin-dashboard.tsx`, `owner-administration.tsx`, and the `qrcode` dependency.
  - T-230: `Dockerfile`, `.dockerignore`, `docker/**`, `next.config.mjs`, and the `docker-image` job in `.github/workflows/ci.yml`.
- **Method:**
  - Code read against ARCHITECTURE P2.12-P2.14 (including P2.13.5), API.md L3/L4, PLAN T-210..T-230, DECISIONS 2026-12-11 and REVIEW_LIC_R2.md.
  - Threat model, as before: an outside attacker against both editions; a capable firm that owns its server; and the Founder or an operator making a mistake while running the scripts and the CLI.
- **Runs:**
  - `npx tsc --noEmit`: 15 errors, none in R3 production code.
    - 13 are the known pre-existing ones (`components/ui/chart.tsx`, `calendar.tsx`, `modals/product-form.tsx`, `lib/services/contact.service.ts`, `scripts/check-onsite-parts.ts`).
    - 1 is in QA's new `tests/lic/e2e/single-firm/r3-directory.e2e.test.ts`.
    - 1 is in `tests/lic/unit/single-firm-entitlements.test.ts`.
  - `npx eslint` on every new or changed R3 web file: 0 errors. The two scripts fall under the ignore pattern.
  - `shellcheck docker/smartcare docker/*.sh`: clean.
  - `flutter analyze`: 1 pre-existing warning (an unused import in `integration_test/batch2_retest_test.dart`). Nothing in R3 code.
  - I ran no DB tests (QA runs them in parallel), started no server, and built no image. Docker is not on this machine.
- **Date:** 2026-12-11
- **Verdict:** **APPROVE WITH FIXES.**
  - No Critical findings.
  - One High (H1) is in the Founder-run export, not in the shipped runtime. It must be fixed, and the Founder must decide the customer rule, before the first real SaaS-to-lifetime hand-over (T-235/T-236). It does not block merging wave A.
  - The Mediums are small and local.

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 1 |
| Medium | 6 |
| Low | 16 |

---

## What holds up (checked, no finding)

- **Directory lookup (T-210).**
  - The rate limit is counted before the lookup, so a throttled caller learns nothing.
  - Unknown, switched-off and malformed codes return the same 404 status and body, with `no-store`.
  - Only a malformed code skips the database, and the client already knows its code is malformed, so this leaks nothing.
  - A switched-off code and an unknown code are both one `_id` index lookup: no timing signal worth having behind 20 calls a minute.
  - The code space is 31^6 (about 8.9 × 10^8).
  - A failure of the limiter or the database gives 503. It fails closed.
  - The route answers 404 in single-firm, by the literal edition check and by the route table (`routes.ts:51`, `editions: SAAS`).
- **Directory writes.**
  - Only the issuer writes, inside the license transaction.
  - The upsert filters on `{_id: code, lid}`, so another license's code fails with a duplicate key, which maps to `DIRECTORY_CODE_TAKEN`. A code that was switched off stays reserved.
  - Revocation switches off every entry. A revoked license cannot be re-issued, so it cannot be switched back on.
- **Connect QR.** The single-firm origin comes from `APP_PUBLIC_URL` (`directory.service.ts:120`), never from the Host header. The code comes from the verified license only when its state is `active`. The roles are OW and FA.
- **Migration lock.**
  - `tryAcquire` is one upsert on `{_id: "boot", expiresAt: {$lt: now}}`, so a live lease turns into a duplicate-key error and returns `false`. There is no read-then-write race.
  - Records are written with `$setOnInsert` after `up`, and the list is re-read after the lock is taken.
  - Release is owner-scoped.
  - A failure exits before the license monitor starts.
  - SaaS never runs migrations.
- **Export is read-only.**
  - The `readOnlyDb` and collection proxies expose only `find`, `findOne` and `countDocuments`. No `aggregate`, so no `$out` or `$merge`.
  - Storage is stat and read only.
  - `--out` must be new or empty.
  - Staff hashes are re-attached only for `password` and only for `STAFF_ROLES`. OTPs, tokens and `fcmToken` stay stripped.
- **Paths in the transfer.**
  - Every file path read or written goes through `safeJoin` (`firmTransfer.service.ts:156-161`), which refuses anything that leaves `files/`. Both export and import use it.
  - At export, files must pass `isFirmObject` (rejects `..` and empty segments) or the legacy own-record rule.
  - URL rewriting touches only strings that start with a source storage base and whose key is in the export's `keyMap`. Everything else is left as it was and counted.
- **Import refusals.**
  - It refuses when:
    - the connected database name is not the one typed;
    - the edition is not single-firm (unless `--force`);
    - the target storage base is one of the source's bases;
    - a checksum or line count of a data file differs;
    - an id, email or phone clashes with an existing account;
    - the install holds more than the wizard's firm and owner (unless `--force`).
  - A document `_id` that already exists is never overwritten, `--force` included.
  - Imported into the source SaaS database by mistake, it is refused by the id clashes.
- **Flutter certificate check.**
  - The order matches the server: size and compact form, strict base64url, header exactly `{alg, kid, typ}` with EdDSA and the right `typ`, trusted `kid`, Ed25519 signature, and only then the strict payload parse.
  - The host must be in `domains` (`server_connect.dart:248`). Because the certificate is public, this host binding together with TLS is what stops a replay on another host, and it is enforced on connect and on the offline re-check.
  - `firmName` comes from the signed certificate, not from `/api/instance`.
- **Flutter token handling.**
  - In release builds the `baseUrl` setter refuses any origin that is neither SaaS nor verified (`api_client.dart:200-206`).
  - `connectServer` refuses while signed in.
  - `switchCompany` signs out, wipes the queue, entitlement caches and the stored server, then resets to SaaS.
  - At launch, a remembered server that no longer verifies also deletes the saved session, so a token is never sent to another host.
  - Every request, upload included, is built from `uri(path)` on the current base. No absolute server-supplied URL ever gets the bearer token.
  - The `/api/instance` probe is a separate, tokenless client.
  - Redirects cannot defeat the check, because the certificate is bound to the host the app asked for, not the one that answered.
- **Test keys in the app.**
  - `kProductionPublicKeys` is empty, and `registerTestPublicKey` throws when `kReleaseMode` or when `FLUTTER_TEST` is not set.
  - No file in `lib/` holds a PEM or calls the hook. The fixtures live in `test/support/`.
- **Docker exposure.**
  - Only Caddy publishes ports (80/443). Mongo and Silo are on the internal network only.
  - The Silo console listens on `127.0.0.1:9001` inside its container.
  - Caddy forwards only GET and HEAD under `/storage/<public bucket>/*`. Listing, policy reads and the private bucket are refused by Silo's anonymous policy (GetObject only), and `minio-init.sh` fails the start if the private bucket has any anonymous policy.
  - Caddy overwrites `X-Real-IP` and the app trusts only that header.
  - The app connects to Mongo as a `readWrite`-only user. The keyfile and the auth set-up are correct.
- **CLI.**
  - `--domain` is validated to `[a-z0-9.-]`.
  - `.env`, `secrets/` and backups are written under `umask 077` / `chmod 600`.
  - Install refuses to overwrite an existing `.env`.
  - Restore checks SHA256SUMS and refuses a backup made with other secrets.
  - shellcheck is clean, and every variable is quoted.
- **Image.**
  - It is multi-stage. Dummy build values never reach the runner.
  - The listing check fails the build on sources, tests, maps, env files or key files.
  - It runs as `node` under tini.
- **CI job.**
  - It runs on `pull_request` with `permissions: contents: read`, no secrets and no push.
  - SHAs are passed through `env`, not interpolated into the script. A fork's PR gets a read-only token.
- **SaaS parity (runtime).**
  - The proxy, instrumentation and migrations all return early in SaaS.
  - Standalone output is opt-in (`SMARTCARE_STANDALONE=1`).
  - `/api/health` only gains a field.
  - The issuer change is master-admin only.
  - The UI and request deltas are listed in L13.

---

## High

### H1. The export carries other people's SaaS customer accounts, chosen by the firm's own contact list
- **Where:** `lib/services/firmTransfer.service.ts:276-283` (and `258`, where contact phones are collected)
- **Scenario:**
  - Customers are SmartCare-wide accounts, not the firm's. The export takes every `role: "customer"` user whose last 10 phone digits match any phone in the firm's `contacts`, and writes the whole document minus secrets: name, email, address, area, pincode, created date and any other profile fields.
  - The firm controls its contacts. A contact added for any reason (a dealer, a supplier, a number typed by mistake), or added on purpose, pulls that person's SmartCare account onto a server the firm runs itself, outside SmartCare's control, and that person never agreed to it.
  - On the new install the account also exists without the person's knowledge, and "Forgot password" on that server can take it over by OTP to their phone. This is a privacy and legal (DPDP) exposure that the Founder carries, because SmartCare is the data fiduciary for those accounts.
  - It also brings little: customers must reset their password anyway, so they could just as well register on the new server.
- **Fix (Founder decision; recommended answer first):**
  1. Carry only customers that the firm's own records reference by id (`preServiceRequests.customerUserId` and any other `customerUserId` field in the carried collections). Do not match by phone.
  2. Keep an allow-list of fields only (`_id, name, phone, email, role, status, createdAt`). Drop address, area and pincode unless the firm's own records already hold them.
  3. Alternatively, carry no customers at all and let them sign up on the new server (pre-RMAs expire in 5 days).

  Write the rule into P2.14 and PRD US-019.
- **Owner:** backend (and Founder for the rule)

---

## Medium

### M1. A database that is not reachable yet at boot is reported as a half-done migration and the operator is told to restore a backup
- **Where:** `lib/migrations/index.ts:28-36`, `instrumentation.ts:11-17`
- **Scenario:**
  - `migrateAtBoot` catches every error, including a connection error from `connectToDatabase()` or `appliedIds()` before any migration ran, and logs `The database may be partly upgraded. Restore the backup ... (smartcare restore)`.
  - After a host reboot, Docker restart policies start all containers without the compose `depends_on` order, so the app routinely boots before Mongo is primary.
  - The container then exits, restarts and eventually comes up, but the log tells the firm to restore. A restore replaces everything written since the last backup. Before R3, the app simply started and retried.
- **Fix:**
  - Treat "cannot reach the database" separately: retry with backoff (for example every 5 s for up to 5 minutes) and log `database not reachable yet, retrying`.
  - Print the "partly upgraded / restore" text only when a migration's `up` actually started (`MigrationError` with a `migrationId`).
  - Never tell the operator to restore when no step had started.
- **Owner:** backend

### M2. The app talks to object storage with the Silo root account
- **Where:** `docker/docker-compose.yml:39-40` (`MINIO_ACCESS_KEY: ${MINIO_ROOT_USER}`, `MINIO_SECRET_KEY: ${MINIO_ROOT_PASSWORD}`)
- **Scenario:**
  - The app needs only object get, put, stat and remove on two buckets. With the root credentials, any app-level compromise (SSRF to the internal endpoint, RCE, or a leaked env) gives full admin of Silo.
  - That means changing bucket policies (making `-private` public, which exposes the data-export zips), creating users, and deleting every bucket.
  - The R2 export design relies on the private bucket staying private.
- **Fix:**
  - In `minio-init.sh`, create a service user `smartcare-app` with a policy limited to `s3:GetObject, PutObject, DeleteObject, GetBucketLocation, ListBucket` on `arn:aws:s3:::<bucket>{,/*}` and `<bucket>-private{,/*}`.
  - Generate its password in `smartcare install`, and pass only it to `app`.
  - Keep root for `minio-init` and the `mc` tools profile.
- **Owner:** devops

### M3. An import that is interrupted cannot be rolled back or resumed
- **Where:** `lib/services/firmTransfer.service.ts:548-567` and `619-623`
- **Scenario:**
  - Rollback runs only from the `catch`. Ctrl-C, an SSH drop, an OOM kill or a reboot during `insertCollection` leaves a partial import with no `firmImports` record.
  - A re-run is refused as "not empty". `--force` is refused because the ids already exist, which is correct, but there is no command that undoes the run.
  - The only way out is to wipe the database and redo the wizard, on the day of the cut-over.
- **Fix:** add `import-firm.ts --undo --from <dir>`. Because `_id`s are kept, the export itself lists exactly what was inserted. It should:
  - delete, per collection, the documents whose `_id` is in the export file and whose `firmId` is the wizard firm (or whose role is customer or staff, for `users`);
  - delete the counters it renamed;
  - unset the firm fields that were filled.

  Also write a `firmImports` record with `status: "running"` before the first insert, and set it to `done` at the end, so a half run is visible. A SIGINT handler that runs `rollback` would also help.
- **Owner:** backend

### M4. The export folder holds password hashes and every customer's personal data with default permissions
- **Where:** `lib/services/firmTransfer.service.ts:198-199`, `245-246`, `304-305`, `329-332` (`mkdir`, `writeFile` and `createWriteStream` without `mode`)
- **Scenario:**
  - The folder gets 0755 directories and 0644 files under a normal umask. It holds bcrypt hashes of every staff member and all of the firm's customer records and files.
  - It is written on the SaaS host and then copied to the firm's server, where any local account or backup agent can read it.
  - Nothing tells the operator to delete it after the import.
- **Fix:**
  - `mkdir(..., { recursive: true, mode: 0o700 })`, and `mode: 0o600` on every file written (`writeFile`, `createWriteStream`).
  - Print "this folder contains password hashes and personal data; delete it after the import" at the end of the export and of the import.
- **Owner:** backend

### M5. The import cannot run on a packaged install
- **Where:** `Dockerfile:42-45` (only `print-setup-code` is compiled), `docker/smartcare:383-396` (no `import` command). ARCHITECTURE P2.14 step 2 says `smartcare import <dir>` runs `import-firm.ts` inside the image.
- **Scenario:**
  - The image deliberately ships no `.ts` and no `tsx`, and Mongo and Silo are not published. On a real lifetime install, the Founder therefore has no supported way to run T-212: they would need a source checkout, Node and tsx on the host, plus temporary access to the internal network.
  - The acceptance for US-019 cannot be met on the packaged product.
- **Fix:**
  - Bundle `scripts/lic/import-firm.ts` with esbuild into `/app/bin/import-firm.mjs`, the same way as `print-setup-code`.
  - Add `smartcare import <dir> [--execute]`, which bind-mounts the folder read-only, runs a one-off `app` container on the internal network, and passes `--db smartcare --uri` from the app's environment.
  - If this is meant for wave B (T-231/T-232), record it there explicitly.
- **Owner:** devops (CLI, image) with backend

### M6. A crash during a migration blocks the next boot for up to 15 minutes, and a step longer than the lease can run twice
- **Where:** `lib/migrations/runner.ts:59-73`, `75-78`, `118-136`
- **Scenario:**
  - The lock owner is a fresh `randomUUID()` per process. When the container dies mid-migration, the restarted process does not recognise its own lock and waits for the 15-minute lease to expire.
  - Meanwhile the app is unhealthy, Caddy (which depends on `app: service_healthy`) may not start, and a future `smartcare upgrade` health wait may roll back.
  - Separately, the lease is renewed only between steps. A single `up` longer than 15 minutes (an index build on a large collection) lets a second instance take the lock and run the same step at the same time.
- **Fix:**
  - Store the host or container id (`os.hostname()`) with the lock, and let the same host take its own lock over at once.
  - Renew the lease on a timer (every `leaseMs / 3`) while `up` runs, and abort if a renewal fails.
  - Document that a migration must finish well inside the lease, or set the lease per migration.
- **Owner:** backend

---

## Low

### L1. The Mongo root password is visible in process arguments
- **Where:** `docker/docker-compose.yml:71` (healthcheck every 5 s), `docker/smartcare:261`, `349` (`-p "$MONGO_INITDB_ROOT_PASSWORD"`). Also `mc alias set ... "$MINIO_ROOT_PASSWORD"` in `minio-init.sh:7` and `smartcare:268`, `355`.
- **Scenario:**
  - Processes in containers are visible in the host's `ps`. Any local user on the server can read the root password from the healthcheck's `mongosh` arguments, which appear every 5 seconds.
- **Fix:**
  - The healthcheck needs no credentials for `db.hello()`. Move `rs.initiate` into the entrypoint or an init step, and make the check `mongosh --quiet --eval 'quit(db.hello().isWritablePrimary ? 0 : 1)'`.
  - For dump and restore, use `--config` with a 0600 YAML file holding the password, or the `MONGODB_URI` env form inside `sh -c`.
  - For `mc`, use `MC_HOST_local=http://user:pass@minio:9000` in the environment.
- **Owner:** devops

### L2. `--email` and `--timezone` are not validated tightly enough for the files they are written into
- **Where:** `docker/smartcare:112`, `147`, `157`
- **Scenario:**
  - The email regex accepts `{`, `}`, `"`, `#` and `;`, and the value is written raw into a Caddyfile (`email %s`). `a@b.c}` breaks the Caddy config, and the site stays down.
  - `--timezone` is not validated at all and goes into `.env` as `BUSINESS_TIMEZONE=$tz`. A value with a newline (`$'x\nSMARTCARE_IMAGE=other'`) adds or overrides `.env` keys.
  - Only an operator with shell access can do either, but install guides get copy-pasted.
- **Fix:**
  - Email: `^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$`.
  - Timezone: `^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$`, then check it exists under `/usr/share/zoneinfo` when present.
  - Reject any value that contains a newline before writing `.env`.
- **Owner:** devops

### L3. The directory limit has no global cap and counts each IPv6 address separately
- **Where:** `lib/services/directory.service.ts:57-60`
- **Scenario:**
  - 20 lookups a minute per IP. One IPv6 /64 holds 2^64 addresses, so a single host can enumerate without limit.
  - The leak is small (legal name plus domain of active codes, both close to public), which is why this is Low.
  - On SaaS, if neither `CLIENT_IP_HEADER` nor a proxy-overwritten `x-real-ip` is in place, `x-real-ip` is client-controlled and per-IP limits can be bypassed (the R2 notes apply).
- **Fix:**
  - Key IPv6 addresses by their /64.
  - Add a global rule (for example 2,000 a minute, `subject: "all"`), as the setup wizard has.
  - Confirm that `CLIENT_IP_HEADER` is set on smarttcare.com.
- **Owner:** backend

### L4. The connect QR accepts an `http://` `APP_PUBLIC_URL`
- **Where:** `lib/services/directory.service.ts:117-125`
- **Scenario:** an install with `APP_PUBLIC_URL=http://...`, or with a host that is not in the license, shows a QR that the app always refuses ("Only secure (https)..." or "not licensed at this address"). The owner gets no hint why.
- **Fix:** refuse anything other than https with 503 `PUBLIC_URL_MISSING` (or a new `PUBLIC_URL_NOT_HTTPS`). When the license is active and the host is not in `domains`, add a `warning` field.
- **Owner:** backend

### L5. `--force` also lifts the edition check, and the target firm falls back to the oldest firm
- **Where:** `lib/services/firmTransfer.service.ts:417-422`, `428`
- **Scenario:**
  - With `--force` on a multi-firm database that is not the source (a staging copy, another SaaS database), `wizardFirmId` has no `installState` and maps the export onto whichever firm is oldest.
  - The import then patches that firm's empty fields and inserts the staff into it.
- **Fix:**
  - Never let `--force` lift the edition check.
  - Require `installState.setup.firmId`, and drop the "oldest firm" fallback.
- **Owner:** backend

### L6. `files.json` and `firm.json` are not covered by the manifest checksums, and the import does not re-check file keys
- **Where:** `lib/services/firmTransfer.service.ts:136-137`, `303-305`, `388-394`, `570-578`
- **Scenario:**
  - A damaged or edited `files.json` can change which keys are written to storage, including keys with `..` or outside `<folder>/<firm>/`. A damaged `firm.json` changes the firm patch.
  - Both still pass the "checksums verified" step.
- **Fix:**
  - Add both files to `manifest.sha256` and verify them in `preflight`.
  - In `copyToTarget`, re-check each key with `isFirmObject(key, sourceFirm)`, or with the legacy shape (no `..`, `.` or empty segment), before writing.
- **Owner:** backend

### L7. `--firm` is checked with `ObjectId.isValid`, which accepts 12-character strings and upper-case hex
- **Where:** `lib/services/firmTransfer.service.ts:228-230`, `284`, `314`
- **Scenario:**
  - An upper-case id finds the firm, because the ObjectId is equal. But the counter regex `:${input.firmId}:` and `isFirmObject(key, firmId)` compare text against lower-case values, so counters and files are silently skipped.
  - After import, numbering restarts from 1, giving duplicate challan, installation and on-site numbers.
- **Fix:** require `/^[a-f0-9]{24}$/i`, then use `firmOid.toHexString()` everywhere after that.
- **Owner:** backend

### L8. The import ignores the license limits
- **Where:** `lib/services/firmTransfer.service.ts:533-567`
- **Scenario:** a firm whose license allows 10 employees imports 40. The install then runs over its limits, and the next create is refused with a confusing message.
- **Fix:** in the dry run, compare the staff and branch counts with the installed license's `limits`, and warn or refuse unless the Founder passes `--over-limits`.
- **Owner:** backend

### L9. The backup leaves a partial folder when a step fails through `die`
- **Where:** `docker/smartcare:257`, `262`
- **Scenario:** the `ERR` trap does not fire on `exit` from `die` (an empty dump), so a half backup stays behind and `status` counts it as the "latest".
- **Fix:** use `trap '...' EXIT` with a success flag, or call the cleanup inside `die` while a backup is running.
- **Owner:** devops

### L10. The app code in the image is owned by the runtime user
- **Where:** `Dockerfile:98` (`COPY --chown=node:node /out/ /app/`)
- **Scenario:** a code-execution bug in the app could rewrite `.next/server` chunks and persist across restarts.
- **Fix:** copy as root (`COPY --from=pack /out/ /app/`) and keep only `/data` owned by `node`.
- **Owner:** devops

### L11. The shipped compose file still has a `build:` section pointing at `..`
- **Where:** `docker/docker-compose.yml:15-18`
- **Scenario:** on a firm's server, `docker compose up` with a missing image tries to build from the parent folder of the package (for example `/opt`) and fails with a confusing error.
- **Fix:** move `build:` into a dev-only override file (`docker-compose.build.yml`), and set `pull_policy: never` on `app` in the shipped file.
- **Owner:** devops

### L12. CI never starts the stack
- **Where:** `.github/workflows/ci.yml` (job `docker-image`)
- **Scenario:**
  - Only `docker compose config` is checked. The first-start path has never been executed: Mongo init with the keyfile, the app user created by a plain `mongosh` inside the init hook, `rs.initiate` in the healthcheck, Silo policies, and the app becoming healthy.
  - The dev machine has no Docker either.
- **Fix:** add a step that runs `smartcare install --domain localhost --yes` (with `tls internal` in Caddy for CI) and checks `/api/health` through Caddy, then runs `backup` and `restore`. This is T-235 material, but it is cheap to add now.
- **Owner:** devops

### L13. SaaS parity: visible changes beyond the directory route
- **Where:**
  - `components/dashboards/firm-admin-dashboard.tsx:1156` (`<ConnectMobile />` in the Employees tab, both editions);
  - `app/connect/page.tsx` (a new public page on smarttcare.com);
  - `app/api/firm-admin/connect-qr` (a new SaaS route);
  - `qrcode` in the SaaS firm-admin bundle;
  - `app/api/customer/pre-service-requests/route.ts:18` (a non-string `firmId` now gets 400 "Missing required fields" in SaaS instead of flowing on as before).
- **Scenario:**
  - The brief says nothing should change for smarttcare.com except the directory route. All of the above are harmless and partly documented (API.md L4 "both editions").
  - Even so, every SaaS firm admin now sees a "Connect the mobile app" card with a QR for smarttcare.com.
- **Fix:** confirm with the Founder that this is intended. If not, render `ConnectMobile` only when `isSingleFirm()`, and load `qrcode` with a dynamic import.
- **Owner:** frontend (and backend for the pre-RMA line)

### L14. The company logo can come from any https host
- **Where:** `smart_care_flutter/lib/core/server_connect.dart:322-327`
- **Scenario:** `/api/instance` on a verified server can name a logo on any third-party host. The app then fetches it at every sign-in screen, which lets that third party track the device. The firm itself is trusted, so this is minor.
- **Fix:** accept only logo URLs whose host is covered by the certificate, or the connected origin.
- **Owner:** mobile

### L15. The import's rollback can hide the original error
- **Where:** `lib/services/firmTransfer.service.ts:563-566`
- **Scenario:** if `rollback` itself throws (for example the database went away), the operator sees the rollback error, and neither the cause nor the fact that the rollback was incomplete.
- **Fix:** wrap `rollback` in try/catch. Report both errors, and say plainly "the rollback did not finish; run --undo" (M3).
- **Owner:** backend

### L16. A connected server whose license moved off this host keeps working from the cached certificate
- **Where:** `smart_care_flutter/lib/core/session.dart` (`_refreshServer`), `server_connect.dart:285-289`
- **Scenario:** when the online refresh fails with `wrongServer`, `badCertificate` or `noCertificate`, the error is swallowed and the old certificate is kept indefinitely. This is by design for offline use, but there is no signal to the user.
- **Fix:** keep the cached record on network errors only. On a definite `wrongServer` or `badCertificate` from a live answer, show a banner, and after N days ask the user to reconnect.
- **Owner:** mobile

---

## Top 3 must-fix

1. **H1 (backend + Founder):** carry only customers that the firm's records reference by id, with an allow-list of fields, or carry none. Decide this before the first real hand-over.
2. **M1 (backend):** at boot, retry when the database cannot be reached instead of exiting with "restore the backup".
3. **M2 (devops):** give the app a bucket-scoped Silo user instead of root.

Next in line: M3 (`--undo` for the import) and M5 (the import must be runnable on the packaged install) before T-235.

## Assumptions

- The import is always run by the Founder or a trusted operator, so an export folder deliberately edited by an attacker is treated as defence-in-depth (L6), not as a High.
- The SaaS deployment sets `CLIENT_IP_HEADER`. If it does not, L3 grows to Medium for the directory, and the same applies to the other per-IP limits.
- Wave B (T-231/T-232/T-235) is where upgrade, rollback and the end-to-end rehearsal land. M5 and L12 may be scheduled there, but they should be tracked explicitly.

---

## Re-review (fix round)

- **Scope:** the same uncommitted tree after the owners' fix round. I re-read every file the fixes touch:
  - `firmTransfer.service.ts`, `import-firm.ts`, `docker/import-entry.ts`;
  - `lib/migrations/{index,runner}.ts`, `directory.service.ts`, the pre-RMA route;
  - `connect-mobile.tsx`, `license-notices.tsx`, `next.config.mjs`;
  - `Dockerfile`, `docker/**` (compose, build override, `minio-init.sh`, `mongo-health.js`, `smartcare`), the CI `docker-image` job;
  - Flutter `server_connect.dart`, `session.dart`, `login_screen.dart`.
- **Runs:**
  - `npx tsc --noEmit`: only the 13 pre-existing errors; the two QA test-file errors are gone.
  - `npx eslint` on the changed web files: clean.
  - `shellcheck docker/smartcare docker/*.sh`: clean.
  - `flutter analyze`: the one pre-existing warning only.
  - No DB tests (QA is re-testing) and no Docker run.
- **Verdict:** **APPROVE WITH FIXES.**
  - Every original finding is resolved, or resolved with a note.
  - The fixes introduce three new Mediums (N1-N3), all small:
    - N1: `smartcare import` cannot read a 0700 export folder.
    - N2: the CI job's dummy `.env` no longer satisfies compose, so the new smoke-up never runs.
    - N3: one client can exhaust the directory's global cap for everyone.
  - The fixes also introduce five new Lows.

### Status of the original findings

| ID | Status | Notes |
|---|---|---|
| H1 | Resolved | Customers come only from ObjectIds under keys matching `/user\|customer/i` in the firm's own records, filtered to `role: "customer"`, reduced to `_id, name, phone, email, role, status, createdAt` with `firmId: null`. On the heuristic, see N7. |
| M1 | Resolved | `connectWithRetry` pings with backoff (2 s doubling to 10 s, 2 minutes in total). The "restore the backup" advice appears only for a `MigrationError` with a `migrationId`. `connectToDatabase` does not cache a failed connect, so retries are real. |
| M2 | Resolved | The policy JSON is correct and least-privilege. See "Silo policy" below. |
| M3 | Resolved | There is a `firmImports` record `status: "running"` and a write-ahead `firmImportLog` per batch and per file. A new import is refused while a run is unfinished. `--undo` is limited to `running` records. See "`--undo` safety" below and N8. |
| M4 | Resolved | 0700 directories and 0600 files throughout, plus a `chmod` of `--out`. The operator is told to delete the folder after the import. This introduces N1. |
| M5 | Resolved, except N1 | `docker/import-entry.ts` is bundled to `/app/bin/import-firm.mjs`. `smartcare import` runs it in a one-off `app` container with `SMARTCARE_EDITION=single-firm` and the folder mounted read-only. |
| M6 | Resolved | The lease is 60 s, with a heartbeat every 20 s while `up` runs. A lost heartbeat refuses to record the step. A crashed run blocks the next boot for at most 60 s. |
| L1 | Resolved | `mongo-health.js` authenticates from the environment only when it must initiate the replica set. Dump and restore use a 0600 `--config` YAML written by the shell builtin `printf`. `mc` uses `MC_HOST_local`. |
| L2 | Resolved | `no_newline`, `valid_email`, `valid_timezone` (checked against zoneinfo when present) and `valid_image`. |
| L3 | Resolved, with N3 | IPv6 addresses are counted per /64, and there is a global cap of 2,000 a minute. |
| L4 | Resolved | Only https is accepted; otherwise 503 `PUBLIC_URL_NOT_HTTPS`. |
| L5 | Resolved | `--force` no longer lifts the edition check. The target is `installState.setup.firmId` only, with no fallback. |
| L6 | Resolved | `firm.json` and `files.json` are hashed in the manifest and checked before use. `allowedKey` re-checks every included key. `firm.json`'s `_id` and the first `firmId` of every file must match `source.firmId`, and every document is checked at insert. |
| L7 | Resolved | `parseFirmId` requires 24 hex characters and lower-cases them. `readManifest` refuses an id that is not lower case. |
| L8 | Resolved | The limits come from the installed license (`installedLimits`). `--over-limits` skips the check. |
| L9 | Resolved | The partial backup is removed by an `EXIT` trap, so it also runs after `die`. |
| L10 | Resolved | The app code is owned by root. Only `/data` and `.next/cache` belong to `node`. |
| L11 | Resolved | `pull_policy: never`. The `build:` section moved to `docker-compose.build.yml`. |
| L12 | Resolved in intent, blocked by N2 | The smoke-up step is good: it runs install, health through Caddy, the private-bucket probe, an "app key cannot set a policy" check, backup and restore. |
| L13 | Resolved for the QR card | `ConnectMobile` renders `null` outside single-firm. `qrcode` is still imported statically, which is negligible. In SaaS, the pre-RMA route still answers 400 for a non-string `firmId`; I accept this as a harmless tightening, for the Founder to note. |
| L14 | Resolved | The logo must be https, with no user info, on the connected host or a host the certificate covers. |
| L15 | Resolved | A failed rollback reports both errors and prints the `--undo` command. |
| L16 | Resolved, with N4/N5 | `wrongServer`, `badCertificate`, `noCertificate` or another `lid` in a live answer raise `ServerChangedException`. The session signs out, keeps the queue, and the login form is replaced by "Reconnect". |

### Silo policy (M2)

`docker/minio-init.sh:22-34` grants these, and nothing else:
- object actions `GetObject`, `PutObject`, `DeleteObject`, `AbortMultipartUpload` and `ListMultipartUploadParts` on `<bucket>/*` and `<bucket>-private/*`;
- bucket actions `ListBucket`, `GetBucketLocation`, `ListBucketMultipartUploads` and `GetBucketPolicy` on the two bucket ARNs.

There is no `PutBucketPolicy`, `DeleteBucketPolicy`, `CreateBucket`, `DeleteBucket` or `admin:*`. Each grant is needed:
- `ListBucket` is required by `bucketExists` (HEAD bucket), used in `dataExport.service.ts:65` and `ownerSettings.service.ts:275`.
- `GetBucketPolicy` is read-only and serves the export bucket's privacy check.

`makeBucket` in `ensureExportBucket` would now fail for the app. That is fine, because `minio-init` creates both buckets and compose ties `STORAGE_PRIVATE_BUCKET` to `<bucket>-private`. `policy create`, `user add` and `attach` are all safe to re-run on every `up`. The CI smoke step checks that the app key cannot set an anonymous policy.

### `--undo` safety (M3)

- **Documents.** Undo cannot delete a document that existed before the import:
  - every batch is checked with `countDocuments({_id: {$in}})` **before** its ids are logged and inserted (`firmTransfer.service.ts:697-700`);
  - imported account ids that clash with existing users are refused in preflight;
  - undo deletes by the logged `_id`s only, and only for a `running` record.

  The remaining ways it can remove something it should not are operator timing, not logic. They are listed in N8.
- **Files.** A key is logged before it is written. Every key passed `allowedKey` and is under `<folder>/<wizard firm>/...`. All upload names carry random or time-based parts, so a clash with a pre-existing object (the wizard's logo is `branding/logo-<ts>`) is not realistic.
- **Firm fields.** `firmKeysSet` is recorded before the patch, and undo unsets exactly those keys (see N8 for edits made after a crash).

### H1 heuristic: can it miss customers or pull the wrong ones?

- **Wrong ones: none found.**
  - Only `_id`s of `role: "customer"` users are fetched, so staff, service-center and master ids under `*UserId` keys are dropped.
  - All user references in the services are written as `new ObjectId(...)`. No firm-facing API I found lets a firm store an arbitrary customer id in its own records.
  - Even if one did, the carried data is now only name, phone and email.
- **Misses: by design, but large.**
  - In SaaS, a customer reaches a firm's RMAs through a **phone match** against `contacts` (`customer.service.ts:54-69`), not through an id. Only pre-RMAs store `customerUserId`. In practice, the export carries the customers with a pre-RMA (these expire after 5 days) plus the rare customer id kept in a `*UserId` audit field.
  - Ids under a nested key that does not itself name a user (`customer: { _id }`, `requester: { id }`) or stored as strings would also be missed. None exist today.
  - This loses no data: contacts and RMAs travel, and a customer who signs up on the new server with the same phone sees their history.
  - Still, the Founder and the firm should expect that almost every customer must sign up again. See N7.

### New findings

#### N1 (Medium). `smartcare import` cannot read the export folder that M4 now makes 0700/0600
- **Where:** `docker/smartcare:400-409`, `lib/services/firmTransfer.service.ts:222-223`, `270-274`
- **Scenario:**
  - The importer runs in the `app` image as `node` (uid 1000).
  - The export folder is now 0700 with 0600 files. Once it has been copied to the firm's server (usually by `root`, or by an admin user whose uid is not 1000), the container cannot read `manifest.json`.
  - Every packaged import fails with "has no readable manifest.json. It is not a finished export." The CI smoke-up does not run `import`, so nothing catches this.
- **Fix:**
  - In `cmd_import`, run the one-off container as the folder's owner: `run+=(--user "$(stat -c '%u:%g' "$from")")`. The app code is root-owned and world-readable, so it still loads.
  - Or copy the folder into a temporary volume owned by `node`.
  - Add a `smartcare import --from <fixture>` dry run to the CI smoke-up, using an export made by `export-firm.ts` against the CI database or a checked-in fixture.
- **Owner:** devops

#### N2 (Medium). The CI dummy `.env` is missing `MINIO_APP_USER` and `MINIO_APP_PASSWORD`, so `docker compose config` fails and the new smoke-up never runs
- **Where:** `.github/workflows/ci.yml`, step "docker compose config with a dummy .env"; `docker/docker-compose.yml:39-40`, `108-109` (`${MINIO_APP_USER:?}`, `${MINIO_APP_PASSWORD:?}`)
- **Scenario:**
  - Compose refuses with "required variable MINIO_APP_USER is missing a value". The step fails, and so does the job on every PR that touches the image.
  - Every later step is skipped, including the L12 smoke-up. The fix for L12 has therefore never run.
- **Fix:** add `MINIO_APP_USER=ci-app` and `MINIO_APP_PASSWORD=ci-dummy-app-password` to the heredoc. Better still, generate the dummy `.env` from the same key list `smartcare install` writes, so the two cannot drift.
- **Owner:** devops

#### N3 (Medium). One client can use up the directory's global cap and turn off company-code lookup for everyone
- **Where:** `lib/services/directory.service.ts:74-79` with `lib/security/rate-limit.ts` (`enforceRateLimits` counts **every** rule, even after an earlier one has tripped)
- **Scenario:**
  - A single address sending about 35 requests a second is refused by its own 20-a-minute limit after the first 20. Every refused request still adds to `directory:all`.
  - After 2,000 requests in the minute, every real user on smarttcare.com gets 429 on "enter company code".
  - It is trivial to sustain from one IP; a /48 of IPv6 is not even needed. QR and typed-address connects still work.
- **Fix:**
  - Count the global rule only for requests that passed the per-address rule: `await enforceRateLimits([perIp]); await enforceRateLimits([global]);`.
  - Raise the global cap, or alert on it, rather than refuse outright, for example by logging when it trips.
  - Also consider an edge limit for `/api/directory/*` at the SaaS proxy or CDN.
- **Owner:** backend

#### N4 (Low). The "server changed" state is not remembered across restarts
- **Where:** `smart_care_flutter/lib/core/session.dart:52`, `241-245`, `restore()`; `lib/auth/login_screen.dart:150`
- **Scenario:**
  - `serverChanged` lives only in memory. After the app restarts, `restore()` re-verifies the **stored** certificate offline, which passes, and the normal sign-in form appears again for a host whose live answer just failed verification.
  - The user's password then goes to that host: for example a lapsed domain now held by someone else, which would answer with `noCertificate`.
  - The next refresh signs the user out again, but the credentials have already been sent.
- **Fix:** persist the flag in `ServerStore`, for example `changedAt`. While it is set, `restore()` shows only "Reconnect" and allows no sign-in until a live `connect()` passes.
- **Owner:** mobile

#### N5 (Low). A firm whose license stops being valid signs out every mobile user with a misleading message
- **Where:** `smart_care_flutter/lib/core/server_connect.dart:36`; `lib/services/instance.service.ts:74` (`instanceCert` is `null` unless the license state is `active`)
- **Scenario:**
  - During a lockout (no valid license, or a license file being replaced), `/api/instance` sends no certificate.
  - `noCertificate` counts as "server changed", so each phone signs out on its next foreground and shows "This company's server has changed. Reconnect". Reconnecting then fails too.
  - The firm would usually see this alongside the web lockout. On mobile, though, it looks like a hijack warning and throws users out while the owner is fixing the license.
- **Fix:**
  - Treat `noCertificate` from the **same** host as a separate "this company's server has a license problem" state: keep the session, and show a banner while the API answers 503 `LICENSE_INVALID`.
  - Keep the sign-out for `wrongServer`, `badCertificate` and a different `lid`.
- **Owner:** mobile

#### N6 (Low). The CI image job skips importer changes and does not test the importer
- **Where:** `.github/workflows/ci.yml`, "Did the image inputs change?"
- **Scenario:** `scripts/lic/import-firm.ts` and `lib/services/firmTransfer.service.ts` are bundled into `/app/bin/import-firm.mjs`, but they are not in the path filter. A PR that changes only them never rebuilds or smoke-tests the image, and the smoke-up does not run `import` at all (see N1).
- **Fix:** add `scripts/lic/import-firm\.ts$`, `lib/services/firmTransfer\.service\.ts$` and `docker/import-entry\.ts$` to the filter, and add an import dry run to the smoke-up.
- **Owner:** devops

#### N7 (Low). Under the new customer rule almost no customers travel; document it
- **Where:** `lib/services/firmTransfer.service.ts:166-176`, `305-316`; ARCHITECTURE P2.14; PRD US-019
- **Scenario:** as explained above, only pre-RMA customers and the rare `*UserId` reference are carried. The Founder and the firm may expect "customers reset their password", but in fact most must sign up again.
- **Fix:**
  - Say this in P2.14, in the hand-over runbook and in the export summary. For example: "N customers carried (referenced by id). Customers who only appear as contacts must sign up again with the same phone; their service history appears automatically."
  - Optionally print the count of contacts with a matching SaaS customer, so the firm can tell those customers in advance.
- **Owner:** backend (and docs)

#### N8 (Low). `--undo` relies on the operator's timing
- **Where:** `lib/services/firmTransfer.service.ts:727-746`, `764-783`; `docker/smartcare:388-410`
- **Scenario:**
  - (a) Nothing checks that a `running` import is really dead. An `--undo` in a second terminal while the import still runs deletes what was logged so far. The import then goes on inserting unlogged batches, and its final `status: "done"` update matches nothing, because the record was deleted, while it still prints "Import complete".
  - (b) The app keeps serving during an import or undo. A counter that the import inserted and that staff then used (for example a new challan number) is deleted by undo, so numbering restarts. Records created in between that point at imported documents are left dangling.
  - (c) A firm field that the owner edits after a crash is unset if the import had filled it.
- **Fix:**
  - Add a `heartbeatAt` to the `firmImports` record (every 10 s while running), and refuse `--undo` unless it is older than about 2 minutes.
  - Have `smartcare import --execute` and `--undo --execute` run `dc stop app caddy` first and `dc up -d` afterwards, so nobody writes while it runs.
  - On undo, only unset a firm field whose value still equals what the import wrote.
- **Owner:** backend (a, c), devops (b)

### Counts after the fix round

| Severity | Open from the first pass | New |
|---|---|---|
| Critical | 0 | 0 |
| High | 0 | 0 |
| Medium | 0 | 3 (N1, N2, N3) |
| Low | 0 (the L13 pre-RMA tightening is accepted) | 5 (N4-N8) |

### Must-fix before merge or first use
1. **N2 (devops):** add the two `MINIO_APP_*` values to the CI dummy `.env`, so the L12 smoke-up actually runs.
2. **N1 (devops):** run `smartcare import` as the export folder's owner, and add an import dry run to the smoke-up. Without this, M5 does not work on a real server.
3. **N3 (backend):** count the global directory cap only for requests that passed the per-address limit.

---

## Re-review (fix round 2)

- **Scope:**
  - `firmTransfer.service.ts`: the H1 refinement, the import lease, the heartbeat and `--force-undo`.
  - `import-firm.ts`, `directory.service.ts`.
  - `docker/smartcare` (`cmd_import`).
  - The CI `docker-image` job.
  - Flutter `session.dart`, `server_connect.dart` and `login_screen.dart`.
  - DECISIONS 2026-12-11 (H1 refined) and ARCHITECTURE P2.14.
- **Runs:** `shellcheck` is clean. No DB tests (QA is testing) and no Docker run.
- **Verdict:** **APPROVE WITH FIXES.**
  - N1-N8 are resolved.
  - One new Medium (R1): the repair-phone rule is still under the firm's control, and `alternatePhone` moves third parties with no abuse at all. It needs a small code change plus an explicit Founder acceptance in the docs.
  - Five new Lows (R2-R6).

### Status of N1-N8

| ID | Status | Notes |
|---|---|---|
| N1 | Resolved, with R3 | `cmd_import` runs the importer as the folder's owner (`--user uid:gid`). A root-owned folder is refused unless "other" can read it. |
| N2 | Resolved | `MINIO_APP_USER` and `MINIO_APP_PASSWORD` are in the dummy `.env`. |
| N3 | Resolved | The global cap is counted in a second call, only after the per-address rule passed (`directory.service.ts:74-80`). |
| N4 | Resolved | `ServerStore.markChanged()` is persisted. On `restore()`, a changed server gets no sign-in, the session is cleared, and the base URL goes back to SaaS until the user reconnects with a live check. |
| N5 | Resolved | A missing certificate is now `ServerLicenseProblemException`: the session is kept and a banner is shown. Only `wrongServer`, `badCertificate` or another `lid` sign the user out. |
| N6 | Resolved, with R4 | `scripts/lic/` and `firmTransfer.service.ts` are in the path filter, and the smoke-up runs an import dry run as a non-1000 uid. |
| N7 | Resolved | ARCHITECTURE P2.14 describes who moves and who must sign up again. The manifest carries `customers: { moved, byReference, byRepairPhone, repairPhonesWithoutAccount }`. |
| N8 | Resolved | (a) A unique partial index allows one `running` import. A heartbeat is written every few seconds, and `--undo` is refused while the heartbeat is recent unless `--force-undo` is given. A forced undo stops the running import (`live.lost`) without a second rollback, and "done" fails if the record vanished. (b) `smartcare import` stops the app during `--execute` and `--undo` (see R2 and R5). (c) Undo restores a firm field only while it still holds exactly what the import wrote. |

### Can a firm abuse the repair-phone rule to pull strangers?

- **Yes, deliberately; and through `alternatePhone`, also without meaning to.**
- **Deliberately.** Firm staff create service requests (through a contact they type in) and on-site tickets (`customerDetails.phone` and `alternatePhone` are free input, validated only as phone numbers: `onSiteRequest.service.ts:482-492`). One fake ticket for any number moves that person's SmartCare account onto the firm's own server.
- **What moves:** name, phone (already known to the firm), email, status and `createdAt`. No password, address or device data.
- **What the firm cannot do with it:** take the account over. Its password reset goes by OTP to the real phone.
- **So the leak is name plus email:**
  - it needs a fake repair record that stays in the firm's own history;
  - it works only for SmartCare customers;
  - it happens only at hand-over time.
- **Is it documented?** No. DECISIONS 2026-12-11 says real-repair matching means "a bare contact list can't pull strangers". That is true, but it reads as if strangers cannot be pulled at all. Neither DECISIONS nor ARCHITECTURE P2.14 states the residual risk (a repair record created for any number qualifies), and nowhere is it recorded that the Founder accepted it.

#### R1 (Medium). Make the residual risk of the repair-phone rule explicit, and stop matching `alternatePhone`
- **Where:** `lib/services/firmTransfer.service.ts:293-294`, `313-334`; DECISIONS 2026-12-11 ("Refines H1"); ARCHITECTURE P2.14 (Customers)
- **Scenario:**
  - (a) `alternatePhone` on an on-site ticket is usually a relative's, neighbour's or shop's number. That person never had a repair with the firm, but if they have a SmartCare account it moves, with no abuse involved.
  - (b) A firm that wants a stranger's name and email can create one repair record for that number before the export.
  - Neither case is written down as an accepted risk.
- **Fix:**
  1. Match only `customerDetails.phone` (drop `alternatePhone`), and the phone of a contact that has a service request.
  2. Record the residual risk in DECISIONS and in P2.14 for the Founder to accept explicitly. Suggested wording: "a firm can make any phone qualify by creating a repair record for it; what moves is name and email; this is accepted because the account cannot be taken over and the record stays in the firm's audited history".
  3. Optional: count only repairs created at least 7 days before the export, or with a status past "created". Write a Founder-only list of `byRepairPhone` account ids with the record that qualified each one, so a suspicious batch (many tickets created just before the export) can be spotted.
- **Owner:** backend, plus the Founder for the acceptance

### CLI uid handling and trap logic

The uid handling is sound for the normal case:
- the owner's uid and gid come from `stat`, with a GNU and BSD fallback;
- root is never used to run the importer;
- the app code is root-owned and world-readable, so any uid can run it.

The trap correctly brings the app back after any exit of a write run, including `die` under `set -e` and Ctrl-C (`INT`/`TERM` → `exit 130` → `EXIT`).

#### R2 (Low). After an interrupted import, the trap restarts the app on top of half-imported data
- **Where:** `docker/smartcare:420-429`
- **Scenario:**
  - In-process errors roll back inside the importer, so they are fine.
  - Ctrl-C, a killed container or a lost SSH session kills the importer without a rollback, leaving a `running` import. The `EXIT` trap still runs `dc start app`.
  - Staff can then sign in and write into the partial data before anyone runs `--undo`. N8(b) is back for exactly the case `--undo` exists for.
- **Fix:** start the app again only when the importer exited 0, or when no `running` import remains. Otherwise leave it stopped and print `./smartcare import --undo <id> --execute` (the importer prints the id).
- **Owner:** devops

#### R3 (Low). A root-owned folder is accepted on its directory mode, but every exported file is 0600
- **Where:** `docker/smartcare:409-411`
- **Scenario:** a root-owned folder with mode 755 passes the check, but `manifest.json` and the data files are 0600 root by construction (M4). The importer runs as the default `node` user and fails with "has no readable manifest.json. It is not a finished export.", which is misleading.
- **Fix:** refuse every root-owned export folder and show the `chown -R` hint, or check that `manifest.json` itself is readable by others. Also have `readManifest` report EACCES as "cannot read (permissions)" rather than "not a finished export".
- **Owner:** devops (CLI), backend (message)

#### R4 (Low). The CI importer check cannot detect a permission failure
- **Where:** `.github/workflows/ci.yml`, smoke-up ("Importer (N6)")
- **Scenario:** `readManifest` turns any read error, EACCES included, into "...has no readable manifest.json...". That text contains `manifest`, which the positive grep accepts, and never `EACCES`, so the negative grep cannot fire. The check passes even if the uid handling is broken.
- **Fix:** assert the specific refusal that only comes from reading and parsing the fixture, `Unsupported export version`. Also fix `readManifest` as in R3.
- **Owner:** devops

#### R5 (Low). A dry-run `--undo` stops the site
- **Where:** `docker/smartcare:421-422`
- **Scenario:** `writes=1` is set for `--undo` and `--force-undo` even without `--execute`, so `smartcare import --undo <id>` (a dry run that only counts) takes the app down.
- **Fix:** treat a run as a write only when `--execute` is present.
- **Owner:** devops

#### R6 (Low). "Keeps unsent work" after a server change is never honoured
- **Where:** `smart_care_flutter/lib/core/session.dart:233-245`, `268-275`; `lib/auth/login_screen.dart` ("Reconnect")
- **Scenario:** on `ServerChangedException` the queue is kept on purpose. But the only way forward, "Reconnect", calls `switchCompany()`, which wipes the queue and forgets `lastLid`. So the unsent work is deleted even when the same company (same `lid`) comes back, and the lid-change confirmation is never shown.
- **Fix:** have Reconnect clear the server and the changed flag without wiping, and let `connectServer` decide by `lid`, with its existing confirmation when the company is different.
- **Owner:** mobile

### Counts after fix round 2

| Severity | Open |
|---|---|
| Critical / High | 0 |
| Medium | 1 (R1: code change plus Founder acceptance) |
| Low | 5 (R2-R6) |
