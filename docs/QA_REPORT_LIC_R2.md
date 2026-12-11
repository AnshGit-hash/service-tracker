# QA report: LIC Release 2, single-firm edition (T-205)

Branch `feature/lic-r2` (fixes 612b8c5, 8f27374, 2a0ac4a, 6018ddf). QA run: 2026-12-11. Owner of this file: QA.

## Verdict: PASS WITH ISSUES (GO for the R2 scope as tested, on one condition)

GO, provided the two red unit tests below are green on the final tree.

- Everything in the T-205 brief is covered and green: 218 single-firm e2e tests, 14 new SaaS-parity tests, and the R1 parity suites (7). The three bugs QA found (BUG-001 enforcement from the firm's env, BUG-002 owner locked out, BUG-003 public routes ungated) and review items C1, C2, H1 hardening, H2, M1, M2, L1, L7, L11 are verified fixed through the HTTP routes. Paid features stay paid: no DB edit, env value or file swap unlocked a module or lifted a limit in any test.
- The product tree was still being edited by other agents while I ran the full suite (uncommitted changes in lib/license/*, lib/handlers/*, lib/services/dataExport.service.ts, health, instance and public routes, plus the unit tests next to them). My suites were green on that tree too.
- Two unit tests that are not mine are red on the tree as of the last run: `tests/lic/unit/integrations.test.ts` ("every template name written in the code is a default", the new `recovery_notice` template is in code but not in the pinned list) and `tests/lic/unit/master-admin-contract.test.ts` ("every backend AuditAction has a label", `recovery.notify` has no label in the master-admin UI logic). Both are the in-flight N2 recovery-notice work (backend-engineer and frontend-engineer). They are test/label mismatches, not security holes.

## Test counts

All single-firm suites run against the local replica set (`mongodb://127.0.0.1:27019/?replicaSet=rs0`, fresh short `*_test` DB per run, `--no-file-parallelism`). Test keys are trusted only under NODE_ENV=test. Every outbound send (Meta, SMTP, MinIO) is mocked.

| Suite (tests/lic/e2e/single-firm/) | Tests | Result |
|---|---|---|
| tamper.e2e.test.ts (DB flips, env tricks) | 11 | pass |
| paid-features-env.e2e.test.ts (C1: default, shadow, off, limits off) | 5 | pass |
| license-cases.e2e.test.ts (US-015 every reason, boot, file mode, wrong domain, revoked, clock) | 34 | pass |
| routes-matrix.e2e.test.ts (404 by edition, pre-setup sweep, fail closed, proxy) | 13 | pass |
| setup-wizard.e2e.test.ts (journey, takeover, rate limit, expiry, re-run) | 13 | pass |
| owner.e2e.test.ts (US-014 can/cannot, master password, forced password change) | 21 | pass |
| recovery.e2e.test.ts (valid, expired, used twice, concurrent, wrong license/domain, signatures) | 18 | pass |
| recovery-hardening.e2e.test.ts (owner notified, old sessions dead, EMAIL_IN_USE) | 7 | pass |
| regression-qa.e2e.test.ts (BUG-002, BUG-003) | 17 | pass |
| review-fixes.e2e.test.ts (C2 malformed DB, H2 media headers) | 24 | pass |
| review-fixes-2.e2e.test.ts (C1 client view, M1, M2, L1, L7, L11) | 12 | pass |
| export.e2e.test.ts (tenancy, one at a time, 3 a day, private bucket, expiry, read-only SaaS) | 7 | pass |
| integrations.e2e.test.ts (secrets, channel order, phone change) | 11 | pass |
| issuer.e2e.test.ts (SaaS master admin, test key, recovery hardening, M1 status) | 13 | pass |
| storage-ssl.e2e.test.ts (STORAGE_USE_SSL, MINIO_USE_SSL, pinned URLs) | 12 | pass |
| **single-firm total** (see addendum: issuer 19, lockout-extras 6) | **230** | |
| tests/lic/parity/edition-saas-unchanged.test.ts (new) | 14 | pass |
| tests/lic/parity/guard-parity.test.ts (R1, re-run) | 4 | pass |
| tests/lic/parity/pre-r1-routes.test.ts (R1, re-run) | 3 | pass |

Full suite (`npx vitest run --no-file-parallelism`, DB `qr3z_test`, tree with uncommitted edits by other agents): 81 files, 1541 tests: 1504 passed, 37 failed.
- 2 known canvas tests (`tests/ws/challan-receive-customer-update.test.ts`), same as feature/lic-r1. Expected.
- 35 in other agents' unit files that were being edited during the run. Re-run file by file a few minutes later: `data-export` 26/26, `r2-review-fixes` 10/10 and `single-firm-entitlements` 56/56 now pass (they failed only mid-edit: `resetExportBucketChecks is not a function`, `recovery_notice` template missing, L1 clear and N5 superseded not yet in the code). Still red: `integrations` 1 (template list) and `master-admin-contract` 1 (`recovery.notify` label), described under the verdict.
- 0 failures in any file QA owns (tests/lic/e2e/single-firm, tests/lic/parity).
- A combined run of many files stalls the local replica set at times (Mongo reports server monitor timeouts); run files one at a time on a fresh short DB if that happens.

`tsc --noEmit`: no errors in tests/lic/e2e/single-firm or tests/lic/parity (the 2 earlier errors in tamper.e2e.test.ts are fixed).

## Acceptance criteria

| Criterion | Status | Evidence |
|---|---|---|
| US-015: missing, malformed, bad signature, unknown key, wrong edition, wrong firm, older seq, revoked | Pass | license-cases (every reason over POST /api/license, POST /api/setup/license and at boot; a sweep that changes every character of a key) |
| US-015: wrong domain = warning, then lockout, survives restart | Pass | license-cases "wrong domain" |
| Tamper: DB flip of modules, limits, expiry, tier, plan, highestSeq, licenseJws, planted masterAdmin | Pass, nothing unlocks, `tamper.detected` logged | tamper.e2e |
| Tamper: malformed `firms.entitlements` fails closed (C2) | Pass | review-fixes C2 (6 shapes + deleted firm) |
| Tamper: second firm document gets nothing (M2) | Pass | review-fixes-2 M2 |
| Env tricks: ENTITLEMENTS_ENFORCEMENT / LIMITS_ENFORCEMENT unset, shadow, off, bogus (C1) | Pass; clients are told on/on | paid-features-env, review-fixes-2 C1 |
| Env tricks: SMARTCARE_TRUST_TEST_KEY, runtime SMARTCARE_EDITION | Test key trusted nowhere outside NODE_ENV=test. Edition inlining: see "Not covered" | tamper.e2e |
| Route matrix by edition + pre-R1 reachability, R1 parity green | Pass | routes-matrix, guard-parity 4/4, pre-r1-routes 3/3 |
| Setup-code takeover: wrong, brute force, expired, after completion; wizard cannot re-run; second owner impossible | Pass | setup-wizard |
| SETUP_REQUIRED gate on all APIs (public ones too), no registration hook, fails closed on DB error | Pass (BUG-003 fixed) | routes-matrix, regression-qa |
| Recovery token: valid, expired, used twice, concurrent, wrong license, wrong domain, bad signature | Pass | recovery |
| Recovery hardening: password re-entry, 3 per license, 10 per admin, owner notified, old sessions, EMAIL_IN_USE keeps token | Pass | issuer, recovery-hardening |
| Owner can / cannot (US-014); no module or limit control; no masterAdmin access | Pass | owner.e2e |
| Master password opens any user except the owner, audited, limited | Pass | owner.e2e |
| Owner can sign in while the license has a problem (BUG-002) | Pass | regression-qa |
| PASSWORD_CHANGE_REQUIRED over HTTP | Pass | owner.e2e |
| Data export: tenancy, read-only allowed, one at a time, 3 a day, 7 days, private bucket, app-route download only, secrets stripped | Pass | export.e2e |
| Integrations: secrets never returned or stored in clear; channel order; phone change WhatsApp-only | Pass | integrations.e2e |
| License issuer: issue, preview, reissue + REDUCTION_NOT_CONFIRMED, revoke, status, recovery token, 503 SIGNING_KEY_MISSING; the issued license installs on single-firm | Pass | issuer.e2e |
| WhatsApp media never served as an active type (H2) | Pass | review-fixes H2 (single-firm and SaaS routes) |
| Storage SSL and pinned production URLs | Pass | storage-ssl.e2e |
| SaaS unchanged | Pass | edition-saas-unchanged (14) + R1 parity |
| Full suite vs baseline | Pass for QA-owned and R2 scope; 2 unit tests (not QA-owned) red, see verdict | see above |

## Bugs

All bugs found by QA in this task are fixed and re-tested. None open.

| ID | Severity | Owner | Summary | Status |
|---|---|---|---|---|
| BUG-001 | Blocker | backend-engineer | `ENTITLEMENTS_ENFORCEMENT` / `LIMITS_ENFORCEMENT` read from the firm's own `.env`; default `shadow` meant a single-firm install enforced nothing (same as review C1). Steps: install a license without `stock`, leave the env unset, `GET /api/stock` as firm admin. Expected 403 FEATURE_DISABLED. Actual 200. Also employee limit not enforced. | Fixed (612b8c5). paid-features-env 5/5 pass |
| BUG-002 | Major | backend-engineer | Owner could not sign in while the license was MISSING, BAD_SIGNATURE at boot or locked out by WRONG_DOMAIN, so a corrected key could not be pasted. Expected 200 from `POST /api/auth/login` (API.md L4). | Fixed. regression-qa 3 tests pass |
| BUG-003 | Major | backend-engineer | Before setup finished, public routes (auth/*, public/*, license/recover) were not gated. Expected 503 SETUP_REQUIRED. | Fixed. regression-qa 12 tests pass |

## Observations (no action required, pinned or noted)

1. A JWT that carries no `iat` is not ended by `passwordChangedAt` (`api-handler.ts` compares `decodedToken.iat < ...`; `undefined < n` is false). Every login token carries `iat`, so this is not reachable through the product, only by a token signed without one. Defence in depth: treat a missing `iat` as older. Owner: backend-engineer. Minor, optional.
2. A signed-in single-firm user from another firm gets 403 on the export routes, not 404 (the single-firm gate refuses first). Safe; the tests accept 403 or 404.
3. Unauthenticated calls to `withAuth` routes that are single-firm only (for example `/api/license` on SaaS) answer 401, not 404, because the token check comes first. Signed-in calls answer 404 EDITION_NOT_AVAILABLE. Same as every other route.
4. A SaaS firm that is past the read-only window (blocked) and starts an export: the result is not asserted (the test pins that it does not crash). Decide the intended behaviour and add a test.
5. L1: the persistent WRONG_DOMAIN window is not cleared after a period without a mismatch (review round 2 says "partially fixed"). Not asserted here.
6. Export of a firm admin from another firm in single-firm is covered only as "refused". SaaS tenancy is covered by tests/lic/unit/data-export.test.ts.

## Not covered, and why

- Real build: `SMARTCARE_EDITION` and `NODE_ENV` inlining into every server chunk (including `instrumentation.ts` and `proxy.ts`), and a single-firm build refusing to trust the test key. `next build` fails in this sandbox (native canvas missing), so only the CI script `scripts/check-edition-build.mjs` can prove it. Vitest reads `process.env` at run time and cannot prove inlining.
- PDF and canvas routes: 500 in this sandbox (the 2 known canvas tests fail in the full suite, same as feature/lic-r1).
- Real Meta, SMTP and MinIO: all mocked. SSL behaviour is tested as configuration only.
- `next dev` click-through: not run. The environment has no free dummy Meta/SMTP/MinIO and the app needs a full `.env`; the HTTP-level suites call the route handlers with real NextRequest objects and real JWTs, which covers the same logic but not page rendering, cookies set by the browser or the real proxy chain.
- Mobile apps and web UI components: out of scope for T-205 (QA_REPORT_MOBILE.md and the web unit tests cover them).
- 7-day export expiry uses a stored `expiresAt` that the test moves into the past, not a real wait.
- Setup-code brute force is tested with the in-DB rate limiter; the real client IP depends on `CLIENT_IP_HEADER` / `TRUSTED_HOST_HEADER` behind the firm's proxy (review L12).

## Assumptions

- `ENTITLEMENTS_ENFORCEMENT` and `LIMITS_ENFORCEMENT` have no effect on a single-firm install after 612b8c5 (tests set, unset and corrupt them and expect the same outcome).
- Passwords in tests are fixtures (`Owner-pass-12345` and so on), never real ones.
- The global `tests/ws/setup.ts` mock of `whatsapp-utils` is overridden per file where the send is observed.

## Re-run

```
cd /Users/anshpratapsingh/Desktop/service-tracker
export WS_TEST_MONGODB_URI="mongodb://127.0.0.1:27019/?replicaSet=rs0"
# one file at a time on a fresh short DB name (a combined run can stall on the local replica set)
WS_TEST_MONGODB_DB=qr4a_test npx vitest run --no-file-parallelism tests/lic/e2e/single-firm/<file>.e2e.test.ts
WS_TEST_MONGODB_DB=qr4b_test npx vitest run --no-file-parallelism tests/lic/parity/edition-saas-unchanged.test.ts
WS_TEST_MONGODB_DB=qr4c_test npx vitest run --no-file-parallelism tests/lic/parity/guard-parity.test.ts tests/lic/parity/pre-r1-routes.test.ts
# everything
WS_TEST_MONGODB_DB=qr4z_test npx vitest run --no-file-parallelism
npx tsc --noEmit -p .
```

## Addendum (issuer password re-entry, lockout extras)

Run: 2026-12-11, every file on its own fresh `qr6*_test` DB, `--no-file-parallelism`. All green.

- **issuer.e2e.test.ts is now 19 tests** (was 13). License issue and reissue need the master admin's `password`: missing, wrong, empty, non-string and `{ $ne }` bodies are 403 PASSWORD_INCORRECT and nothing is stored; `?preview=true` needs no password (200); the 6th wrong password in an hour is 429; the 21st issue per admin per day is 429 (another admin is unaffected); `license.issue` and `license.reissue` audit rows have `passwordConfirmed: true` and neither they nor the register contain the password. Existing issue and reissue calls send the password.
- **lockout-extras.e2e.test.ts (new, 6 tests)**:
  - With the license MISSING or BAD_SIGNATURE, the owner can still list exports (200) and a firm admin gets 503 (an employee is refused).
  - `/api/instance` with a damaged stored key (signature damaged, text still readable) returns `providerVerified: false` and a `licenseProblem`, and never the key itself. A healthy license adds no provider fields.
  - The single-firm WhatsApp webhook with a valid signature: without M18 (`whatsapp-notifications`) it answers 200 `{status:"ignored"}` and stores nothing; with M18 it stores the message once (a repeat is not duplicated); with setup unfinished it is dropped too. A bad signature is still 401.
- **Totals now:** single-firm e2e **230** tests (16 files), SaaS parity 14, R1 parity 7. No failures in QA-owned files.
- Still open from the verdict: the two non-QA unit tests named above (re-run the whole suite on the final tree).
