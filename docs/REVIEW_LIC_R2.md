# LIC Release 2: code and security review

- **Scope:** `feature/lic-r2` against `feature/lic-r1` (`git diff feature/lic-r1 -- . ':!docs' ':!design'`), plus the untracked R2 files: `lib/license/**`, `lib/edition.ts`, `lib/handlers/host-binding.ts`, `lib/integrations/**`, `lib/storage/**`, `lib/auth/**`, `lib/auth-channels.ts`, `lib/branding.ts`, the new services (setup, instance, owner, ownerSettings, dataExport, inquiry, serviceCenterAccount, singleFirm, firmWhatsApp, licenseIssuer), `proxy.ts`, `instrumentation.ts`, the new `app/api/{setup,license,licenses,instance,health,owner,master-admin/licenses,firm-admin/{exports,inquiries,service-center-accounts,whatsapp}}/**` routes, `components/{owner,license,master-admin/licenses,auth,branding,data-export}/**`, `scripts/lic/**`, `scripts/check-edition-build.mjs`, `.github/workflows/ci.yml` and `tests/lic/fixtures/test-keys/**`.
- **Method:** I read the code against ARCHITECTURE P2.9-P2.15, API.md L3-L5, DECISIONS 2026-12-11, REVIEW_LIC_R1.md and SECURITY_REVIEW_WEB.md. The threat model is the one in the brief: a technically capable firm that owns its server, DB, env, proxy and clock and wants more features, and an outside attacker against both editions.
- **Runs:**
  - `npx vitest run --no-file-parallelism tests/lic` against 127.0.0.1:27019, database `licr2rev_test`. Result: 51 files and 998 tests, of which 993 pass and 5 fail. All 5 failures are in QA's new `tests/lic/e2e/single-firm/paid-features-env.e2e.test.ts`. That test reproduces C1 independently. The pre-R1 parity suite (`tests/lic/parity/pre-r1-routes.test.ts`, 161 frozen routes) passes.
  - `npx tsc --noEmit`: 15 errors. 13 are in files R2 does not touch (`components/ui/chart.tsx`, `components/ui/calendar.tsx`, `components/modals/product-form.tsx`, `lib/services/contact.service.ts`, `scripts/check-onsite-parts.ts`). They look like drift from the `latest`-pinned UI dependencies in the local `node_modules`. The other 2 are in QA's new `tamper.e2e.test.ts`. None is in R2 production code.
  - I did not start a server, run a build, or touch any other database. `npm audit` could not reach the registry from this sandbox.
- **Date:** 2026-12-11
- **Verdict:** **CHANGES REQUIRED.** Two Critical findings break the promise that paid features stay paid:
  - **C1:** a lifetime install's module and limit enforcement is switched by its own `.env`, and the default is "not enforced".
  - **C2:** one malformed field in the firm's own DB makes every license check fail open.

  Both fixes are small and local. One High finding (H1) needs a Founder decision, because the recovery token as built lets whoever holds the SaaS master-admin role take over any lifetime install.

| Severity | Count |
|---|---|
| Critical | 2 |
| High | 2 |
| Medium | 7 |
| Low | 12 |

---

## What holds up (checked, no finding)

- **Signature format.**
  - Every segment is decoded strictly: `decodeSegment` re-encodes each base64url segment and compares, so no character can be changed (`lib/license/format.ts:82-85`).
  - The header must be exactly `{alg, kid, typ}`: any extra field such as `crit` or `jwk` is MALFORMED. `alg` is pinned to EdDSA and `typ` is checked per object kind.
  - The `kid` is looked up with `hasOwnProperty`, and only Ed25519 keys are imported.
  - The payload is parsed only after the signature verifies, and the zod schemas are `.strict()` (`verify-token.ts:40-72`).
  - The instance certificate must match the license field by field (`verify.ts:164-174`).
  - The issuer verifies every key it signs with the install-side code (`issuer.ts:243-244`).
- **Test key.**
  - No file under `lib/**` or `app/**` imports `tests/lic/fixtures`, and neither the kid `sc-lic-test-1` nor the marker appears there.
  - `registerTestPublicKey` throws unless `NODE_ENV === "test"`, and nothing in production code calls it. An install that sets `NODE_ENV=test` still trusts no test key, because the map is empty.
  - `SMARTCARE_TRUST_TEST_KEY` no longer exists in the code. `PRODUCTION_PUBLIC_KEYS` is empty, which is safe until T-186; it is a release blocker for the first real license.
- **Edition as a build fact.** `lib/edition.ts`, `proxy.ts`, `instrumentation.ts`, `master-admin-lazy.tsx` and `licenses/status` all read the literal `process.env.SMARTCARE_EDITION` that `next.config.mjs` inlines. The one exception is M4.
- **masterAdmin is locked out of single-firm.**
  - `withAuth` step 5 answers 401 for this role, after re-reading it from the DB (`api-handler.ts:197`).
  - Login refuses it and records `tamper_detected` (`login.service.ts` `refuseOutOfEditionRole`).
  - The `master-admin/*` routes are 404 by the route table, and the dashboard chunk is dropped from the build.
- **Master password in single-firm.**
  - It looks only at active `owner` accounts.
  - It opens only users of the owner's firm, and never the owner or a masterAdmin (`login.service.ts:42-69`).
  - It keeps the global cap of 30 tries per 15 minutes, and every use is written to `loginAuditLogs` as `master_override_login`.
  - A firm admin cannot touch the owner: the employee and engineer mutations are scoped by `role` (`employee.service.ts:107-150`, `engineerScope`), and `owner.service.ts` only ever targets `role: "firmAdmin"` within the owner's own firm.
- **Setup wizard.**
  - The setup code has about 50 bits of entropy (10 characters from a 32-symbol alphabet), is stored as a salted SHA-256 and compared with `timingSafeEqual`.
  - Wrong codes are limited to 10 per IP per 15 minutes and 50 per hour for the whole server. A correct code skips the failure counters, so flooding cannot lock the installer out.
  - The owner and firm slots are claimed atomically on `installState` (`setup.ownerId` / `setup.firmId`), and the loser of a race deletes its document.
  - Completion is a conditional update inside a transaction. After it, every `/api/setup/*` answers 404.
  - The `SETUP_REQUIRED` gate fails closed (`api-handler.ts:59-66`). The proxy fails open, but only for pages, which can do nothing without the API.
- **Recovery token mechanics.**
  - The token is EdDSA-signed with its own `typ`. The TTL is enforced at verification (`exp - iat <= 48 h`), and `lid` and domain must match the request host.
  - The nonce is claimed with `$ne` + `$push` inside a transaction, so two concurrent redemptions cannot both succeed.
  - Input errors do not consume the token, and redemption is limited to 10 per IP per hour. (The design risk is H1.)
- **Issuer.**
  - Every route is `withAuth([... "masterAdmin"])`, and an impersonation token carries the impersonated role.
  - The key is read only from env or a file, checked against the trusted public key for its `kid`, and never logged or returned: the errors are generic.
  - Reductions of modules or limits need `reduce: true`, and the audit entry is written in the same transaction as the change.
  - `currentSeq` is updated optimistically, so two concurrent re-issues cannot both win.
  - `/api/licenses/status` validates `lid` and `seq` before signing and allows 60 calls per IP per hour.
- **Secrets.**
  - AES-256-GCM uses a fresh 12-byte IV per value and checks the tag. A broken or missing key means "not configured", never a 500 on read.
  - GET and the audit entries show only "set" / "not set" and the token's last 4 characters.
  - SMTP error text is built from the error code only. Graph error text is redacted against the stored secrets.
- **Tenancy.**
  - Exports filter every collection by the `firmId` that `withAuth` re-read from the DB. Downloads stream through the app after a firm check, and stored files are included only under `<folder>/<firmId>/` with `..` refused.
  - Inquiries, the firm WhatsApp inbox and service-center accounts are single-firm only, by route table.
  - Owner settings require `role === "owner"`.
- **SaaS parity.**
  - Every pre-R1 route behaves as before (frozen parity suite green).
  - WhatsApp sends in SaaS are byte-identical: same template, language and components, and `resolveTemplate` passes SaaS through unchanged.
  - The inverted `MINIO_USE_SSL` meaning is preserved when `STORAGE_USE_SSL` is unset.
  - `isFirmAdminRole` matches nothing new in SaaS. The edition 404 comes before the role check only for routes that do not exist in that edition.

---

## Critical

### C1. On a lifetime install, the firm's own `.env` decides whether paid modules and limits are enforced, and the default is "not enforced"
- **Where:**
  - `lib/entitlements/config.ts:10-28`: `ENTITLEMENTS_ENFORCEMENT` is unset/unknown = `shadow`; `LIMITS_ENFORCEMENT=off` is honoured; `checksDisabled()`.
  - `lib/entitlements/guard.ts:70-86` (`modeFor` / `applyEnforcement`: shadow only logs).
  - `lib/handlers/api-handler.ts:225` (step 6 is skipped entirely when both modes are `off`).
  - `lib/entitlements/firm-checks.ts:28,39,56,67,83,98` (side effects and sub-actions; in shadow, WhatsApp follows the DB flag `firms.enableWhatsApp`).
  - `lib/entitlements/limits.ts:49,61,97`, `lib/entitlements/guard-public.ts:38`, `lib/services/crossTenantAccess.ts:46,62`.
  - `lib/entitlements/client-view.ts:43`: the web and mobile clients gate only when the server reports `on`, so the UI unlocks too.
  - `.env.example:65` ships `ENTITLEMENTS_ENFORCEMENT=shadow`.
- **Scenario:**
  1. A firm buys a lifetime key with 5 modules and 2 employees. The installer copies `.env.example`, or sets nothing.
  2. Every unlicensed module route (stock, on-site, transport challans, Tally, the WhatsApp inbox and so on) answers 200 and only logs `would-deny`. QA's test confirms this: `GET /api/stock` returns 200, not 403 `FEATURE_DISABLED`.
  3. If the firm adds `LIMITS_ENFORCEMENT=off` to its own `.env` and restarts, the employee, engineer, product, monthly-RMA, storage and branch limits all disappear.
  4. That one setting also switches off the WRONG_DOMAIN and REVOKED lockout, because `access.state = "blocked"` follows `LIMITS_ENFORCEMENT`.

  No new key, no code patch and no DB edit are needed. This is far below the P2.13.3 bar ("patching the server code").
- **Fix (backend-engineer):**
  - In `config.ts`, return `"on"` from `enforcementMode()` and `limitsEnforcementMode()`, and `false` from `checksDisabled()`, whenever `edition() === "single-firm"`. The edition is inlined at build time, so this cannot be switched at runtime. Keep the SaaS behaviour exactly as it is.
  - `client-view` then reports `on` automatically.
  - Make QA's `paid-features-env.e2e.test.ts` pass and keep it in CI.
  - **devops-engineer:** remove the two enforcement variables from the single-firm env template and installer, and document them as SaaS-only in P2.18.

### C2. A DB edit makes the license check throw, and every guard then fails open
- **Where:**
  - `lib/entitlements/resolver.ts:182-188` (`databaseDifferences`: `key in storedLimits` throws `TypeError` when `firms.entitlements.limits` is a number or string). It is called from `resolveSingleFirm` at `:197-235` and `getSingleFirmEntitlements` at `:237-243`.
  - Every consumer treats an error as "allowed":
    - `api-handler.ts:226-251` (logs `[entitlements] error` and runs the handler unchecked)
    - `limits.ts:50-55` (`limitFor` returns `null` = unlimited)
    - `firm-checks.ts:26-45` (all modules on / no entitlements)
    - `crossTenantAccess.ts`
  - "Firm not found." is also mapped to "no checks" (`api-handler.ts:227-230`, `limits.ts:53`).
- **Scenario:** The firm runs `db.firms.updateOne({}, {$set: {"entitlements.limits": 1}})`. From then on, every `getEntitlements` call throws `Cannot use 'in' operator to search for 'employees' in 1`. As a result:
  - every module route runs with no module check;
  - every limit is null;
  - WhatsApp side effects are allowed;
  - the lockout never fires.

  This holds even once C1 is fixed and the mode is `on`. The R1 fail-open rule (H2: "never take a live SaaS firm down") was designed for the Founder's own trusted DB. On a lifetime install the DB belongs to the attacker, so fail-open turns any data error the attacker can cause into an unlock. P2.10.5 promises "DB edited ... no effect".
- **Fix (backend-engineer):**
  1. `resolveSingleFirm` must never throw on firm data. Compute the tamper difference inside try/catch, only on values that pass `typeof x === "object" && x !== null && !Array.isArray(x)`, and report a malformed `entitlements` field as tamper.
  2. In single-firm, an error in the entitlement path must fail **closed**: 503 `LICENSE_INVALID`, or `access: blocked`, never "unchecked". Apply this in `withAuth` step 6, `limitFor`, `entitlementsOrNull` / `firmModuleFlags`, `crossTenantAccess` and `guardPublic`.
  3. In single-firm, "Firm not found." for a firm-bound user means blocked, not "no checks".
  4. Add unit tests:
     - `entitlements.limits = 1`, `entitlements = "x"` and `entitlements.modules = []` → an unlicensed module is still 403;
     - a user whose `firmId` has no firm document → refused.

---

## High

### H1. The recovery token lets anyone who holds the SaaS master-admin role take over any lifetime install remotely, with no action or warning on the install (a Founder backdoor in practice)
- **Where:**
  - `lib/license/install.ts:178-217`: `redeemRecovery` needs only the signed token plus a request to the licensed host. It resets the owner's password, email and phone and clears `mustChangePassword`.
  - `lib/license/tokens.ts:44-57`.
  - `lib/services/licenseIssuer.service.ts:282-304`: any `masterAdmin`, no re-authentication, no rate limit, no second person.
  - `app/api/master-admin/licenses/[lid]/recovery-token/route.ts:17`.
- **Scenario:**
  1. The SaaS MongoDB port is still exposed (DECISIONS 2026-12-11, accepted only for "forged licenses"). An attacker with DB write access inserts a masterAdmin user, or sets a known bcrypt hash on an existing one, and signs in on smarttcare.com.
  2. For each `lid` in `licenses`, they call `POST /api/master-admin/licenses/<lid>/recovery-token`. Signing succeeds because `LICENSE_SIGNING_KEY` is in the same server's environment.
  3. They `POST https://<firm-domain>/api/license/recover` with their own password, email and phone. They now own each self-hosted firm's owner account.
  4. That account's password is also the master password, which opens every staff account on the install. Nothing tells the real owner until they are locked out.

  A rogue or coerced master admin can do the same without any breach. This contradicts P2.15-5 ("Founder backdoor: none ... owner-initiated"): "owner-initiated" is a process statement that the code does not enforce. The impact is much larger than the forged-license risk the Founder accepted: it is the data of every lifetime customer.
- **Fix (backend-engineer; needs a Founder decision, recommendation below):**
  1. Bind redemption to proof of control of the server. On `/recover`, the install writes a one-time recovery code to the server log and `SETUP_CODE_FILE`, as the setup code is. The owner (or their IT) reads it from the server and gives it to the Founder. The token must carry `sha256(code)`, or redemption must also present the code.
     - A self-hosted firm controls its server, so a real owner can always recover.
     - For Founder-hosted copies, the Founder has the server anyway.
  2. Notify the current owner by WhatsApp and email at redemption, and record a non-dismissable banner and audit entry on the install.
  3. On SaaS, require password re-entry for `recovery-token` (and for license issue/re-issue), add a rate limit (for example 5 per day), and alert on use.
  4. Optionally, add an owner setting "Disable remote recovery". The default is the Founder's call.
- **Question for the Founder:** May a recovery token work without someone having access to the firm's server?
  - **Recommended answer:** no. Require the server-side recovery code (fix 1) and notify the owner (fix 2).

### H2. WhatsApp attachments are served from the app's own origin with the sender's content type (stored XSS from any WhatsApp sender), and R2 turns the victim session into a license-signing and owner-takeover session
- **Where:**
  - `lib/services/firmWhatsApp.service.ts:82-99` (new, single-firm, owner and firm admins).
  - `app/api/master-admin/whatsapp/media/[mediaId]/route.ts:17-22` (pre-existing, SaaS).
  - Both return `Content-Type: info.mime_type`, with no `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` or CSP.
  - `components/whatsapp-inbox-view.tsx:167,185` opens the link in a new tab ("Open").
- **Scenario:**
  1. Anyone sends the business number a WhatsApp document `invoice.html` (`text/html`) containing a script.
  2. The SaaS master admin clicks "Open" in the inbox. The script runs on smarttcare.com with the master admin's cookie.
  3. It calls `POST /api/master-admin/licenses` (unlimited licenses for any domain) or `.../recovery-token` (H1), plus any existing master-admin action.

  On a lifetime install, the same document reaches the owner through the new firm inbox route, and the script can create firm admins, read all data, or paste a key. The firm inbox UI is not wired yet; the API already exists. The bug pre-dates R2, but R2 raises what the master-admin session can do from "manage firms" to "mint keys and take over installs".
- **Fix (backend-engineer):** In both media routes:
  - Serve only an allowlist of inline types (`image/jpeg`, `image/png`, `image/webp`, `audio/*`, `video/mp4`, `application/pdf`) and send everything else as `application/octet-stream` with `Content-Disposition: attachment`.
  - Always add `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none'`.
  - **frontend-engineer:** add `download` to the "Open" link for document kinds.

---

## Medium

### M1. Going back to an older, more generous key needs no DB skill when `SMARTCARE_LICENSE_FILE` is used, and only a one-field edit otherwise; P2.13.3 does not say so
- **Where:**
  - `lib/license/source.ts:60-62` (file mode loads only the file).
  - `lib/license/install.ts:56-58` (file mode refuses paste, so `highestSeq` is never raised).
  - `lib/license/state.ts:100-130` (the only floor is `installState.highestSeq`, which the firm can edit).
  - `lib/services/licenseIssuer.service.ts:307-313` (`/api/licenses/status` answers `active` for a superseded `seq`).
  - `lib/license/tokens.ts:74-78` (the revocation answer's `seq` is not compared).
- **Scenario:** The Founder re-issues seq 3 with `reduce: true`, for example after a partial refund or a module removed from the deal. The firm still has its seq 2 file.
  - With `SMARTCARE_LICENSE_FILE`, it points the variable at the seq 2 file and restarts. OLDER_THAN_INSTALLED is never checked against anything.
  - Without it, it runs `db.installState.updateOne({_id:"install"},{$set:{highestSeq:2, licenseJws:<seq2>,...}})`.

  The more generous key is back in both cases. Even with `revocationCheck`, the status endpoint calls seq 2 `active`. The code comment at `install.ts:17-18` admits this, but ARCHITECTURE P2.10.5 says "Lower seq ... refused" and P2.13.3 does not list it.
- **Fix:**
  - **backend-engineer:**
    - In file mode, persist `highestSeq` with `$max` from the verified file, so the boot check has a floor.
    - Have `/api/licenses/status` answer `revoked` (or a new `superseded`) for a `seq` below `currentSeq`, and compare `seq` in `verifyRevocationToken`.
  - **architect / Founder:** add to P2.13.3: "seq rollback is detected only with `revocationCheck`; reductions are protected by the contract".
  - **frontend-engineer:** add the same warning to the reduction-confirm dialog.

### M2. A lifetime license unlocks every firm document on the install, not just the install's firm
- **Where:**
  - `lib/entitlements/resolver.ts:163,237-243`: single-firm entitlements are returned for any `firmId`.
  - `lib/services/singleFirm.service.ts:16-20` defines "the install's firm" as the oldest one, but nothing enforces it.
- **Scenario:** The firm inserts a second `firms` document and a firm admin for it. Every R2 code path now gives that second business the full licensed modules and its own full set of limits, on the same licensed domain and through the store app. One lifetime sale then serves two companies (group companies, or resale as a hosted service), and only a DB insert is needed.
- **Fix (backend-engineer):** In single-firm, return the license entitlements only when `firmId` equals `installState.setup.firmId`. Any other firm gets `access: blocked`, all modules off, and a `tamper.detected (firm)` entry. Add a test.

### M3. The owner's master password can be reset to 6 characters through "forgot password"
- **Where:**
  - `lib/services/passwordReset.service.ts:13,204-206,233-237` (minimum 6; also clears `mustChangePassword`).
  - The 12-character rule with letters and digits is enforced only in `profile/update` (`app/api/profile/update/route.ts:104`), the wizard and the owner service.
- **Scenario:** The owner uses forgot-password and picks `abc123`. That is now the master password, which opens every account on the install. Each wrong password on any account is also a guess at it; the global cap of 30 per 15 minutes allows about 2,900 dictionary guesses a day.
- **Fix (backend-engineer):** In `resetPasswordWithOtp` (and `updateAnyUserPassword`), call `passwordPolicyError` when `isSingleFirm()` and the target is owner or firmAdmin.

### M4. Storage reads the edition at runtime, so a lifetime install can default to, and trust, the Founder's storage domain
- **Where:** `lib/storage/config.ts:42-44` (`env.SMARTCARE_EDITION` through a parameter is not inlined by Next), used at `:86-91`.
- **Scenario:** `SMARTCARE_EDITION` is a build-time variable (P2.18), so a single-firm container normally does not set it at runtime, and `isSaasEdition()` is then **true**. Two things follow:
  - If `STORAGE_PUBLIC_URL` / `MINIO_PUBLIC_URL` is unset, every upload and PDF link becomes `https://storage.smarttcare.com/smart-care/...`: broken links on the firm's install.
  - Every install accepts `storage.smarttcare.com` URLs as its own in the on-site photo and payment-proof checks and in export file collection.

  Setting the variable at runtime flips this one path, which breaks "the edition is a build fact".
- **Fix (backend-engineer):** Use `edition()` from `lib/edition.ts`, as every other module does. Tests can keep passing an explicit edition argument.

### M5. Full-data export zips sit in the public storage bucket, and expiry happens only if someone looks
- **Where:**
  - `lib/services/dataExport.service.ts:320-328`: the zip is stored as `exports/<firmId>/<id>-<16 hex>.zip` in the same bucket that serves PDFs publicly.
  - `:181-193` and `:235-242`: expiry and deletion happen only in `viewOf` / `startExport`, never on a schedule.
- **Scenario:**
  - On smarttcare.com the bucket is anonymous-read (REVIEW_BATCH1 B2), and whether anonymous `ListBucket` is off was never confirmed. If listing is allowed, anyone can list `exports/` and download every firm's complete data: customers, phones, addresses, staff and service history.
  - Even without listing, a zip that nobody re-opens stays readable forever, not for 7 days.
- **Fix:**
  - **devops-engineer:** confirm `mc anonymous get` shows GetObject only, and add a deny for `exports/*`, or keep exports in a private bucket. Add a MinIO lifecycle rule that deletes `exports/` objects after 7 days.
  - **backend-engineer:** move export objects to a private bucket or prefix. The download already streams through the app, so nothing else changes.

### M6. Any firm admin can fill the SaaS server's disk with exports
- **Where:**
  - `dataExport.service.ts:159-178`: no rate limit, only "one running at a time".
  - `:282-323`: up to 2 GB of files per run is staged in `os.tmpdir()` on the web host, then copied into MinIO.
  - Zips are not counted against the firm's `storageGb` limit, and old ones are kept 7 days or longer (M5).
- **Scenario:** A firm admin with 2 GB of attachments starts an export as soon as the previous one finishes. That is roughly 48 per day, about 100 GB a day in MinIO, plus tmp churn on the VPS that serves every firm. The disk fills and smarttcare.com goes down.
- **Fix (backend-engineer):**
  - Limit exports per firm (for example 3 per 24 hours).
  - Delete the firm's previous ready zip when a new one completes.
  - Check free tmp space before starting.
  - Heartbeat per file as well as per collection (a long file phase currently looks stale after 30 minutes, which allows a second concurrent run).

### M7. CI proves neither that the edition is really inlined nor that the committed test key is absent from a build
- **Where:**
  - `scripts/check-edition-build.mjs:11,21-27`: it reads `required-server-files.json` (the config, not the compiled code) and scans only for the marker string and the kid.
  - `.github/workflows/ci.yml:99-104`.
- **Scenario:**
  - The whole single-firm model rests on `process.env.SMARTCARE_EDITION` being replaced in every server chunk, including `instrumentation.ts` and `proxy.ts`. If any chunk kept a live read, a firm could set `SMARTCARE_EDITION=saas` and become an unlicensed SaaS server with DB-driven entitlements. M4 is already one such read.
  - During T-186, someone could add `tests/lic/fixtures/test-keys/test-public.pem` to `PRODUCTION_PUBLIC_KEYS` under a new kid. The private key is committed in the repository, so anyone could then sign licenses, and the current check would pass.
- **Fix (devops-engineer):**
  - In the single-firm build job, fail if `grep -R "process.env.SMARTCARE_EDITION\|env.SMARTCARE_EDITION" .next/server` finds anything outside `node_modules`.
  - Add the base64 bodies of `test-public.pem` and `other-public.pem` to `MARKERS`.
  - **backend-engineer:** add a unit test asserting that `PRODUCTION_PUBLIC_KEYS` contains none of the committed test public keys.

---

## Low

| # | Finding | Where | Fix | Owner |
|---|---|---|---|---|
| L1 | Any authenticated user (even a customer) can start the persistent WRONG_DOMAIN window with one request carrying a forged `Host`. The owner gets no warning, because `getLicenseView` ignores `hostProblemSince`. Once `warnDays` have passed, staff using a non-licensed alias (for example the LAN IP) are locked out with no notice. | `lib/handlers/host-binding.ts:39-47`, `lib/license/install.ts:143-145` | Record only for firm roles. Show `hostProblemSince` in the license page and banner. Clear it after N days without a mismatch. | backend |
| L2 | Recovery does not check that `newEmail` is unique (a duplicate email makes email login ambiguous) and does not end the owner's existing sessions (24 h JWT). | `lib/license/install.ts:208-211` | Refuse an email that is in use. Store `passwordChangedAt` and reject older tokens in `withAuth`. | backend |
| L3 | The reduction check misses an earlier `updatesUntil`, `whiteLabel` switched off, a removed domain, `revocationCheck` switched on and a lower `warnDays`. | `lib/license/issuer.ts:188-196` | Report these as reductions too. | backend |
| L4 | The SVG logo filter can be bypassed: `<svg/onload=...>` (`\son\w+` needs whitespace) and entity-encoded `javascript&#58;`. The file is served from storage, possibly on the firm's own origin. Upload is owner-only. | `lib/services/ownerSettings.service.ts:329-337` | Refuse SVG, or rasterise it, or serve it with `Content-Disposition: attachment` + CSP sandbox. | backend |
| L5 | The export includes live closure OTP codes (`onSiteRequests.pendingOtp.code`) that the API deliberately hides; secret filtering covers only `users` and `firms`. One malformed `%` in any stored string makes `decodeURIComponent` throw, so any employee can make every export fail. | `dataExport.service.ts:78-82,253-257,297-305` | Strip `pendingOtp*` and other secret fields in all collections. Wrap the decode in try/catch. | backend |
| L6 | `/api/health` and `/api/instance` are public with no rate limit, although P2.15-9 says they have one. Each health call pings the DB and MinIO (new public surface on smarttcare.com). | `app/api/health/route.ts:5-7`, `lib/services/instance.service.ts:92-98` | Add the existing `rateLimits` per IP, or cache the health result for 5-10 s. | backend |
| L7 | P2.9.3 says there is a partial unique index on the owner, but none is created. `redeemRecovery` picks `findOne({role:"owner"})`. | `setup.service.ts`, `install.ts:206` | `createIndex({role:1},{unique:true, partialFilterExpression:{role:"owner"}})` at boot. Recover `setup.ownerId`. | backend |
| L8 | SMTP "Test connection" works as a port-scan oracle (ECONNREFUSED vs other errors). This matters for Founder-hosted copies, which share the Founder's VPS network and Mongo/MinIO processes. | `lib/integrations/email.ts:82-104` | On Founder-hosted copies, allow only ports 25/465/587/2525 and refuse private or loopback addresses. | backend |
| L9 | Stale security docs. The test-key README still says `SMARTCARE_TRUST_TEST_KEY=1` trusts the key, which contradicts the code and DECISIONS 2026-12-11. The CI comment says the marker check "passes trivially" until T-186. | `tests/lic/fixtures/test-keys/README.md:3-4`, `.github/workflows/ci.yml:100-104` | Update both texts. | devops / backend |
| L10 | Legacy SaaS objects (`slips/<rma>.pdf` and the other B2 paths) do not match `<folder>/<firmId>/` and are left out of the zip. The P2.14 SaaS→lifetime migration would silently miss them; they are only listed in `files.csv`. | `dataExport.service.ts:265-268` | For the Founder's migration only, accept an object when the exporting firm's own record references it. | backend |
| L11 | The setup and license gates live only in `withAuth`. Before setup completes, after step 4 with M2, public customer sign-up and inquiries already work, and both keep working on a license-locked install. | `app/api/auth/register/route.ts`, `app/api/public/**` | Apply `singleFirmGateRefusal` in `guardPublic`. | backend |
| L12 | Deploy check for SaaS: upload links now follow `STORAGE_PUBLIC_URL` / `MINIO_PUBLIC_URL`, where before they were hard-coded. Separately, `npm audit` reports a moderate issue via `archiver` → `readdir-glob`. The export uses only `append` (no glob or directory walk), so it is not reachable; `nodemailer` 10.x is current. | `lib/storage/config.ts:85-87`, `package.json` | Before the deploy, confirm that production's `MINIO_PUBLIC_URL` is unset or equals `https://storage.smarttcare.com`. Track `archiver` updates. | devops |

Also noted (not counted):
- `listInquiries` has no limit or pagination (`lib/services/inquiry.service.ts:11-14`).
- `exportsCollection()` calls `createIndex` on every request.
- The firm WhatsApp inbox and service-center-account APIs have no web UI yet.

---

## Findings by owner

- **backend-engineer:** C1, C2, H1 (after the Founder's decision), H2, M1, M2, M3, M4, M5 (private bucket), M6, M7 (unit test), L1-L8, L10, L11.
- **frontend-engineer:** H2 (`download` on the "Open" link), M1 (reduction dialog warning).
- **devops-engineer:** C1 (env template), M5 (bucket policy and ILM), M7 (CI greps), L9, L12.
- **Founder:** H1 question above. M1 wording in P2.13.3 (contract covers reductions).

## Top 3 must-fix

1. **C1:** force module and limit enforcement `on` in a single-firm build, whatever the runtime env says.
2. **C2:** single-firm entitlement errors must fail closed, and the resolver must not throw on firm-owned DB data.
3. **H1:** bind recovery-token redemption to a server-side code and notify the owner (Founder decision), then add step-up and a rate limit on SaaS issuance. H2 (media XSS) is the next must-fix, because it is the cheapest route to the master-admin session that H1 relies on.

## Could not assess

- Whether Next 16 / Turbopack really inlines `SMARTCARE_EDITION` into every server chunk, including `instrumentation.ts` and `proxy.ts`. I did not run a build, and the local `.next` predates R2. M7 adds the check.
- Whether anonymous `ListBucket` is off on the production bucket (M5).
- Production values of `MINIO_PUBLIC_URL` and `CLIENT_IP_HEADER` (L12; the setup-code and recovery limits depend on the IP header).
- Whether Meta delivers `text/html` as the `mime_type` of an incoming document (H2). The fix is right either way.
- `npm audit` (no registry access from this sandbox), the Dockerfile and compose packaging (not in the repo yet), and the Flutter side.

---

## Re-review (fix round)

- **Scope:** `git diff 946198a..6018ddf`, which covers `612b8c5` (fixes), `8f27374` (web follow-ups), `2a0ac4a` (docs) and `6018ddf` (env). Also `bbacb51` (M7, L9, L12). I read every changed file in `lib/**` and `app/api/**`, plus the changed components that touch security: the recovery form, the WhatsApp inbox and the license notices.
- **Runs:**
  - `npx vitest run --no-file-parallelism tests/lic` on 127.0.0.1:27019, database `licr2fix_test`. 60 files and 1173 tests. All 1173 pass, including QA's `paid-features-env.e2e.test.ts`, which reproduced C1 in the first round.
    - One file "failed" only because `tests/lic/e2e/single-firm/known-bugs.e2e.test.ts` was deleted from QA's untracked folder while the run was going ("Cannot find module"). That is not a code failure.
  - `npx tsc --noEmit`: 13 errors, all in the same 5 files outside R2 as in the first round. The 2 errors in QA's `tamper.e2e.test.ts` are gone. No error is in R2 code.
  - No build and no server were run.
- **Date:** 2026-12-11

### Status per finding

| ID | Status | Evidence / remaining gap |
|---|---|---|
| C1 | **Fixed** | `lib/entitlements/config.ts:15-24,27,38,45`: in single-firm both modes are forced to `on`, the env value is ignored with one `tamper.detected (env)` line, and `checksDisabled()` is never true. Every caller (`modeFor`, `applyEnforcement`, `limitFor`, client view) goes through these functions. The SaaS behaviour is unchanged. |
| C2 | **Fixed** | `resolver.ts:184-209`: `databaseDifferences` no longer throws and reports a malformed field as tamper. `getSingleFirmEntitlements` (`resolver.ts:297-305`) catches everything and returns `closedEntitlements`. `withAuth` (`api-handler.ts:166,173,194`) answers 503 LICENSE_INVALID in single-firm for a missing firmId, a missing firm and any error. The gate itself fails closed (`single-firm-gate.ts:83-87`). Every new fail-closed branch is guarded by `edition() === "single-firm"`, so SaaS is still fail-open (checked: `api-handler.ts`, `guard-public.ts`, `config.ts`, the resolver and `single-firm-gate.ts:65,71`). |
| H1 | **Partially** (the Founder's design is kept) | Detail below. Password re-entry, the rate limits, the banner and session revocation are sound. The notification has a real gap (new finding N2). |
| H2 | **Fixed** | `lib/whatsapp-media.ts`: an allowlist of passive types; anything else becomes `application/octet-stream` + `attachment`; always `nosniff` and `CSP: sandbox; default-src 'none'`. No SVG or HTML is ever shown inline. Both proxy routes use it (`app/api/master-admin/whatsapp/media/[mediaId]/route.ts:19`, `firmWhatsApp.service.ts:95`). The inbox renders `<img>/<audio>/<video>` or a `download` link, and has no `target=_blank` "Open". |
| M1 | **Fixed** (code) | `state.ts:242` raises `highestSeq` with `$max` from a verified active license, so file mode now has a floor. The status endpoint answers `superseded` for `seq < currentSeq` (`licenseIssuer.service.ts:356`). The token's `seq` must match the installed one (`tokens.ts:77`), and the stored answer must match `lid` + `seq` (`state.ts:119`). Remaining: a DB edit of `highestSeq` is still possible without `revocationCheck`. That is inherent and documented. See N5 for a side effect. |
| M2 | **Fixed** | `resolver.ts:256-290`: only `installState.setup.firmId` (falling back to the oldest firm) gets the license. Any other firm gets `closedEntitlements` plus a `tamper firm` audit entry. |
| M3 | **Fixed** | `passwordReset.service.ts:19,228,303`: owner and firm admin in single-firm need the 12+ character policy on OTP reset and on admin reset. |
| M4 | **Fixed** | `storage/config.ts:48-50`: the live environment goes through the inlined `edition()`. |
| M5 | **Fixed** | Zips go to `exportBucket()` (`<bucket>-private` or `STORAGE_PRIVATE_BUCKET`), which is created without a policy (`dataExport.service.ts:41-50,383-388`). There is an hourly sweep (`:124-143`, started in `instrumentation.ts` and lazily), and a new zip replaces older ones (`:406-412`). Downloads stream through the app. Old documents with no `bucket` still resolve to the public bucket and get swept. Deploy note: N7. |
| M6 | **Fixed** | 3 exports per firm per day (`:219-222`), one active export per firm (unique partial index), one retained zip per firm, and a 3 GB cap on the zip. Note: the cap is checked after the zip is written to the temp disk (`:386`), so it bounds storage, not the peak temp disk. That peak is now bounded by one export per firm at a time, which is acceptable. |
| M7 | **Fixed** (not run) | `scripts/check-edition-build.mjs` fails on any compiled `process.env.SMARTCARE_EDITION`, requires the instrumentation and proxy entries, and fails on the test public-key body, kid or marker. The CI self-test plants each needle. I did not run a build, so I cannot say whether a real Next 16 build passes it. |
| L1 | **Partially** | Only owner and firm-admin requests persist the window (`host-binding.ts:36-38`), and the owner now sees `hostProblemSince` (`install.ts:155`, `license-notices.tsx`). Two gaps remain. (a) The window is never cleared after a period with no mismatch, as suggested in round 1, so one visit from an alias (LAN IP) leaves a permanent banner. (b) API.md says it is set by sessions "at least an hour apart", but the code persists on the first mismatching request (`state.ts:207-223`). Fix one of the two so they agree. |
| L2 | **Fixed** | Email uniqueness is checked before the nonce is spent (`install.ts:210-216`). `passwordChangedAt` ends older sessions (`api-handler.ts:122-125`). |
| L3 | **Fixed** | `issuer.ts:194-212`. |
| L4 | **Fixed** | SVG is refused outright (`ownerSettings.service.ts:325-334`). |
| L5 | **Fixed** | The secret filter now runs recursively on every collection and on `firm.json` (`dataExport.service.ts:103-112,358,362`). The decode is wrapped in try/catch (`:313-319`). |
| L6 | **Fixed** | 60 requests per minute per address, plus a 5-second ping cache (`instance.service.ts:94-131`). See N4 for how the limit is keyed. |
| L7 | **Fixed** | The `single_owner` partial unique index is created at boot and at owner creation (`setup.service.ts:131-139,316,320-325`). A duplicate-key race maps to 409. |
| L8 | **Fixed** | One generic failure text (`email.ts:82-103`). The residual timing difference (refused vs filtered port) is acceptable for an owner-only action. |
| L9 | **Fixed** | README and CI comment (bbacb51). |
| L10 | **Fixed**, with a new issue | Legacy objects are included in SaaS (`dataExport.service.ts:441-446,462-475`). See N3. |
| L11 | **Fixed**, with a regression | Every public route is now gated (setup-only for sign-in, reset and recovery; full gate for sign-up, inquiries and public pages). The only routes with neither `withAuth` nor `guardPublic` are setup, instance, health, licenses/status, logout, the cron route (now 404 in single-firm) and the WhatsApp webhook (signature-checked; ingest only). See N1. |
| L12 | **Fixed** (doc); Founder action open | The runbook stub records the `MINIO_PUBLIC_URL` check and the archiver advisory. The production value still needs the Founder's confirmation before deploy. |

### H1 hardening (assessed as built; the decision itself is not re-argued)

- **Password re-entry: sound.**
  - `licenseIssuer.service.ts:303-316` checks the actor's own bcrypt hash, re-read from the DB with `role: "masterAdmin"`. It is limited to 5 attempts per hour per admin; the limiter is hit before bcrypt and cleared on success.
  - The password is not logged or audited, and the form clears it.
  - A stolen session alone, for example through H2-style XSS, can no longer mint a token.
- **Rate limits: no race.**
  - `enforceRateLimits` is a single atomic `findOneAndUpdate` per counter (`rate-limit.ts:44-72`), and the count is compared after the increment. Parallel requests cannot exceed 3 per license or 10 per admin.
  - If the limiter's DB call fails, the request errors out, so issuing fails closed. That is the right direction.
  - Minor: the counters are spent before the domain is validated (`:330-339`), so a 400 on a bad `domain` still uses up one of the 3. Move the limit to just before `signRecoveryToken`.
- **Session revocation: complete for this codebase.**
  - `withAuth` is the only place a session JWT is accepted (cookie and Bearer, web and mobile). `getMasterAdminId` (`lib/security/caller.ts`) serves only masterAdmin, which does not exist in single-firm.
  - No page or server component reads the cookie, and `proxy.ts` does not authenticate.
  - All tokens carry `iat` (`login.service.ts:172`).
  - Caveat, low: `passwordChangedAt` is set only by recovery. A normal password change (profile, OTP reset, admin reset) still leaves other sessions alive. This is pre-existing and out of the H1 scope, but cheap to add the same way.
- **Banner: present.** `recoveryNotice` is shown on the owner dashboard and in the license view, which firm admins can also open. This matters, because after a hostile recovery the "owner" is the attacker.
- **Notification: not sound.** See N2.

### New findings

| ID | Severity | Finding | Where | Fix | Owner |
|---|---|---|---|---|---|
| N1 | **Medium** | Regression from the L11 fix: the second `guardPublic` call in single-firm customer sign-up and in public inquiries (and the only call in `public/firms`) passes no `headers`, but the default `gate` is `"full"`. The host check then sees `host = null`, which is never allowed. It starts an in-memory window under key `""` at the first call, and once `warnDays` (default 7) of process uptime have passed, every customer sign-up and public inquiry answers **503 LICENSE_INVALID** on a perfectly licensed install. If an owner or firm-admin wrong-host event was ever persisted (`hostProblemSince`), the lockout is immediate. A restart hides it, so QA will not see it. | `app/api/auth/register/route.ts:59`, `app/api/public/inquiries/route.ts:29`, `app/api/public/firms/route.ts:6`, `lib/entitlements/guard-public.ts:53-54`, `lib/handlers/host-binding.ts:45-56` | Run the host check only when `headers` are given (or make `headers` required when `gate` is `"full"`). Give the firm-level module calls `gate: "none"`, since the route already ran the gate at the top. Add a test that passes `now + warnDays + 1` through a public route without headers. | backend |
| N2 | **Medium** | The H1 owner notification by WhatsApp is effectively never delivered, and it is recorded as sent. It is a free-form `type: "text"` message (`recovery-notice.ts:27-33`). The Cloud API accepts these only inside a 24-hour customer-service window, as the code itself notes at `whatsapp-utils.ts:141-145`, and an owner's phone is almost never in one. Meta accepts the send (200 + wamid) and reports error 131047 later by webhook (`whatsappInbox.service.ts:542`), so `ok` is true and `channels` says `whatsapp`. Email is then the only real channel, and only if SMTP is set up. The outcome is also missing from the audit: the entry says `ownerNotified: "attempted-after-commit"` and the real channels go only to `installState.recoveryNotice` (overwritten next time) and the console. | `lib/license/recovery-notice.ts:23-44`, `lib/license/install.ts:235,242-245` | Send an approved utility/security template (`kind: "template"`) to the old phone. Record the result as "accepted", not "delivered". Write the channels outcome as a separate `recovery.notify` audit entry. Optionally show on the issuer page which installs have neither WhatsApp templates nor SMTP set up, so the Founder knows a recovery there is silent. | backend |
| N3 | Low | The L10 legacy-object rule lets a SaaS firm pull another firm's legacy file into its own export. It only has to save a storage URL such as `.../slips/<other-rma>.pdf` in any string field of its own records: every string in every exported document is scanned (`collectObjectNames`), and legacy names carry no firm id. Impact is limited, because legacy objects already sit in the public bucket and the name must be known. Still, it breaks the module's stated guarantee ("nothing of another firm can reach the archive"). | `lib/services/dataExport.service.ts:441-446,462-475` | Attribute a legacy object only from known link fields of known collections (for example `serviceRequests.slipUrl`), or check the RMA in the object name against the firm's own `serviceRequests`. Or keep legacy inclusion behind a Founder-only migration flag. | backend |
| N4 | Low | The `/api/health` and `/api/instance` limit is keyed by `getClientIp`. With no `CLIENT_IP_HEADER`, `x-real-ip` or `x-forwarded-for` (container healthchecks, a proxy that sets none), every caller is `"unknown"`, so the healthcheck and all users share 60 requests per minute. A 429 on `/api/health` fails the probe and can restart the container or pull the node from the load balancer. `/api/instance` is read on every page load in single-firm. | `lib/services/instance.service.ts:124-131` | Do not count loopback or `"unknown"` callers on `/api/health` (the 5-second cache already protects the backends), or raise its limit. Document `CLIENT_IP_HEADER` as required in the single-firm compose and runbook. | backend / devops |
| N5 | Low | A `superseded` answer becomes problem code `REVOKED`. Any re-issue, including an upgrade or a renewal, therefore puts a firm still on the older key into "revoked" at its next monthly check and locks it after `warnDays` if the new file was never delivered or installed. The owner sees "revoked", which is wrong and alarming. | `lib/license/state.ts:117-120` | Use a separate problem code `SUPERSEDED` with the text "a newer key was issued for this server; install it", keep the same window, and have the issuer UI remind the Founder to deliver every new version. | backend / frontend |
| N6 | Low | The private export bucket is created on first use with `makeBucket`. If the SaaS storage credentials cannot create buckets, every SaaS export fails until someone creates it. The runbook does not mention `STORAGE_PRIVATE_BUCKET`, or that the bucket must have no anonymous policy. | `lib/services/dataExport.service.ts:41-50`, `docs/runbooks/LIC-R2.md` | Add to the runbook: create `<bucket>-private` (or set `STORAGE_PRIVATE_BUCKET`) before deploy, and confirm it has no anonymous policy with `mc anonymous get`. | devops |

(N1 to N6 are new. I chose not to label any of them N7 so they cannot be mixed up with M7.)

### Updated verdict

**APPROVE WITH FIXES.**
- Both Critical findings, H2 and every Medium are fixed. The fixes are correct and are covered by new unit and e2e tests (1173 pass).
- Fail-closed applies only in single-firm, and SaaS behaviour is unchanged apart from the intended tightening.
- No new Critical or High finding.
- Before release:
  - **N1** must be fixed: in production it breaks single-firm customer sign-up and inquiries after a week of uptime.
  - **N2** should be fixed: without it, the owner notification that the H1 decision relies on is silent on WhatsApp.
  - **L1** needs its doc/code mismatch resolved.
- N3 to N6 can follow.

| Severity (new) | Count |
|---|---|
| Critical | 0 |
| High | 0 |
| Medium | 2 (N1, N2) |
| Low | 4 (N3-N6) |

**Top 3 now:** N1 (backend), N2 (backend), L1 remainder (backend).

**Could not assess this round:**
- A real `next build` against the new `check-edition-build.mjs` (M7).
- Meta's exact behaviour for a free-form message outside the window on this account (N2 follows the code's own comments and the 131047 handling).
- Production storage permissions and policy (N6).
