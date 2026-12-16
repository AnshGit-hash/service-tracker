# QA report: LIC Release 1 (T-150), server and web

Status: FINAL, 2026-12-11. Tree under test: `feature/lic-r1` at 9b1da03 plus the uncommitted review and QA fixes (all landed).

## Verdict
**GO, with one Major to fix first (BUG-008).** No Blocker is open. BUG-001..007 are fixed and re-verified. BUG-008 (create routes answer 500 instead of 503 when the limit lock times out under `LIMITS_ENFORCEMENT=on`) is rare (a 2 s lock wait) and fails safe (nothing is created), so it need not hold a shadow rollout; fix it before relying on limits in production under load. Its four tests are recorded as expected failures (`it.fails`) and will flip red when fixed (remove `.fails` then).

## Environment
- MongoDB: this session's replica set only, `mongodb://127.0.0.1:27019/?replicaSet=rs0`, own databases `smartcare_qa_*_test` (dropped afterwards). Port 27018 was never touched. `vitest.config.mts` default changed from 27018 to 27019.
- Baseline: worktree of 11ac843 (removed afterwards).
- Not available here: native `canvas` (PDF routes return 500, `next build` fails after "Compiled successfully"). Nothing was installed.

## Results
| Suite | Command | Result |
|---|---|---|
| Whole vitest (serial) | `npx vitest run --no-file-parallelism` | 882 pass, 4 expected-fail (BUG-008), 2 fail (the same 2 canvas tests that fail on 11ac843) |
| tests/ws on baseline 11ac843 | `npx vitest run` in the worktree | 263 pass, 2 fail (canvas) |
| tests/ws on the branch | same | 263 pass, 2 fail: identical, no new failure |
| My guard parity | `npx vitest run tests/lic/parity` | 4 pass |
| My contract | `npx vitest run tests/lic/contract` | 7 pass |
| My e2e | `npx vitest run --no-file-parallelism tests/lic/e2e` | 149 pass + 4 expected-fail (modules-switch 25, dependencies 43, lifecycle 17, permissions 14, limits 14, audit 14, migration-cli 6, final-behaviour 16 + 4 BUG-008) |
| Flutter | `cd smart_care_flutter && flutter test` | 717 pass |
| tests/security, tests/ws-e2e | not run | They hard-code a second mongod on 27099 and a mock server fleet; running them would break the "27019 only" rule. Covered instead by the HTTP suites above. |
| `next build` | not run | canvas, as above |

`npx tsc --noEmit`: 0 errors in tests/lic (my 45 top-level-await/type errors fixed; the remaining errors are in components/ui and product-form, not mine). Parallel files share one DB, so always use `--no-file-parallelism`.

Re-run everything: `WS_TEST_MONGODB_URI="mongodb://127.0.0.1:27019/?replicaSet=rs0" WS_TEST_MONGODB_DB=smartcare_qa_x_test npx vitest run --no-file-parallelism` (use a database name nobody else uses; the reviewer and engineers share this server).

## Acceptance criteria
| Criterion | Status | Evidence |
|---|---|---|
| Guard parity vs 11ac843 (every route x role x legacy-basic/advanced x no/future/grace expiry, lazy and migrated Legacy) | PASS | `tests/lic/parity/guard-parity.test.ts`: 163 route files, 201 handlers, 9 role variants (employee legacy / all keys / none), 12 firm scenarios, 21,708 decisions per mode, 0 mismatches in `on` and `shadow`. The old guard is a verbatim copy of the 11ac843 `withAuth` (`old-with-auth.ts`). Shadow logs no `would-deny` and no `unmapped route` for Legacy firms. A sanity test proves the comparison can fail. |
| Existing suites unchanged | PASS (partial) | ws identical to baseline. security / ws-e2e not runnable (above). |
| Each module off/on via the master-admin API, each firm role, 403 FEATURE_DISABLED, data kept (US-001) | PASS | `modules-switch.test.ts`: for each of the 20 modules, with its dependants, every guarded route of the module refuses every firm role with the stable code/module/text and the version header; every other route stays allowed; switching back restores all. Records and users untouched. Bearer refused when M20 off. Shadow logs would-deny and serves. Firm B unaffected. |
| Dependency rules (US-003) | PASS | `dependencies.test.ts`: all 23 registry rules both directions (422 MODULE_DEPENDENCY with missing/dependants, nothing written), anyOf, plan create/update, apply-template (archived = 422 without code), resolve-time defence. |
| Limits incl. concurrency and 80/100 alerts (US-007) | PASS | `limits.test.ts`: employees 2 (Basic) / unlimited (Advanced), engineers, products, branches, monthly RMAs (3, 20-way race gives 1, delete does not free, IST month roll-over), storage, lowering below usage, 0, alerts once at 80 and 100, Founder list/read-all/notification, `/api/me/usage`, LIMITS_ENFORCEMENT on/shadow/off independent of module gating. |
| Lifecycle table, read-only firm customers still track (US-008) | PASS | `lifecycle.test.ts` in both module-gating modes: login (blocked refused, grace/readOnly flagged with `YYYY-MM-DD`), reads, writes, read-only-safe calls, exports, override, `/api/me` never refused, renewal, day boundaries, public tracking (read-only tracks, blocked answers like an unknown code), no user ever changed. |
| US-010 permission matrix over HTTP | PASS | `permissions.test.ts`: all 9 keys, legacy / with-key / without-key x on/off; off module reports FEATURE_DISABLED, not "no permission"; MODULE_NOT_ENABLED; hidden keys kept on edit; legacy stays legacy; cross-firm edit refused. |
| Audit entries for every change type (US-011) | PASS | `audit.test.ts`: module.set, limit.set, lifecycle.set, template.create/update/propagate/archive/apply, expiry.set, users.reactivate, provider.set; filters, paging, CSV (formula injection neutralised), firm view without internalNote, refused attempts write nothing, no write route, 409 on stale version. migration.legacy in `migration-cli.test.ts`. |
| Dart key list equals registry | PASS | `contract/modules-dart.test.ts` (module keys, limit keys, permission keys and labels, admin-only set, names with 2 known shorter labels). |
| Migration dry-run, execute, second execute, usage compare, users untouched | PASS | `migration-cli.test.ts` runs the real CLIs on a fixture database: dry-run writes nothing, execute migrates 7 firms, custom-entitlements firm and service-center left alone, counter seeded from real RMAs (3, not stale 99), expiry deactivation recorded for the all-inactive expired firm only, users collection hash identical, second execute changes nothing, `--compare` before/after exit 0. |
| Web click-through | DONE, see below | Local `next dev` on a test database, built-in browser. |

## Web click-through (built-in browser, `next dev`, test database, ENTITLEMENTS_ENFORCEMENT=on)
- Master admin dashboard: tabs Plans, Limit alerts (badge 2), Audit log present. Firms list shows plan, "19 of 20 modules on", state badges (Active, Grace period, Read-only, Blocked), "Overridden", "2 limit alerts".
- Plan and access modal (Acme Advanced): access state with Active/Grace/Read-only/Blocked explanation, plan select, grace and read-only days, Reset to template, grouped feature switches with "Needs: ..." and "Differs from plan" marks. Switched Collections and Reports off, Review and save, Confirm: audit row `module.set reports true -> false` by the master admin was written (checked in the database).
- Firm admin of Limited Co (5 modules off, employees 2/2, products 1/1, RMAs 8/10): top banners "Limit reached ... 2 employees", "Nearly full. 8 of 10 ... (80%)", "Limit reached ... 1 products"; tabs Installation, Transport Challans, Collections, Tally, Deletion Log are absent; Add Employee disabled; My plan page lists usage bars, 15 included / 5 "Not included. Contact your provider.", provider contact, plan history ("No changes yet").
- Not-included page (`/not-included?module=tally-billing`): "Tally Billing is not in your plan ... Your records are safe", links to Service Requests and My plan.
- Read-only firm admin: banner "View only. Your plan ended, so you cannot add or change anything."; New Request disabled; all 12 tabs visible (Legacy).
- Employee edit dialog (Limited Co): Module Access shows only the 6 permitted keys, plus the note that Installation, Tally Billing and Transport Challans are not in the plan and earlier choices are kept.
- Could not click: PDF-backed screens (RMA list, on-site, deletion log 500 because of canvas), the employee dashboard as an employee, branch manager and engineer dashboards, license issuer (R2).

## Bugs
### Fixed during the run (verified in the final run)
- **BUG-001 | Blocker | backend** `lib/entitlements/lifecycle.ts businessTimezone()` threw `Cannot read properties of null (reading 'zone')` on the first call when `BUSINESS_TIMEZONE` is unset (the production default). Every `getEntitlements` call failed; the new fail-open turned that into a logged error and no lifecycle at all, and `POST /api/firm-admin/employees` and `PUT /api/master-admin/firms/[id]/entitlements` returned 500. Steps: run any route test without `BUSINESS_TIMEZONE`. Fixed (cache read through a local variable). Lesson kept in tests: no test sets `BUSINESS_TIMEZONE`.
- **BUG-002 | Blocker | backend** In shadow mode read-only and blocked firms were not refused (lifecycle followed ENTITLEMENTS_ENFORCEMENT), so an expired firm kept full access where before R1 its users were locked out after 5 days. Also found by the reviewer. Fixed by LIMITS_ENFORCEMENT; `lifecycle.test.ts` passes in both gating modes.
- **BUG-003 | Major | backend** Before the migration seeds `planTemplates`, `POST /api/master-admin/plans` accepted key `legacy-basic`; a stored template beats the built-in one, so every lazy-Legacy firm would silently change. Fixed; regression test in `audit.test.ts`.

### Fixed and re-verified in the final run
- BUG-004 placeholder support phone (My plan / Not-included page no longer show it), BUG-005 storage label and status wording, BUG-006 the early `/api/installation/requests` 403s, BUG-007 Dart module names (contract test no longer needs the exception).

### Open
- **BUG-008 | Major | backend** `POST /api/firm-admin/employees`, `/api/firm-admin/engineers`, `/api/firm-admin/products` and `/api/on-site/branches` return 500 `An internal server error occurred.` (with `details`) instead of 503 `TEMPORARILY_BUSY` when the per-firm limit lock cannot be had within 2 s and `LIMITS_ENFORCEMENT=on`.
  - Steps: firm with a finite limit for the resource; hold `limitLocks` `{_id: "<firmId>:<resource>", expireAt: +60s}`; POST a valid create.
  - Expected: 503 `{error, code:"TEMPORARILY_BUSY", retryable:true}`, no plan wording (`limits.ts:98` throws exactly that). Actual: the route catch blocks handle only entitlement errors (`employees/route.ts:50`, `engineers/route.ts:116`, `products/route.ts:30`) so the HttpError becomes a 500 (employees, engineers and products confirmed from the log and code; branches via `onSiteFlow` fails the same test, status not read separately). `employee/service-requests` handles HttpError correctly (not exercised under lock).
  - Evidence: `tests/lic/e2e/final-behaviour.test.ts` "BUG-008 <resource>: a lock timeout ..." (4 `it.fails`). Suggested fix: add `if (err instanceof HttpError) return errorResponse(err)` as the RMA route does.
- **NOTE (unverified)** Export for a read-only firm with real data (the empty-list case disables the button; web engineer says Export is never write-gated).

## Intended differences confirmed (P2.8.4)
Read-only window after grace (D3); blocked firms hidden from public tracking; service-center organisations no longer expire; `gracePeriodEndDate` is `YYYY-MM-DD`; `user.isGracePeriod` is true in read-only; the migration also writes an audit entry (and seeds the counter) for a firm that already has its own entitlements.

## Not covered and why
PDF routes and `next build` (no canvas); tests/security and tests/ws-e2e (need a second mongod and mock servers on fixed ports); WhatsApp and storage side effects (mocked globally by `tests/ws/setup.ts`); multi-node cache staleness beyond the 30 s TTL (unit only); single-firm edition and licensing (R2); real-device or simulator runs.

One unreproduced flake: in one serial e2e-only run 1 of 153 e2e tests failed (name not captured); two reruns of the same suite and the full run were green (149 pass + 4 expected-fail). Likely time or DB sharing with another agent's run; use a unique `WS_TEST_MONGODB_DB`.

## New behaviour verified (coordinator round 2)
`tests/lic/e2e/final-behaviour.test.ts`: defaults (modules shadow, limits on) reported in `enforcement`; `masterOverride` true only for an override token; `usage.monthlyServiceRequests {used, limit:100, period YYYY-MM}` for firmAdmin, employee and engineer; lifecycle follows LIMITS_ENFORCEMENT when modules=shadow; module gating follows ENTITLEMENTS_ENFORCEMENT when limits=off; both off serves an expired/blocked firm; limits=shadow serves a read-only firm; delete-account exempt for a blocked firm; an infrastructure failure in the lookup is served and logged `[entitlements] error` (never 500); neutral cross-tenant write refusal (403, body exactly `{error}`, same body for blocked, read-only and customer-portal off, no plan/state words, no "inactive" text that would sign the old app out). Guard parity re-run against the verbatim 11ac843 `withAuth` still shows 0 mismatches. Note: guarded routes are matched by URL, so tests must call real paths (a `/x` URL logs `unmapped route`).

## Conditions before enforcement is switched on in production
1. Fix BUG-008 (or accept 500-on-lock-timeout during a first shadow window).
2. Founder: run the production-copy usage report and `--compare` before and after the migration (needs production data).
3. Save the provider contact setting (the code no longer shows a placeholder, but the page then has no contact).
