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

---

## T-231 review (upgrade command and release pipeline)

- **Scope:** the uncommitted T-231 work on top of `ac518cd`: `docker/smartcare` (`cmd_upgrade`, `load_bundled_images`, `verify_package_sums`, `env_set`), `docker/license-coverage-entry.ts`, `docker/feature-lines.txt`, `Dockerfile`, `.github/workflows/release.yml`, the upgrade steps in `.github/workflows/ci.yml`, and `docs/install/README-draft.md`. Line numbers are those of the working tree.
- **Read against:** PLAN T-231, ARCHITECTURE P2.13.2-P2.13.5, PRD US-017 and US-018.
- **Runs:**
  - `shellcheck` and `bash -n` on `docker/smartcare`: clean.
  - `actionlint`: info notes only (SC2012, SC2094). It parses both workflows.
  - Small shell reproductions for H1, M7 and L6 (no Docker). Each is marked "reproduced" below.
  - No Docker on this machine, so nothing here has been run for real. Findings that rest on how Docker or Compose behaves say so.
- **Date:** 2026-12-12
- **Verdict:** **CHANGES REQUIRED.** The happy path and the workflow's security basics are sound. The rollback is not: it can report success after a failed restore, it can discard work saved during the upgrade, and it does not put back everything the upgrade replaced.

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 3 (U-H1 to U-H3) |
| Medium | 8 (U-M1 to U-M8) |
| Low | 8 (U-L1 to U-L8) |

### What holds up (checked, no finding)

- **Order of steps.** Labels and coverage are checked before the prompt, the backup and any `.env` change. A failed backup stops the upgrade before the swap. `--dry-run` returns before the backup.
- **After success, no rollback.** Once the health wait passes, the function returns. No later step can restore the old backup. (The risk is *before* that point: U-H2.)
- **Coverage input.** `updatesUntil` comes from a key verified by the same `computeLicenseState` the app uses, not from a raw database field. The tool only reads. A missing or malformed date label fails closed.
- **No wrong refusal for license warnings.** A wrong-domain, superseded or clock problem still counts as `active`, so it does not block an upgrade.
- **`.env` handling.** `env_set` writes a 0600 temp file in the same folder and renames it. It refuses line breaks and is safe to re-run. Secrets are generated only when missing.
- **SHA256SUMS.** The check runs before the first `docker load` of a bundled image. A `../` entry in the list can only cause an extra file to be read and compared, never written.
- **release.yml basics.**
  - `permissions: contents: read`, no repository secrets, no registry push, no GitHub Release.
  - Every `inputs.*` and `ref_name` value goes through `env:` and is validated by a regex before use. No `${{ }}` appears inside a `run` block, so there is no injection.
  - Package files come from an explicit list. `docker/.env`, `secrets/` and `backups/` cannot get in. The dummy env file stays in `RUNNER_TEMP`.
- **Test-key scan.** The release scans all of `/app` and `/data`, so it covers `/app/bin`, which `check-edition-build.mjs` does not (one gap in U-L3).

### Can the coverage check be bypassed?

Yes, easily, and that is acceptable. The owner can set `SMARTCARE_IMAGE` in `.env`, edit the script, or rebuild any image with `--label securityPatch=true` (the CI job does exactly that). This is the same limit as P2.13.3 (e): the license is a contract and a deterrent, not DRM. The software should not try harder. But it is not written down anywhere (U-L1), and the larger problem runs the other way: firms that should be allowed can be refused (U-M3, U-M4, U-M5).

### High

#### U-H1 (High). The rollback says "rolled back ... and running" even when the database restore failed
- **Where:** `docker/smartcare:612-616`, with `cmd_restore` at `441-473`
- **Scenario:**
  - `if cmd_restore ...; then` switches off `set -e` for everything inside `cmd_restore`. A failing `mongorestore --drop`, `mc mirror` or `tar` is ignored and the function carries on.
  - The old app then starts on a half-restored or empty database, `/api/health` is fine (`db` and `storage` only), and the CLI prints "the backup and <old version> are back and running".
  - The opposite case is also wrong: every `die` in `cmd_restore` exits the whole script, so the "rollback ALSO failed. Your backup is safe at ..." message can never be printed. Reproduced both.
- **Why it matters:** the firm keeps working on damaged data and believes it is safe. Staff then add new records on top of it.
- **Fix:** run the restore as a separate process, so `set -e` and `die` work inside it:
  `rc=0; "$DIR/smartcare" restore "$backup_dir" --yes || rc=$?`, then branch on `rc`. Alternatively add an explicit `|| die` to every step of `cmd_restore`, and still run it in a subprocess so that the `else` branch is reached. If the restore fails, leave the app stopped.
- **Owner:** devops

#### U-H2 (High). Work saved between the backup and the end of the health wait is silently lost on rollback
- **Where:** `docker/smartcare:568-596`; ARCHITECTURE P2.13.2 steps 2-3
- **Scenario:**
  - The app stays open to users for the whole backup. The database is dumped first, then both buckets are mirrored, which can take many minutes. Everything staff and engineers save after the dump is missing from the backup.
  - After the swap Caddy is still running, so it sends users to the new app as soon as it answers, before it is judged healthy. With storage down, for example, `/api/health` fails but sign-in and job updates work until the wait ends.
  - On failure, `mongorestore --drop` and `mc mirror --remove` delete all of it. Nothing tells the user.
- **Fix:**
  1. Stop `caddy` and `app` before the backup. Take the `/data` copy with `dc run --rm --no-deps` instead of `exec` (this also fixes U-M3).
  2. Start the new app alone, wait for health, and only then start Caddy.
  3. On rollback, start Caddy only after the old app is healthy. If the backup itself fails, start the old stack again.
  4. Say in the prompt that the site is down during the backup too.
- **Owner:** devops

#### U-H3 (High). The rollback restores only the app image, not the compose file, scripts and pinned images the release replaced
- **Where:** `docker/smartcare:606-612`, `367-374`, `442`; `docs/install/README-draft.md` ("Unpack the new release over the install folder")
- **Scenario:**
  - Unpacking over the install folder replaces `docker-compose.yml`, `Caddyfile`, `minio-init.sh`, `mongo-entrypoint.sh` and the CLI before `upgrade` even starts. P2.13.5 says the Mongo, Silo and Caddy pins are bumped in every patch build, so this happens on every release.
  - If the failure comes from one of those (a new Mongo or Silo that does not start, a `minio-init` error, a new required variable), the rollback uses the same broken files. `minio-init` fails again, the old app never starts, and the site stays down.
  - It also makes "Nothing was changed" untrue. After a refused or cancelled upgrade, the next `./smartcare start` or `restore` moves the database, storage and proxy to the new pins with no license check and no backup. The same can happen while the pre-upgrade backup runs, because `dc run mc` starts its dependency `minio` from the new compose file.
  - A firm's own edit (the Caddyfile comment tells Cloudflare users to change the `X-Real-IP` line) is overwritten without a word.
- **Fix:**
  1. Unpack the release to its own folder and run `./smartcare upgrade --package <folder>`. After the coverage check and the backup, save the current support files (compose, Caddyfile, `*.sh`, `mongo-health.js`, the CLI) into the backup folder and then copy in the new ones.
  2. On rollback, copy the saved files back before restoring.
  3. Keep local proxy settings in a file the package never replaces, or stop and show the difference when the Caddyfile was edited.
  4. State that a rollback across a Mongo or Silo feature version is not supported, and keep such a bump out of security patches.
- **Owner:** devops (architect to confirm the package layout in P2.13.2)

### Medium

#### U-M1 (Medium). The health wait is really about 2 minutes, so a longer migration is cut off and rolled back
- **Where:** `docker/smartcare:591-597`; `docker/docker-compose.yml` (`caddy.depends_on.app: service_healthy`); `Dockerfile:127`
- **Scenario:** `dc up -d` starts Caddy, which depends on a healthy app, so `up` itself waits and returns an error as soon as Docker marks the app `unhealthy`. With a 60 s start period and 5 failures 15 s apart, that is about 135 s. Migrations run before the app answers and are designed to take any length (P2.13.2: a renewed lease, waits of up to 20 minutes). A large firm's migration is killed at about 2 minutes, every time, and `SMARTCARE_UPGRADE_WAIT` has no effect. For a container that keeps crashing, Compose alone decides when `up` returns, because no time limit is passed. (Read from Compose's documented behaviour, not run here.)
- **Fix:** run `dc up -d mongo minio minio-init`, then `dc up -d --no-deps app`, then `wait_healthy app`, then `dc up -d`. This fits U-H2. While waiting, print the app's `[migrations]` lines, and do not roll back while a migration is running and renewing its lease.
- **Owner:** devops

#### U-M2 (Medium). Ctrl-C or a lost SSH session mid-upgrade leaves the new image set, with no rollback and no way forward
- **Where:** `docker/smartcare:379` (the backup clears its traps), `575-617`; `390-474`
- **Scenario:** after the backup there is no trap. If the session drops during the health wait (common on a remote server), `.env` already names the new image and nothing checks or reverts it. Then:
  - `upgrade` again says "this image is already the one installed".
  - `restore <backup>` puts the old data back but keeps the new image, so a failing migration fails again. The CLI never says that the old image name is in the backup's `manifest.txt`.
  - If it stops during the rollback, the database may be half dropped, with no message.
- **Fix:**
  1. Write a small state file (`.upgrade-state`: step, old image, backup folder) before the first change and delete it at the end.
  2. Trap `INT`, `TERM` and `HUP`: roll back, or at least print the exact next command.
  3. Let `upgrade` detect the state file and offer "resume" or "roll back".
  4. Let `restore` offer to switch back to the image in `manifest.txt` when it differs.
  5. Take a lock (`flock`) so that a scheduled backup, or a second upgrade, cannot run at the same time.
- **Owner:** devops

#### U-M3 (Medium). An install whose app cannot start cannot be upgraded, although the CLI says it can
- **Where:** `docker/smartcare:503` against `366`
- **Scenario:** the warning says "Upgrading a sick install is allowed". But the backup runs `dc exec -T app tar ...`, which fails when the app container is stopped or restarting in a loop. The backup fails and the upgrade stops. This is exactly the firm that needs the fix.
- **Fix:** read `/data` with `dc run --rm -T --no-deps --entrypoint tar app -C /data -cf - .`, which needs no running app.
- **Owner:** devops

#### U-M4 (Medium). A fix on the firm's own feature line can be refused
- **Where:** `docker/smartcare:541-555`; `.github/workflows/release.yml:49`
- **Scenario:**
  - A tag release always sets `securityPatch=false` (line 49), even for a patch such as `v2027.1.3`. It then installs only while the license state is `active`.
  - If the license cannot be read as valid (a damaged key, or a bug in the license code or setup wizard that the patch itself fixes), the firm is told to fix the license first. A fresh install stuck before its license step has the same problem.
  - If the installed image has no `featureLine` label (or it is `unknown`), a security patch never matches "same line". A firm past `updatesUntil` is then refused a security fix, against P2.13.4 ("so they always install"). The message reads "for your current line ()". In the other direction, two unlabelled builds both say `unknown` and always match.
- **Fix:**
  1. Accept any build whose `featureLine` and `featureLineDate` equal the installed ones, whatever its `securityPatch` label or the license state. P2.13.4 already defines a patch as "same line, same date". This gives away nothing, because the firm already has that line.
  2. When the installed label is missing, take the line from the version (as `lib/version.ts` does), then from `SMARTCARE_VERSION` in `.env`. Never match on `unknown` or an empty value. If the line is still unknown, accept a security patch with a warning instead of refusing.
  3. In `release.yml`, work out "patch" from the third version part for tags too.
- **Owner:** devops (architect to add the same-line rule to P2.13.4)

#### U-M5 (Medium). The checksum check refuses healthy installs
- **Where:** `docker/smartcare:71-74`, `78-89`, `512`; `.github/workflows/release.yml:138`
- **Scenario:**
  - `SHA256SUMS` lists every package file, so a firm that edits its `Caddyfile`, or deletes the large `images/*.tar` files to free space, gets "damaged or incomplete download".
  - This also blocks `upgrade --image <new tarball>` and a restore onto a new server, because both load the old bundle first, even though the old bundle is not needed.
- **Fix:** when `--image` is given, do not load or check the old `images/` folder. Check only the files about to be loaded (`images/*`) against their lines in `SHA256SUMS`, and report a changed support file as a warning that names it. U-H3 (a separate package folder) removes most of this.
- **Owner:** devops

#### U-M6 (Medium). "Installs offline" depends on the Docker version of the firm's server
- **Where:** `.github/workflows/release.yml:126-136`; `docker/smartcare:78-89`
- **Scenario:**
  - The images are saved by `name:tag@sha256:...` and the compose file asks for the same digest. Docker's classic image store does not keep the digest (or the tag, when saved this way) through `docker save` and `docker load`. Only the newer containerd store can.
  - The workflow's load test proves it only for the runner's own Docker. On a classic-store runner the job fails. If the runner uses containerd, the job passes, but a firm's server with the classic store loads nameless images and Compose downloads from Docker Hub instead. That breaks the Founder's decision that install needs no pulls, and breaks the install itself if the registry removes the image, as MinIO's did.
  - The CLI never checks: `images/third-party.txt` is shipped but not read.
- **Fix:**
  1. Before saving, tag each pinned image with a local name (for example `smartcare/bundle-mongo:8.0.40`) and save that name. Record the image ID in the package.
  2. After loading, have the CLI check the ID and set the existing overrides (`MONGO_IMAGE`, `MINIO_IMAGE`, `MC_IMAGE`, `CADDY_IMAGE`) to the local names.
  3. At the least, check after `docker load` that every reference resolves, and stop with a clear message if it does not.
- **Owner:** devops

#### U-M7 (Medium). The release can carry the wrong feature-line date
- **Where:** `.github/workflows/release.yml:49-58`
- **Scenario:**
  - `awk '$1 == l'` compares two number-like values as numbers, so line `2027.10` also matches `2027.1` and, with `head -n1`, takes the older line's date (reproduced). Firms whose updates ended would then get the tenth line for free.
  - A manual run takes whatever date is typed and never compares it with `docker/feature-lines.txt`. One wrong year makes every firm's upgrade fail with "needs an AMC renewal", or lets everyone through.
  - A manual run started from a tag ignores its inputs, including `security_patch`, without saying so.
- **Fix:** compare as text (`($1 "") == (l "")`). Always take the date from `feature-lines.txt`, for manual runs too, and remove the date input (or fail when it differs). Reject a line listed twice. Fail when a manual run is started from a tag with different inputs.
- **Owner:** devops

#### U-M8 (Medium). The CI upgrade steps do not test the license rule or the data rollback
- **Where:** `.github/workflows/ci.yml:289-315`, `243`, `265`
- **Scenario:** what each step really proves:

| Step | Claims | Really proves |
|---|---|---|
| 1 Refusal | coverage is checked | only the "no license" branch. `featureLineDate <= updatesUntil`, the rule in the acceptance criteria, never runs in any test, and the grep accepts any of three messages |
| 2 Dry run | nothing changes | only that `SMARTCARE_IMAGE` in `.env` is the same |
| 3 Rollback | backup and old image are back | that the text "rolled back" was printed and the database answers. With U-H1 it passes even if the restore failed. The running container's image and the data are not checked |
| 4 Older install | `.env` migrated, patch installed | this is true, but `.env` mode 600 is not checked, and neither is the app using the new storage user |

  - Not covered at all: a tarball, the `images/` folder with `SHA256SUMS`, a damaged file, an interruption.
  - The open item R3-CI-NOTE is still open: `./smartcare setup-code` can fall back to the code file or the log, so a broken `print-setup-code.mjs` stays hidden. The Dockerfile step only proves that it loads.
- **Fix:**
  1. Move the coverage decision (labels, license state and today's date in; allowed or refused plus a reason out) into a pure function in `lib/license/`, used by `license-coverage.mjs`. Test it with vitest: equal date, one day after, lapsed, no label, same line, unlicensed. A test license cannot work in the real image, so this is the only way to cover the rule.
  2. In step 3, write a marker record and a file before the upgrade, have the broken image change the database before it exits, and check that the marker is back, the change is gone, and `docker inspect` shows the old image. Add a case where the restore itself fails.
  3. Call `docker compose exec -T app node /app/bin/print-setup-code.mjs` directly.
  4. Add `release.yml`, `lib/migrations/`, `lib/version.ts` and `instrumentation.ts` to the path filter.
- **Owner:** devops (CI), backend (pure function and tests)

### Low

#### U-L1 (Low). Document that the updates check is an agreement, not a lock
- **Where:** ARCHITECTURE P2.13.3, P2.13.4, P2.13.1 (label list); `docs/install/README-draft.md` ("Coverage rule")
- **Scenario:** nothing says that the check reads unsigned image labels and can be skipped by editing `.env`. The `securityPatch` label is missing from the architecture. A license that is revoked or locked still counts as `active`, so it can still receive feature releases.
- **Fix:** add a point (j) to P2.13.3: "The updates period is checked by the upgrade command using the image's labels. Someone who controls the server can skip it. The real control is who the Founder gives the package to." Add the label to P2.13.1. Decide whether a revoked license should be refused feature releases, and record the answer.
- **Owner:** architect

#### U-L2 (Low). The package cannot prove who made it, and a missing checksum file is ignored
- **Where:** `docker/smartcare:72`, `516-519`; `.github/workflows/release.yml:138-140`
- **Scenario:** `SHA256SUMS` travels inside the package, so it catches damage, not tampering. A changed package runs with full access to the firm's data. When the file is missing, the check is skipped silently, although the README says `install` and `upgrade` verify it. A tarball passed with `--image`, and any extra `images/*.tar` not in the list, is loaded without a check.
- **Fix:** warn when `SHA256SUMS` is missing while `images/` exists, and refuse a tar that is not listed. For `--image`, check `<file>.sha256` when it is present. Have the guide tell firms to compare the package's SHA-256 with one sent by a different channel. Later, sign the package offline and print how to verify it.
- **Owner:** devops

#### U-L3 (Low). Release workflow guards that are missing
- **Where:** `.github/workflows/release.yml:20-22`, `37`, `92`, `145`; `lib/license/trusted-keys.ts`
- **Scenario and fix:**
  - `PRODUCTION_PUBLIC_KEYS` is empty until T-186, so a package built today can never be licensed. Fail the job while it is empty.
  - Any branch or any `v*` tag can be packaged, with no check that the tests passed. Require that the commit is on `master` and that CI passed, or run the tests first.
  - `grep -I` skips files it takes for binary. Drop `-I`.
  - Actions are pinned by major tag and the Node base image by tag only. Pin both by SHA or digest, since this output goes to customers. Set `persist-credentials: false` on checkout.
  - GitHub offers a manual run only once the file is on `master`, so plan a first trial run before the first sale.
- **Owner:** devops

#### U-L4 (Low). The package ships internal draft notes and misses the licence texts
- **Where:** `.github/workflows/release.yml:103-106`; `docker/THIRD_PARTY.md`
- **Scenario:** the customer's `README.md` is `README-draft.md`: it says "DRAFT", "Nothing here has been run on a real server yet" and lists internal task numbers. `THIRD_PARTY.md` still holds a `<FOUNDER: ...>` placeholder and promises a `licenses/` folder "in the tarball, T-231" that is not built.
- **Fix:** ship the T-232 guide instead. Add `licenses/` with the AGPL, SSPL and Apache texts. Fail the job if a packaged text file contains `DRAFT` or `<FOUNDER`.
- **Owner:** devops (T-232 for the guide)

#### U-L5 (Low). The package is x86-64 only, but the installer accepts ARM servers
- **Where:** `.github/workflows/release.yml:71`, `126-132`; `docker/smartcare:143-149`
- **Scenario:** everything is built and pulled on an x86-64 runner. On ARM, `check_cpu` passes (it even suggests AWS Graviton or Ampere servers), then the containers fail with "exec format error".
- **Fix:** compare the loaded app image's architecture with the server's and stop with a plain message, in both `install` and `upgrade`. Or build an ARM package too. Change the hint in `check_cpu` until then.
- **Owner:** devops

#### U-L6 (Low). Small input problems that cause a false rollback or a broken `.env`
- **Where:** `docker/smartcare:99`, `155`, `589`, `596`
- **Scenario and fix:**
  - `SMARTCARE_UPGRADE_WAIT=300s` makes the number test fail, so a healthy upgrade is treated as failed and rolled back (reproduced). Check that it is a whole number at the start.
  - If `.env` has no final line break, `env_set` glues the new key onto the last value (reproduced: `MINIO_ROOT_PASSWORD=abcMINIO_APP_USER=...`). Add a line break first when it is missing.
  - A `SMARTCARE_IMAGE` exported in the shell (which `install` supports) overrides `.env` in Compose. `upgrade` then restarts the old image and reports success. Unset it at the start of `cmd_upgrade`, and after the swap check that the running container uses the new image.
  - `dc run --rm --no-deps minio-init` does not wait for storage that has just been recreated, so it can fail and trigger a rollback. `dc up -d` already runs `minio-init` after a health check, so remove this block.
- **Owner:** devops

#### U-L7 (Low). Re-used tags and older versions are not caught
- **Where:** `docker/smartcare:512-525`
- **Scenario:**
  - A rebuilt package with the same version replaces the installed tag when it is loaded. The CLI then stops with "already the one installed", but the next `./smartcare start` runs the new build with no backup. The old image has lost its name.
  - Nothing warns about a lower version. Running `upgrade` with an old `images/` folder still in place goes back to the old build and counts as covered.
- **Fix:** record and compare image IDs, not names. Before loading, tag the installed image as `smartcare/app:rollback` and use that for the rollback. Refuse a lower version unless `--allow-downgrade` is given.
- **Owner:** devops

#### U-L8 (Low). Leftovers and hidden errors
- **Where:** `docker/smartcare:453`, `476-478`, `536-539`
- **Scenario and fix:**
  - `mongorestore --drop` drops only collections that are in the backup. Collections created by the failed migration stay after the rollback. List and drop the collections that are not in the backup, or document it and require migrations to tolerate leftovers.
  - The coverage tool's error text is thrown away (`2>/dev/null`), so a database or login problem reads as "does it contain bin/license-coverage.mjs?". Show the last error line.
  - The comment for `smartcare import` now sits above `cmd_upgrade`. Move it back.
- **Owner:** devops

### Acceptance check (PLAN T-231)

| Criterion | Status |
|---|---|
| Coverage check `featureLineDate <= updatesUntil` | Implemented, not tested (U-M8) |
| Security patches always pass | Partly: depends on a label that tag releases never set, and on the installed image's label (U-M4) |
| Automatic backup | Yes, but not for an app that cannot start (U-M3), and not while users are stopped (U-H2) |
| Swap the image and wait for health | Yes, but the wait is about 2 minutes, not the configured time (U-M1) |
| On failure, restore the backup and the old image | Not reliable (U-H1, U-H2, U-H3, U-M2) |
| Release makes the tarball, SHA-256 and labels | Written, never run. Wrong date possible (U-M7) |
| Release fails if test-key material is present | Yes (small gap in U-L3) |

### Must fix before T-231 is accepted
1. **U-H1 (devops):** run the rollback's restore so that a failure is seen and reported, and prove it in CI with a data check.
2. **U-H2 (devops):** stop the app and Caddy before the backup, and reopen the site only when the new app is healthy. U-M1 and U-M3 are fixed by the same change.
3. **U-H3 (devops, architect):** keep the new release in its own folder, and roll back the compose file, scripts and image pins together with the app image.

U-M2 and U-M4 to U-M8 should be fixed before the first package goes to a firm. The Lows can follow, but U-L3 (empty production key list), U-L4 and U-L5 must be closed before the first sale.

---

## T-231 re-review

- **Scope:** the uncommitted fix round of T-231 on top of `ac518cd` (`docker/**` with `docker/tests/`, `Dockerfile`, `ci.yml`, `release.yml`, `docs/install/README-draft.md`), and the T-236 screen change (`components/**` and its two unit test files). The other install guides and ARCHITECTURE.md are being edited by others and were not reviewed.
- **Runs:**
  - `shellcheck` is clean; `actionlint` gives info notes only. `docker/tests/upgrade-stub.sh`: 76 of 76 pass.
  - The two T-236 test files: 63 of 63 pass. `eslint` and `tsc` report nothing for those components.
  - Extra failure cases run with the project's own fake `docker`. These are marked "reproduced" below. They show what the script does, not what Docker does.
  - No real Docker run, and no mongod started or stopped. The new CI steps have not run yet.
- **Date:** 2026-12-12
- **Verdict:** **CHANGES REQUIRED.**
  - The redesign is right, and most of the first review is fixed.
  - Three High findings remain (U2-H1 to U2-H3). Each is a small change. In all three, firm data or the installed release can change without the operator being told.

| Severity | Open |
|---|---|
| Critical | 0 |
| High | 3 (U2-H1 to U2-H3) |
| Medium | 6 (U2-M1 to U2-M6) |
| Low | 5 (U2-L1 to U2-L5) |

### Data-safety questions, answered

| Question | Answer |
|---|---|
| Can a rollback or recover overwrite data saved after the new version was opened? | **Yes, three ways, all reproduced** (U2-H1) |
| Can it delete the only good backup? | **Yes**, by a scheduled `backup --keep N` after a failed rollback. Reproduced (U2-M2) |
| Can the site be open on a half-restored database? | Not through `upgrade`: the site stays closed and `start` refuses. **Yes after a failed manual `restore`**, then `start`. Reproduced (U2-M3) |

### Status of the first review's findings

| ID | Status | Notes |
|---|---|---|
| U-H1 | Resolved | The rollback runs `restore` as its own process and reads the exit code (`smartcare:748`). A failed restore now says "ALSO failed", keeps the state file and leaves the site closed. |
| U-H2 | Resolved, with U2-H1 | The site is closed before the backup and opened only after the app is healthy. The gap is the moment of opening. |
| U-H3 | **Partly** | The separate package folder, the saved support files and the rollback of compose file and `.env` all work. The third-party images still do not come back (U2-H2). |
| U-M1 | Resolved | The app starts alone and only `SMARTCARE_UPGRADE_WAIT` (default 600 s) ends the wait. |
| U-M2 | **Partly** | Ctrl-C and SIGTERM roll back. A really lost SSH session does not (U2-M1). `--recover` works afterwards. |
| U-M3 | Resolved | `/data` is read through a one-off container. |
| U-M4 | Resolved | Same line and date is always accepted, and `unknown` never matches. |
| U-M5 | Resolved | Only the image files about to be loaded must match; an edited support file is a warning. |
| U-M6 | Resolved in design, new problem | Local names fix the lost digest, but the names have no version (U2-H2). |
| U-M7 | Resolved | Text comparison, date only from `feature-lines.txt`, duplicates rejected. |
| U-M8 | **Partly** | The rule has a table test, and CI now checks real data after a rollback. A package with `images/` is tested nowhere (U2-M6). |
| U-L1 | Docs | Left to the architect's current edit. `README-draft.md` states it honestly, except for the revoked-license sentence (U2-M4). |
| U-L2, U-L4, U-L5 | Resolved | |
| U-L3 | Resolved, with U2-M5 | The guards exist, but one of them can never pass. |
| U-L6 | Resolved, with U2-L3 | |
| U-L7 | **Partly** | The old image keeps a rollback tag. A lower version is still accepted (see "Items left open"). |
| U-L8 | **Partly** | The error text is shown and the comment moved. Leftover collections remain (see "Items left open"). |

### High

#### U2-H1 (High). `--recover` restores the old backup over new work, because the state file outlives the opening of the site
- **Where:** `docker/smartcare:939-948` (the state is removed only after Caddy is started at `120`), `547-649` (`restore` never clears it), `718-760`, `434`, `757`, `958`; also the rollback table in `docs/install/OPERATIONS.md`
- **Scenario (all reproduced):**
  1. **Following the CLI's own advice.** The automatic rollback fails. The admin runs the second command the CLI prints, `restore <backup> --yes --with-support`. It works, the site opens and the firm works for days. But `.upgrade-state` still says `rolling-back`, so `status` keeps asking for `upgrade --recover`, and `start` and `upgrade` refuse until it is run. Running it puts the old backup back without a question. Everything saved since is gone.
  2. **Power loss or a killed process just after the site opens.** The state still says `swapped`. Caddy and the new app come back after the reboot and people work. Later `--recover` removes all of it, and the old version returns.
  3. **Ctrl-C, or any error, in the seconds after the site opens.** A failed image check, a full disk while the file sums are written: each one rolls back live data.
  - In every case the CLI then prints "the site was closed from the start of the upgrade, so nothing was lost", which is false.
- **Fix:**
  1. Make one commit point *before* the site opens. Split `start_stack_staged`: start the app alone, wait for health, check the running image, install the CLI, write the file sums, **remove the state file**, and only then start Caddy. A failure after that prints a message and never restores data.
  2. `restore` removes the state file after the data is back and the app is healthy, before it starts Caddy.
  3. `upgrade --recover` asks for confirmation and shows the backup's time (`--yes` skips it). If Caddy is running it refuses, and explains that the site is open and newer data would be lost.
  4. Print the "nothing was lost" line only when the site really stayed closed.
  5. Add the three cases above to `upgrade-stub.sh`.
- **Owner:** devops

#### U2-H2 (High). Loading a new package changes which Mongo, Silo, mc and Caddy the *installed* release uses
- **Where:** `.github/workflows/release.yml:179-183`; `docker/smartcare:854` (images are loaded before the license check at `892`)
- **Confirms architect item 1.**
- **Scenario:**
  - Every release uses the same names (`smartcare/bundle:mongo` and so on), and the installed `.env` points at them. `docker load` moves the names to the new images.
  - A refused, cancelled or dry-run upgrade then says "Nothing was changed", but the next `start` or `restore` runs the new database, storage and proxy, with no license check and no backup.
  - After a rollback, the old `.env` still resolves to the new images. If the new Mongo or Silo was the reason for the failure, the rollback fails for the same reason.
  - The pre-upgrade backup runs `mc`, whose dependency is `minio`, so Compose may replace the storage container before the backup is complete (not confirmed without Docker).
  - On a Founder-hosted server all firms share these names, so loading a package for one firm moves the images of every other firm.
  - It did not exist before this round: the digest pins could not move.
- **Fix:** put the content in the name, for example `smartcare/bundle-mongo:8.0.40-a41c17abd625` (version plus the first 12 characters of the digest), and write that to `bundle.env`. Two releases with the same pin then share a name and different pins never collide. Have CI or the stub check that a refused upgrade leaves the image ID behind every name in `.env` unchanged.
- **Same problem, smaller:** the app image has a version in its name, but a rebuilt package with the same version takes the installed name. After a refusal or "cancelled", tag the installed ID back to its old name.
- **Owner:** devops

#### U2-H3 (High). Restoring into a fresh folder on the same server overwrites the live firm
- **Where:** `docker/smartcare:575-608` (no `check_project_free`), advice at `581`
- **Scenario (reproduced):** someone restores a backup into a new folder on the same server, to test it or to look at old data. `restore` itself suggests "a fresh folder (no .env)". The backup's `.env` brings the live copy's project name, so Compose uses the live containers and volumes. The restore replaces the firm's current data with the old backup and ends with "Restore finished". `install` was given a guard against exactly this in this round; `restore` was not.
- **Fix:** in the fresh branch, read `COMPOSE_PROJECT_NAME` from the backup's `env` and call `check_project_free` before anything is written. Add `restore --project <name>` so that a practice restore can run beside the live copy (with its own ports). Stub test: a second folder with the same project name is refused.
- **Owner:** devops

### Medium

#### U2-M1 (Medium). After a really lost SSH session the automatic rollback stops at its first line
- **Where:** `docker/smartcare:748`, `762-772`; the claim in `docs/install/OPERATIONS.md` ("If the upgrade is interrupted")
- **Scenario (reproduced with a closed terminal):** HUP is trapped and the rollback starts, but the terminal is gone. `restore` runs under `set -e`, so its first `say` fails to write and the process exits. The database is not restored, the site stays closed, and the "ALSO failed" message goes nowhere. `--recover` from a new session does work. The stub and CI send SIGTERM with the output in a file, so they cannot see this. A run piped into `tee` can be stopped in a similar way (SIGPIPE).
- **Fix:** write the upgrade's output to a log file (for example `upgrade-<time>.log`, mode 600). In `upgrade_on_exit`, send stdout and stderr to that file when the terminal is gone, before calling `upgrade_recover`, and ignore PIPE as well. Print the log's path at the start. Test by closing a pseudo-terminal, not with `kill -TERM`.
- **Owner:** devops

#### U2-M2 (Medium). A scheduled `backup --keep N` can delete the only good backup after a failed rollback
- **Where:** `docker/smartcare:478-490`, `538-540`
- **Scenario (reproduced with `--keep 1`):** after a failed rollback MongoDB is still healthy, so the nightly backup runs. It saves the half-restored database as a normal backup and prunes the oldest ones. After N nights the pre-upgrade backup is gone and `--recover` answers "nothing to roll back to". Also, a backup killed without its cleanup leaves a partial folder that counts towards N.
- **Fix:** while `.upgrade-state` (or the restore marker of U2-M3) exists, `backup` refuses and never prunes. Never delete the folder named in the state file. Write into `<time>.partial` and rename at the end, and let `--keep` count only complete backups.
- **Owner:** devops

#### U2-M3 (Medium). A failed manual restore leaves no trace, so `start` opens the site on half-restored data; `start` and `import` ignore the lock
- **Where:** `docker/smartcare:616-647`, `955-961`, `966-1017`, `490`
- **Confirms architect item 3 (lock).**
- **Scenario:** a manual `restore` fails half way (reproduced) and exits non-zero, but writes no state. `start` then succeeds and opens the site. Also, `start` can open the site while a restore is running, and `import --execute` can write during a backup or a migration. The message at line `490` tells people to run `docker compose up -d` by hand, which opens everything at once and skips the state check.
- **Fix:** write a restore marker before the first destructive step and remove it once the app is healthy, before Caddy starts. `start`, `backup` and `upgrade` refuse while it exists and name the command to run. `start` and `import` take the lock, and `import` also refuses when a state file exists. Point line `490` at `./smartcare start`.
- **Owner:** devops

#### U2-M4 (Medium). A revoked license still receives feature releases, and the docs say it does not
- **Where:** `docker/license-coverage-entry.ts:11-13`; `docker/smartcare:652-654`, `675`; `docs/install/README-draft.md` ("Coverage rule")
- **Scenario:** see "Revoked license" below.
- **Fix:** first the Founder decides (D9 in ARCHITECTURE P2.13.7). If revoked should be refused:
  - print `problem: state.problem?.code ?? null` in the tool;
  - add it as an input of `coverage_decision`, and refuse rule 3 (newer lines) when it is `REVOKED`;
  - keep rules 1 and 2, so fixes for the firm's own line still install;
  - do not refuse for `WRONG_DOMAIN` or `SUPERSEDED`;
  - add table rows for each.
  - Whatever the decision, correct the comment and the README sentence now.
- **Owner:** Founder (decision), devops (code)

#### U2-M5 (Medium). A real (tag) release can never pass the "CI passed" guard
- **Where:** `.github/workflows/release.yml:79-84`; `.github/workflows/ci.yml` (triggers: pull requests and `feature/**` pushes only)
- **Scenario:** a tag release must be on `master`, and the checks of that exact commit must have passed. CI never runs on `master`, so a merge commit has no checks: the current head of `master` has 0. Every tag release therefore fails. It fails safely, but the only way out is to weaken the guard. Also, a check that is still running counts as neither passed nor failed, so a half-finished CI run would be accepted.
- **Fix:** run CI on pushes to `master` too, including the Docker job (today limited to pull requests). In the guard, require every check to be completed, and require the named jobs (web tests, both builds, Docker image) to be `success`.
- **Owner:** devops

#### U2-M6 (Medium). Nothing tests a real package: one with `images/`, `SHA256SUMS` and `bundle.env`
- **Where:** `docker/tests/upgrade-stub.sh`, `docker/tests/stub-docker.sh` (has no `load`), `.github/workflows/ci.yml` (upgrade steps)
- **Scenario:** both the stub and CI pass `--image <name already on the machine>` with a package that has no `images/`. So the way every firm will install and upgrade (check sums, load, read `bundle.env`, switch image names) has never run. U2-H2 sits exactly there.
- **Fix:**
  - In the stub: add `load`, and let names move between image IDs. Cover a damaged tar, a tar missing from the list, a refused upgrade and a rollback, comparing image IDs before and after.
  - In CI: build a small package with `docker save` and two versions of one third-party image, then run install, upgrade and rollback from it.
  - In `release.yml`: run `./smartcare install` from the finished package on the runner before uploading it.
- **Owner:** devops

### Low

#### U2-L1 (Low). `--trusted-proxies` accepts "everyone", and its file is not in the backup
- **Where:** `docker/smartcare:53`, `367`, `194-198`
- **Scenario:** `0.0.0.0/0` is accepted, so any visitor can choose the address the rate limits see. `private_ranges` is also risky: on some servers (IPv6, Docker's user-space proxy) outside visitors reach Caddy from a private Docker address. The default is safe: without this option `{client_ip}` is the address of the connection. Separately, `caddy-global.d/` is not backed up, so after a move to a new server behind a proxy all visitors share one address and one rate limit.
- **Fix:** refuse `/0`, warn about `private_ranges`, and save and restore `caddy-global.d/` with the backup.
- **Owner:** devops

#### U2-L2 (Low). The lock can be wrong about who is alive
- **Where:** `docker/smartcare:214-224`
- **Scenario:** after a power loss the lock folder survives. If its process number is in use by another program, every command, `--recover` included, says "another smartcare is running" and waits for something that never ends. A lock held by another user (root) looks dead, because `kill -0` is not permitted.
- **Fix:** use `flock` on a file, which the system releases by itself. Otherwise also store the boot id and check the process name.
- **Owner:** devops

#### U2-L3 (Low). Small CLI gaps
- **Where:** `docker/smartcare:584`, `610-614`, `795-798`, `806`, `398`, `946`
- **Scenario and fix:**
  - `restore --with-support` says it brings the CLI back, but `install_support_from` skips it. Confirms architect item 3. After an automatic rollback this is correct, because the old CLI was never replaced. After a *finished* upgrade it leaves the new CLI with the old files. Put it back last, as a new file, or correct the text.
  - A successful `upgrade --recover` exits with 1. Return 0.
  - `SMARTCARE_IMAGE` exported in the shell is cleared for `upgrade` only, after the `--recover` branch. Clear it in `main` for every command except `install`.
  - `install` still starts everything at once, so a first start slower than about 2 minutes fails and leaves an `.env` that blocks a second try. Use the staged start.
  - If copying the new CLI fails, nothing is said (`946`). Check it, before the commit point.
- **Owner:** devops

#### U2-L4 (Low). A migration that crashes at once is noticed only after the full wait
- **Where:** `docker/smartcare:99-110`
- **Confirms architect item 3.** The site stays closed for 10 minutes, or longer when the wait was raised, before the rollback begins.
- **Fix:** read the container's restart count. After 3 restarts, or on the log line `[migrations] STARTUP STOPPED`, stop waiting and roll back. Do not use "unhealthy" for this: a long migration looks the same.
- **Owner:** devops

#### U2-L5 (Low). Every patch number above 0 is labelled a security patch
- **Where:** `.github/workflows/release.yml:54-55`
- **Confirms architect item 3; little effect.** The label matters only on the firm's own line, which rule 1 already allows, and when the installed line is unknown. The harm is wording: a normal fix is announced as "security patch".
- **Fix:** rename it to "patch on an existing line" in the text, or add a manual flag for real security fixes.
- **Owner:** devops

### Revoked license: which statement is right

**A revoked license still receives feature releases. The DevOps statement is wrong for the code as it is.**
- `computeLicenseState` returns `kind: "active"` with `problem: { code: "REVOKED" }`. There is no separate "revoked" kind. An existing test asserts exactly this (`tests/lic/unit/single-firm-entitlements.test.ts:399`).
- `license-coverage-entry.ts` prints only `state.kind`, so the CLI receives `"active"`. `problem` is dropped.
- `coverage_decision active ...` then allows any release dated on or before `updatesUntil` (run and confirmed). "Every state except active counts as no valid license" is true of the function, but a revoked license never reaches it as anything else.
- This stays so after the app itself has locked: the lockout happens later, in the request guard, and does not change `kind`.

| Case | What the server knows | Today | With the fix in U2-M4 |
|---|---|---|---|
| Key has `revocationCheck: false` (the default) | never asks | allowed | allowed |
| Not online since the revocation | last answer is "active", or none | allowed | allowed: it cannot know |
| Online, next monthly check not due yet | old answer | allowed | allowed for up to about 30 days |
| Revocation was received, then offline | `REVOKED` is stored | **allowed** | refused for new lines, own-line fixes allowed |
| Re-issued key with a higher `seq` installed | the old answer no longer matches | allowed | allowed, as intended |

The coverage tool reads the stored answer and makes no call of its own. So even with the fix, the real control is that the Founder does not send the package.

### The stub suite: does it mean anything?

**Yes for the script's own decisions, no for anything about Docker.** It is worth keeping in CI.
- **Trustworthy:** the order of steps, exit codes, the state file, `.env` edits, the saved release files, refusals before any change, and the coverage table. Removing "close the site before the backup" from the script made 6 checks fail.
- **Weak:** starting the app and Caddy together made only 1 check fail, and that by accident: the fake `docker` refuses to start Caddy on an unhealthy app, so it enforces part of what is being tested. (I tried only these two changes to completion.)
- **Not faithful:**

| Area | Real behaviour | Stub |
|---|---|---|
| Image names | `docker load` moves a name to a new image | no `load`; U2-H2 cannot show |
| `run` | starts the service's dependencies | does nothing with them |
| `.env` and shell | exported variables win; missing ones are errors | reads `.env` only |
| Health | takes time and can go up and down | immediate |
| `exec` | fails when the container is stopped | always works |
| Lost session | HUP with a dead terminal | SIGTERM with output in a file |
| Bucket files and app data | must come back after a rollback | copied, but never checked. CI checks app data, not bucket files |

### Items left open by DevOps

| Item | Judgement |
|---|---|
| Collections created by a failed migration stay after a rollback | **Backlog; does not block the commit or the first sale.** The only migration today is the baseline. It must be done before the first release whose migration creates a collection. See below for how. |
| A lower version is not refused | **Does not block the commit.** A downgrade needs a second release to exist, so do it before the second package ships. It is a few lines, so it fits this round. |
| The coverage rule lives in bash, not in `lib/license` | **Accept.** It is one pure function with a table test that runs in CI. Note for later: the *installed* CLI decides, so a bug in the rule or in the upgrade steps of the first shipped CLI also affects the upgrade that should fix it. Document the way out: copy `smartcare` from the new package by hand. |
| Rollback across Mongo or Silo feature versions is unsupported | **Accept, documented.** It blocks only a release that makes such a bump. Add a release guard that fails when the major.minor of the Mongo pin changes without an explicit flag. |

### The architect's proposals (item 4)

**Dropping both databases before `mongorestore`: right goal, wrong order. Do not do it as proposed.**
- It does add risk. Today `--drop` removes each collection just before it is restored, so a failure half way leaves the later collections untouched. Dropping everything first means a failure at the first step leaves nothing.
- Good checksums do not rule that failure out. They prove the files are unchanged, not that the server can load them. A full disk, a stopped container or a lost connection are the likely causes.
- **In an automatic rollback** the extra risk is small: the live database is the failed migration's output, and the verified backup is complete.
- **In a manual restore** it matters: the live database may hold the only copy of everything saved since that backup. `--drop` already destroys part of it, and dropping first destroys all of it.
- **Safest order:**
  1. Check the backup's checksums, and that there is enough free disk space.
  2. Close the site. Write the restore marker (U2-M3).
  3. Manual restore only: save the current data first as a normal backup, and print its path. Skip this in a rollback. If it cannot be made, stop, unless the operator passes an explicit flag for an unusable database.
  4. Run `mongorestore --drop` as today.
  5. **Only after it succeeded**, drop the collections that are not in the backup. Have `backup` write the collection names to a file for this. For older backups without the list, skip this step and say so.
  6. Restore the files and app data, start the app, wait for health, remove the marker, open the site.
- This gives the same clean result as dropping first, without a moment where nothing is left.

**Refusing a lower version with no override: agree.** The supported way back is `restore <pre-upgrade backup> --with-support`, which brings the matching data too. Three conditions:
- Compare the three numbers as numbers, so `2027.10` is above `2027.9`.
- When the installed or new version cannot be read (`unknown`, a test build), warn and continue, so that a fix is never refused by accident.
- Keep it outside `coverage_decision` and give it its own message, which names the restore command. The rollback does not pass through this check, so it is not affected.

### T-236 screen change

**Approve, no findings.**
- `mustChangePassword` is sent only when the box is ticked. The server stores it and enforces it at sign-in and in the request guard for the owner too.
- The secure-connection box shows what the server would use, and an untouched form keeps the saved value. Port 465 now turns it on in the wizard as well, which was a real trap before.
- The saved password is still never sent to the browser. Labels and help text are linked to their fields.

### What blocks what

| | Items |
|---|---|
| Fix before T-231 is committed as done | U2-H1, U2-H2, U2-H3, U2-M1, U2-M2, U2-M3 |
| Before the first sale | U2-M4 (decision and wording), U2-M5, U2-M6, U2-L1 to U2-L3, plus a green CI run of the new upgrade steps and one trial run of the release workflow |
| Before the second release | Lower-version check, leftover collections, U2-L4 |
| Backlog | U2-L5, coverage rule in `lib/license` |

### Top 3 must-fix
1. **U2-H1 (devops):** remove the state file before the site opens, in both `upgrade` and `restore`, and make `--recover` ask first.
2. **U2-H2 (devops):** give the bundled third-party images names that include their version and digest.
3. **U2-H3 (devops):** `restore` into a fresh folder must refuse a project name that is already in use.

## T-231 final check

2026-12-12, code-reviewer. Scope: T-231 fix round 2 (uncommitted: `docker/**`, `Dockerfile`, `.github/workflows/**`, `docs/install/README-draft.md`) and T-243.

**Verdict: do not commit T-231 yet. Three blockers, each a few lines in `docker/smartcare`. T-243 is OK to commit.**

All nine findings from the re-review are fixed in the code. The three blockers are new dead ends: the site is down and the script refuses every command that would bring it back. None of them deletes data.

Blocking rule used: only what can lose or expose firm data, or breaks install, backup, restore or upgrade.

**Checks run**

| Check | Result |
|---|---|
| `docker/tests/upgrade-stub.sh` | 133 passed, 0 failed |
| `shellcheck` (CLI and tests) | clean |
| `actionlint` | info notes only |
| Unit tests: both issuer files, `web-license`, `web-owner` | 117 of 117 pass |
| My own reproductions | fake `docker`, scratch copies of the CLI |
| Real Docker, and the new CI steps | **not run** |

### a. Earlier findings

| ID | Status | Evidence |
|---|---|---|
| U2-H1 | Fixed | Failed rollback, then manual restore, then `--recover`: "Nothing to do", later data kept. Same after `kill -9` and after TERM while Caddy opens |
| U2-H2 | Fixed | Names hold version and digest; test 13 and CI step 5a compare image IDs |
| U2-H3 | Fixed | Test 15: refused before anything is written |
| U2-M1 | Fixed | Test 16, and the mutants below |
| U2-M2 | Fixed for an unfinished upgrade or restore | Test 17. After the restore succeeds, see U3-M4 |
| U2-M3 | Fixed | Test 18 |
| U2-M4 | Fixed | The tool prints `problem`, the rule refuses newer lines for `REVOKED`; matches D9 |
| U2-M5 | Fixed, by reading | CI now runs on `master`; the guard needs completed and successful jobs |
| U2-M6 | Fixed, by reading | CI step 5 uses a real package; the release job installs from the finished one |

### b. Would the two tests catch the old bugs?

Yes, both. I put the old behaviour back into scratch copies and ran the two tests.

- **H1, commit after the site opens:** 4 checks of section 12 fail. One check passes wrongly: "data saved after the commit is still there". The fake Caddy adds that record again during the rollback, so it can never be missing. Low: add the record only once.
- **M1, pseudo-terminal:** with the old `say`/`warn`/`die` and no switch to the log file, both checks fail. With only one of the two protections removed the test still passes, because either one is enough.
- **Gap (Low):** section 12 checks "state file gone before Caddy opens" for `upgrade` only. Add the same check for `restore`; the stub already logs `marker=`.

### c. CI bucket check: it proves nothing today, and not because of permissions

The app user may delete (`docker/minio-init.sh` grants `s3:DeleteObject`). The broken image fails earlier: it calls `require("minio")`, but `minio` is not in the runtime image (`Dockerfile:45` says so, and the local build trace has `mongodb` but no `minio`). The script changes the database, then stops at that line. The bucket is never touched, and both bucket checks pass.

**Make it fail loudly** (`ci.yml:350-363`):
1. Copy the pinned `mc` binary into the broken image and use it for the bucket changes.
2. Delete the marker file, confirm with `mc stat` that it is gone, upload `from-broken-image.txt`, confirm that it is there.
3. Only then print `ci: bucket changed`, then exit 1.
4. In the job, require that line: `grep -q 'ci: bucket changed' <<<"$out"`. The rollback prints the last 40 app log lines, so it will be in the output.

Severity Medium, before the first sale. Owner: devops.

### d. Power loss between stopping the site and the commit

- **Site open on an unfinished upgrade: no.** Docker does not restart a container that was stopped on purpose, so Caddy stays down after a reboot. The app may finish migrating, but nobody can reach it. (Docker's documented behaviour, not tested here.)
- **Power loss after the swap:** `--recover` rolls back correctly. Reproduced.
- **Power loss during the backup: no way forward.** See U3-H1.
- **Caddy still running at step `stopped`** (power loss before the stop finished): the old site is open on the old data, which is harmless. `--recover` has no reason to refuse here, because it restores no data in this step.

### e. Safety backup and leftover collections

- Collections are dropped only after that database was restored. No new loss path there.
- A full disk can block a needed rollback: U3-H2.
- The safety backup has order problems: U3-M1 and U3-M2.

### New findings that block the commit

#### U3-H1 (High). `upgrade --recover` stops without a word when there is no backup yet
**Where:** `docker/smartcare:955`
**Scenario:** the server loses power, or the process is killed, during the pre-upgrade backup. The state file says `step=stopped` with an empty `backup=`. `--recover` reads a manifest that does not exist, `set -e` ends the script, and it prints nothing (exit 1). `start`, `backup`, `import` and `upgrade` all refuse and point back to `--recover`. The site stays down until someone deletes `.upgrade-state` by hand. The same happens when the backup folder is missing. Reproduced, also with a real `kill -9`.
**Fix:** add `|| true` to that line. For steps `stopped` and `backed-up`, skip the "site is OPEN" refusal and say "nothing was changed, starting the site again". Add a test with an empty `backup=`.
**Owner:** devops

#### U3-H2 (High). The disk check can refuse the rollback, with no way around it
**Where:** `docker/smartcare:663-665`
**Scenario:** the pre-upgrade backup has just used the disk. The new version fails, and the rollback needs as much free space as the backup's size. If that is missing it stops with "ALSO failed". `--recover` and `restore --with-support --skip-safety-backup` stop at the same line. The data is safe, but the site stays down. Reproduced.
**Fix:** in a rollback, and with `--skip-safety-backup`, only warn. In `upgrade`, check the free space before closing the site (about twice the size of the last backup) and refuse there.
**Owner:** devops

#### U3-H3 (High). An old log line makes a good restore fail, every time
**Where:** `docker/smartcare:120` (`wait_app_healthy`)
**Scenario:** the app once logged `[migrations] STARTUP STOPPED`, for example because MongoDB was slow after a reboot. A restore without a release change starts the same container again, and its old log is still there. The wait finds the old line and gives up at once. The marker stays and the site stays closed. The message says to run the restore again, which fails the same way, and `start` refuses because of the marker. Reproduced twice in a row; the same run without the old line succeeds. That a real container keeps its log across a stop and start is Docker's documented behaviour, not tested here.
**Fix:** note the time before `dc up` starts the app and read only newer lines (`dc logs --since <time>`). Add a test with an old line and an app that becomes healthy. `start` and the "start the old site again" path use the same function.
**Owner:** devops

### New findings that do not block the commit

#### U3-M1 (Medium). `restore --with-support` changes the release before the safety backup
**Where:** `docker/smartcare:716-737`
**Scenario:** `.env` and the release files are replaced first. If the safety backup then fails, the message says "nothing was replaced", which is false, and there is no marker. `start` then runs the old app on the newer data. Reproduced. The safety backup also records the old release next to the new data.
**Fix:** see U3-M2.
**Owner:** devops. Before the first sale; best done now.

#### U3-M2 (Medium). The site is open while the safety backup is made
**Where:** `docker/smartcare:729-739`
**Scenario:** the app is stopped only after the safety backup. Anything saved during those minutes may be in neither copy. `README-draft.md` describes the opposite order (close the site first). Reproduced.
**Fix, for both:** stop Caddy and the app, make the safety backup, open the site again if that fails, then write the marker, then replace the release files, then the data.
**Owner:** devops. Before the first sale; best done now.

#### U3-M3 (Medium). An odd line in the collection list makes a backup impossible to restore fully
**Where:** `docker/smartcare:521-524`, `614-625`
**Scenario:** if `mongosh` prints a warning into the list while the backup is made, every restore of that backup stops after the first database, with the site closed. Reproduced with a fake warning line; I have not seen a real `mongosh` do this. Separately, an empty list makes the cleanup drop every restored collection in that database. The script does this (the stub received an empty keep list), but I know of no real way to get an empty list from a database with data.
**Fix:** check the list when the backup is made and leave it out if it is wrong. During a restore, warn and skip the cleanup instead of stopping. Never act on an empty list.
**Owner:** devops. Before the first sale.

#### U3-M4 (Medium). `backup --keep N` does delete upgrade and safety backups
**Where:** `docker/smartcare:598-600`
**Who is right:** the guide writer. Making an upgrade or safety backup never deletes anything. But the next ordinary `backup --keep N` counts every complete folder and removes the oldest. With `--keep 3`, the pre-upgrade backup was gone after the third nightly backup. `OPERATIONS.md:77` is correct; `README-draft.md:122` ("never pruned") is wrong.
**How serious:** it does not block the commit. Nothing is deleted without `--keep`, the guide recommends 14, and the guide says what happens. It still matters, for two reasons:
- The pre-upgrade backup is the only supported way back to the old version, and nothing tells the operator when it goes.
- Each failed restore attempt adds a "complete" safety backup of half-restored data. After three failed attempts, one good one and `backup --keep 3`, the good backup was deleted and copies of the half-restored data were kept. Reproduced.

**Smallest fix:**
1. Write `kind=upgrade`, `kind=safety` or `kind=normal` into `manifest.txt`.
2. `--keep N` counts and deletes only `normal` backups (no `kind` means `normal`).
3. Keep the newest `upgrade` and the newest `safety` backup always; older ones of those kinds may go.
4. Do not make a new safety backup while `.restore-unfinished` exists: the first one holds the real data.

Until then, correct `README-draft.md:122`.
**Owner:** devops. Before the first sale.

#### Low

| ID | Problem | Fix | When |
|---|---|---|---|
| U3-L1 | `ci.yml:172`: the Docker job lost its `if:`, so it runs in full (up to 50 minutes) on every push to `feature/**` as well. The comment says pull requests and `master` only | `if: github.event_name == 'pull_request' \|\| github.ref == 'refs/heads/master'` | Best before the push (runner minutes) |
| U3-L2 | `start` says "the app did not become healthy" also when only Caddy failed; a rollback says "back and running" when Caddy could not open | Handle return code 2 in both | Before the second release |
| U3-L3 | `.partial` folders of killed backups are never removed and use disk | Remove old ones at the next backup, under the lock | Before the second release |
| U3-L4 | `upgrade --recover` writes no log file | Set `SMARTCARE_LOG` there too | Backlog |
| U3-L5 | The two test gaps from part b | As described there | Backlog |

Owner of all: devops.

### T-243 (revocation check on by default)

**OK to commit, no findings.** A new license has the check on, and an explicit "off" is kept. A re-issue without the field keeps the stored value; switching it on still needs confirmation. The tests cover all of this against the database, and `docs/API.md` matches.

### What blocks what

| | Items |
|---|---|
| Before the commit | U3-H1, U3-H2, U3-H3 |
| Before the first sale | U3-M1 to U3-M4, the CI bucket check (c), a green CI run of the upgrade steps, one trial run of the release workflow |
| Before the second release | U3-L2, U3-L3 |
| Backlog | U3-L4, U3-L5 |

U3-L1 is a one-line change worth making before the push. No full re-review is needed after the three fixes: one new test for each, plus a green stub run, is enough.
