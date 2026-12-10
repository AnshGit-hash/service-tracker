# LIC Release 1: code and security review

- **Scope:** `feature/lic-r1` against base `11ac843` (`git diff 11ac843 -- . ':!docs' ':!design'`) plus the untracked R1 files (lib/modules, lib/entitlements, the plan/audit/firmAccess/provider/crossTenant services, the new `me`, `meta`, master-admin and plan-history routes, components/{entitlements,master-admin,my-plan}, app/not-included, scripts/lic, the Flutter entitlements/modules/access_notice files, tests/lic).
- **Method:** I read the code against ARCHITECTURE Part 2, API.md "LIC API changes", DECISIONS 2026-12-10/11 and SECURITY_REVIEW_WEB.md. I ran `npx tsc --noEmit` (0 errors) and `npx vitest run tests/lic` against the local test replica set on 127.0.0.1:27019, database `smartcare_licreview_test` (20 files, 405 tests, all pass). I did not start a server or touch any other database.
- **Date:** 2026-12-11
- **Verdict:** **CHANGES REQUIRED.** There are no Critical findings. Two High findings must be fixed before production, because they break the two promises the rollout depends on: "Legacy firms see zero behaviour change" and "shadow refuses nothing". Both fixes are small and local.

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 2 |
| Medium | 4 |
| Low | 10 |

---

## What holds up (checked, no finding)

- **Tenancy on the new routes.** Every L2 route (`master-admin/plans/**`, `audit`, `limit-alerts/**`, `settings/provider`, `firms/[id]/entitlements/**`, `firms/[id]/access`) is `withAuth([...'masterAdmin'])`. A master-override (impersonation) token carries the impersonated user's role, so it cannot reach them. `firm-admin/plan-history` is firmAdmin-only and filters on `token.firmId`, which `withAuth` step 4b re-reads from the database. It never returns `internalNote`, the actor's identity or template-level entries. `me/usage` uses the caller's own firm.
- **No user-status mutation on expiry or renewal.** `login.service.ts` (old `:56-74` block) and `firm.service.ts updateFirmSubscriptionDetails` no longer write `users`. The only user write is `firmAccess.service.ts:102-105` (`reactivateUserIds`). It is checked as a subset of `legacyExpiryDeactivation.userIds` (`:91-99`), filtered by `firmId` and `status: "inactive"`, and audited. Payments (`master-admin/transactions`) go through the same path.
- **Write paths.** Zod schemas are `.strict()`. Limits are integers ≥ 0 or null, lifecycle days are 0-3650, and template keys must match `^[a-z0-9-]{2,32}$`. The impact endpoint's JSON query is `JSON.parse` + strict zod, so a `__proto__` key is rejected. All ObjectIds are checked with `isValid` before use. Audit filters accept strings only, so there is no operator injection.
- **CSV export.** It has a formula-injection guard (`entitlementAudit.service.ts:250-254`) and caps at 10,000 rows. JSON pages cap at 500.
- **Concurrency.** The monthly counter reserves with one conditional `$inc` + upsert (a duplicate key means full), and it is released on every failure path in `createServiceRequest` (`:470-474`, `:509-514`). The `limitLocks` mutex takes over expired locks through its filter, not through the TTL monitor, and releases only the owner's lock. Version-guarded firm writes retry up to 4 times.
- **Migration script.** Dry run is the default and `--db` is required. Execute needs `--execute` plus the typed database name (or `--yes`). It never writes `users`. Every write is filtered on "not done yet", so a second run changes nothing. The test confirms this.
- **Web.** The `window.fetch` wrapper only reads headers, and it clones the response before reading a 403 body. The localStorage cache is keyed by user id and cleared on logout. Provider contact values are validated on the server and rendered only as `mailto:` / `tel:` links.
- **Mobile.** No new plan, price or upgrade wording reaches firm users. The mobile `access` banners carry no dates, and plan names appear only in master-admin screens that `hideBusinessSubscriptionUi` gates. The cache is per user and wiped on logout.
- **Performance.** `GET /api/master-admin/firms` adds three batched queries (`summarizeFirms`), not N+1. The guard does one map lookup per request and one indexed `findOne` per firm every 30 s.

---

## High

### H1. Shadow and `off` modes switch off limits and the lockout that production enforces today (Legacy firms do NOT see zero change)
- **Where:** `lib/entitlements/limits.ts:45-60` (`limitFor` returns null in `off`; `refuse` only logs unless mode is `on`); `lib/services/employee.service.ts:48-76` (old unconditional Basic cap of 2 removed); `lib/services/serviceRequest.service.ts:397-423` (old unconditional 100/200 monthly cap removed); `lib/entitlements/guard.ts:53-55` + `:70-79` (read-only is only logged in shadow); `lib/services/login.service.ts:79` (login now blocks only after expiry + 5 + 30 days).
- **Scenario:** R1 deploys with the default `ENTITLEMENTS_ENFORCEMENT=shadow` for the 7-day watch period (P2.8.1).
  1. A Basic firm's admin adds a 3rd, 4th and 10th employee. Each insert succeeds and logs `would-deny LIMIT_REACHED`. Today the API refuses the 3rd, and the Founder reconfirmed the cap on 2026-12-11 ("Legacy basic employee cap = 2 ... No behavior change for existing firms").
  2. A Basic firm creates its 101st, 150th ... RMA this month. The old Android app and API callers are not stopped. Today they are refused at 100 (200 for Advanced).
  3. A firm whose expiry passed 6-35 days ago signs in and keeps full write access. Today the first login after expiry + 5 days blocks the firm. In `on` it would be read-only; in shadow it is fully active.

  Switching to `on` later does not undo any of this: P2.5.2 says nothing over the limit is deleted. The documented kill switch `off` makes the same relaxation permanent. None of these items is in the P2.8.4 list of intentional differences.
- **Fix (backend-engineer):** Separate "new module and lifecycle checks", which may be shadowed, from "rules production already enforces", which must stay on in every mode.
  - Simplest: a separate `LIMITS_ENFORCEMENT` with default `on`, used by `limits.ts`.
  - Or: in `refuse()` / `limitFor()`, enforce when the firm resolves to a Legacy template and the key is `employees` (basic) or `monthlyServiceRequests`, whatever the mode.
  - For the lifecycle: in shadow, still return `ACCESS_READ_ONLY` for non-safe writes once a firm is past grace. That state replaces today's always-on block, so the Founder-approved D3 read-only is the least permissive state available in R1.
  - Add a parity test: Legacy Basic, mode `shadow`, 3rd employee → 403, 101st RMA → 403.

### H2. Shadow mode fails closed: any resolver error becomes a 500 for live users, and `off` does not stop it everywhere
- **Where:** `lib/handlers/api-handler.ts:122-126` (rethrows every error except "Firm not found."); `lib/services/login.service.ts:56-63,95-98` (same, and runs in every mode, `off` included); `lib/entitlements/limits.ts:35-37,166-169` (`currentPeriod` and `ensureMonthlyCounter` run in every mode); `lib/entitlements/lifecycle.ts:10-17,36-41` (`BUSINESS_TIMEZONE` and the stored expiry are never validated); `lib/entitlements/limits.ts:89` (lock timeout throws a plain Error even in shadow); `lib/services/firm.service.ts:82` and `lib/services/plan.service.ts:786` (the master-admin firm list runs the same lifecycle code).
- **Scenario A (configuration):** `BUSINESS_TIMEZONE` is set to `"Asia/Kolkata "` (trailing space) or `"GMT+5:30"`. Both make `Intl.DateTimeFormat` throw `RangeError: Invalid time zone`; I checked this with Node. Every API call by a user of any firm that has an expiry date returns 500. Every RMA creation for every firm fails, because `currentPeriod` runs before the mode check. Every firm login fails. Setting `ENTITLEMENTS_ENFORCEMENT=off`, the documented instant kill switch, does not fix login or RMA creation.
- **Scenario B (data):** One legacy firm document has `subscriptionExpiryDate` stored as a string or an invalid date. `dateInZone` throws `RangeError: Invalid time value`. That firm's users get 500 on every request, and the Founder's `GET /api/master-admin/firms` returns 500 for all firms, so the Founder cannot even open the screen to fix it.
- **Scenario C (load):** Under a burst of product imports, `acquireLock` waits 2 s and throws "The system is busy". The create fails in shadow, which is supposed to refuse nothing.
- **Fix (backend-engineer):**
  1. In `withAuth` step 6, wrap the resolve and evaluate in try/catch. In `shadow`/`off`, log `[entitlements] error firm=... route=...` and continue as an unchecked request. In `on`, continue for `GET`/`HEAD` and return 503 for writes, but never 500.
  2. Do the same in `createTokenAndUserPayload`, `limitFor`, `reserveMonthlyServiceRequest` (return a no-op reservation when the mode is `off` or on error in shadow), `assertStorageAvailable`, `crossTenantAccess.refusalFor` and `guardPublic`.
  3. Validate `BUSINESS_TIMEZONE` once (trim it, check it with `Intl`, fall back to `Asia/Kolkata` and log loudly).
  4. In `lifecycle()`, coerce `new Date(expiry)` and treat an invalid date as "no expiry" with a once-per-day log line, as `logInconsistentOnce` does.
  5. In `withLimitSlot`, skip the lock entirely unless the mode is `on` (or enforce the lock timeout only in `on`).
  6. Add a unit test that sets an invalid timezone and asserts `withAuth` returns the handler's response in shadow.

---

## Medium

### M1. Web and mobile enforce access state and modules whatever the server mode, so during shadow the clients refuse what the server allows
- **Where:** `components/entitlements/gate.tsx:28-31` (create/edit disabled when `access.state === "readOnly"`); `smart_care_flutter/lib/core/session.dart:65` (`writesHeld`) with `offline_queue.dart:219,287` (every write is held, even online); hidden tabs from `surfaces.ts`. `GET /api/me/entitlements` never tells the client that the server is in shadow.
- **Scenario:** In shadow week, the server lets a firm on day 10 after expiry write (see H1). The web greys out every Add button, and the engineers' app silently queues every on-site step instead of sending it, while an old app build on another phone writes freely. Field engineers believe a job is closed when it is not. The same happens for a Founder impersonation session: the server skips the lifecycle for `masterOverride` (`guard.ts:43,53`), but both clients still lock the Founder out of writes.
- **Fix:** **backend-engineer:** add `enforcement: 'off'|'shadow'|'on'` to the `/api/me/entitlements` and login payloads, and `masterOverride: true` when it applies. **frontend-engineer** and **mobile-engineer:** apply read-only gating and write holding only when `enforcement === 'on'` and the session is not an override. Hiding modules is fine for Legacy firms because they are all on, but gate it the same way for consistency.

### M2. Mobile replays held writes with no age limit
- **Where:** `smart_care_flutter/lib/core/offline_queue.dart:219-231,287,307`; `session.dart:55-60` (the queue syncs automatically when access becomes active again).
- **Scenario:** A firm goes read-only and stays read-only, then blocked. An engineer's "check-in", "close" and "payment received" steps stay queued for weeks. When the Founder renews, every phone replays them automatically. Tickets close and payments are recorded weeks late, with no prompt and possibly against records the office has since changed.
- **Fix (mobile-engineer):** Do not queue writes the server refused with `ACCESS_READ_ONLY`/`ACCESS_BLOCKED`. Show the neutral notice and return `rejected`, as for any other definite 4xx. If holding is kept as a product choice, give each held item a maximum age (for example 72 h), after which the user must confirm or discard it, and never replay held items without the user seeing them.

### M3. Employee web gate reads a stale `monthlyRequestCount`, which now never resets
- **Where:** `components/dashboards/employee-dashboard.tsx:460`; `app/api/cron/reset-monthly-counts/route.ts` (now a no-op); `lib/entitlements/limits.ts:206` (the mirror is written only when an RMA is created); `scripts/lic/migrate-r1-legacy.ts:126-139` (seeds the counter but not the mirror).
- **Scenario:** A Basic firm reaches 100 RMAs in November. On 1 December `firms.monthlyRequestCount` is still 100, so the employee dashboard keeps "Create service request" disabled ("reached its limit of 100") until a firm admin creates one. Admins read `/api/me/usage`, which is correct. Where the old cron never ran (T-105), the mirror may already be stale, so after deployment employees can be locked out from day one even though the server would accept.
- **Fix:** **backend-engineer:** add the current-period monthly usage to `/api/me/entitlements` (or open `/api/me/usage` to all firm roles with only `monthlyServiceRequests`). In the migration, set `monthlyRequestCount` to the seeded actual count and store `monthlyRequestPeriod`. **frontend-engineer:** gate on that value, and ignore the mirror when its period is not the current one.

### M4. Entitlement writes can land without their audit entry (US-011)
- **Where:** `lib/services/plan.service.ts:473-494` with `:510-522` (the template and each firm are committed, but `recordAudit` runs only after the whole loop); `:700-704` (`setFirmOverrides`); `:721-734` (`applyTemplateToFirm`); `lib/services/firmAccess.service.ts:126-137` (the firm update and the user reactivation happen before `recordAudit`).
- **Scenario:** The Founder edits "Pro" with "apply to firms". Firm 7 of 20 hits a version conflict 4 times, so `retrying` throws 409. The template version and firms 1-6 are already changed, and nothing is written to `entitlementAudit`: no `template.update` and no `template.propagate`. Firms 1-6 see changed modules with no history. The same gap on `setFirmExpiry` means `users.reactivate`, the one permitted user write, can happen unaudited if the audit insert fails.
- **Fix (backend-engineer):** Record each firm's `template.propagate` entry right after its commit, and record `template.update` before propagation starts. Better: run each firm commit and its audit insert in one transaction (production and tests already use a replica set). For `setFirmExpiry`, write the audit entry in the same transaction as the reactivation `updateMany`. Catch per-firm 409s during propagation, report them in `affectedFirms`/`skipped`, and do not abort the loop.

---

## Low

| # | Where | Issue and failure | Fix | Owner |
|---|---|---|---|---|
| L1 | `lib/services/entitlementAudit.service.ts:164` | `auditContextFrom` stores the **first** `X-Forwarded-For` entry. That is the client-controlled value SECURITY_REVIEW_WEB fixed in `getClientIp`. A stolen master-admin session can forge the `requestIp` stored in the append-only audit log, and its length is unbounded. | Use `getClientIp(request)` (`lib/security/client-ip.ts`). | backend |
| L2 | `lib/modules/routes.ts:49-51` | `POST /api/profile/delete-account` matches `/api/profile/**`, which is not read-only safe and not lifecycle-exempt. Users of a read-only or blocked firm cannot delete their own account (App Store 5.1.1(v); India DPDP right to erasure). | Add `rule("/api/profile/delete-account", null, { methods: ["POST"], safe: true, exempt: true })` before the `/api/profile/**` rule. | backend |
| L3 | `lib/services/crossTenantAccess.ts:55-58`, `serviceCenter.service.ts` (`assertFirmAllowsWrite`), `preServiceRequest.service.ts:31` | Cross-tenant refusals return the firm's own codes and wording. A service center gets "Your organization's access has ended" about a distributor. A customer posting a pre-request with any firm id can tell "blocked" from "portal off" from "not found". This reveals another tenant's payment state to third parties. | Map cross-tenant refusals to one neutral answer (404 "Not found" for reads; 403 "This firm is not accepting this request right now." with no `code` detail for writes). | backend |
| L4 | `components/master-admin/api.ts:8,16,78` | `fixtures.ts` is imported statically, so it ships in the production bundle. A stray `NEXT_PUBLIC_MASTER_ADMIN_FIXTURES=1` at build time turns every Founder plan, override and expiry edit into an in-memory no-op against fake firms, with a success toast. | Load fixtures with a dynamic import guarded by `process.env.NODE_ENV !== "production"`, or fail the production build when the flag is set. Delete them before R1 ships, as the file says. | frontend |
| L5 | `lib/entitlements/limits.ts:205-208`; `serviceRequest.service.ts:516` | `reservation.commit()` (a `firms.updateOne`) runs after the RMA insert and is not caught. A DB blip there returns 500 for an RMA that was created, the user retries, and a duplicate RMA is created. | Wrap `commit()` in try/catch and log. The counter is already correct. | backend |
| L6 | `lib/services/plan.service.ts:582-607` vs `lib/entitlements/limits.ts:25-32,269-290` | There are two usage computations. The Founder's firm panel counts rejected employees, counts RMAs by `createdAt` (it ignores the reservation counter) and hard-codes `+05:30`. Enforcement excludes rejected employees and uses the counter. The Founder can see "2/2" for a firm that can still add one, or the reverse. Also, the old Basic cap counted rejected employees and the new one does not, which is slightly more permissive. | Replace `computeUsage` with `getUsage` (the TODO T-115 already says so). Decide whether rejected employees count and list the answer in P2.8.4. | backend |
| L7 | `scripts/lic/migrate-r1-legacy.ts:118-119` with `plan.service.ts:167-174,182-188` | For every firm with WhatsApp off, the migration stores `overrides.modules = ["whatsapp-notifications"]`. That firm then shows as "customized" (`plan.overridden: true`) on the firm's My plan page and in the master-admin list, and `firmsWithOverrides` is inflated for most Legacy firms. "Reset to Legacy" re-creates the same override. Behaviour is correct; only the display is wrong. | Do not count M18 as an override on Legacy templates when it equals the firm's `enableWhatsApp` (treat Legacy M18 as "firm's own switch"). | backend |
| L8 | `lib/handlers/api-handler.ts:108-109` | A `withAuth` `options` override replaces the whole rule and drops `editions`. `master-admin/limit-alerts/read-all` loses the SaaS-only edition it had from the table. This is harmless in R1 but becomes a gap in R2 (single-firm). | Merge options over `matchRoute(...)` instead of replacing it. | backend |
| L9 | `lib/modules/routes.ts:107` | `/api/on-site/transfers/firm-stock` requires only `branches`. ARCHITECTURE P2.3.2 says it also needs `stock`. With Stock off and Branches on, firm stock is still served. | Add `rule("/api/on-site/transfers/firm-stock", { allOf }…)`, or check `stock` in the handler. | backend |
| L10 | various | Duplication and drift: the provider contact is read in two places (`lib/entitlements/provider.ts:22`, `providerSettings.service.ts:40`); `isValidLifecycle` is defined twice (`resolver.ts:33`, `plan.service.ts:192`); there are three `csvCell` copies; client-side lifecycle preview (`components/master-admin/logic.ts:449+`) duplicates the server's. `listPlans` re-seeds templates (createIndex + 5 upserts) on every GET (`plan.service.ts:348`). `summarizeFirms` counts only monthly-period alerts, so employee, product and storage alerts never show (`:778`). The service-center list still shows "inactive" after expiry although SCs no longer expire (`firm.service.ts:124-131`). ARCHITECTURE P2.3.1 still says the default mode is `on` (DECISIONS 2026-12-11 changed it to `shadow`). | Consolidate the helpers. Seed templates in the migration or once per process. Fix the alert regex. Update the docs. | backend / frontend |

---

## Could not assess

- **Path normalisation bypass of the route table.** The guard matches `request.nextUrl.pathname` literally, and an unmapped path is treated as core (fail-open by design, `api-handler.ts:107-111`, `routes.ts:121-134`). I did not run a server, so I could not confirm whether Next 16 sends a percent-encoded segment (for example `/api/firm-admin/%65mployees`) to the same handler without decoding `nextUrl.pathname`. If it does, a firm could reach a module it has switched off (a billing bypass within its own tenant, not cross-tenant). **Recommendation (backend):** `decodeURIComponent` each segment before matching. In `on` mode, refuse non-GET requests for firm-bound roles on unmapped paths instead of only logging them. QA should try one encoded path once the server is up.
- **Production data shape:** whether any firm stores `subscriptionExpiryDate` as a non-Date (this would trigger H2 scenario B). `scripts/lic/usage-report.ts` should flag it before deployment.
- The Flutter widget tests and the e2e/parity suites (`tests/lic/parity`, `tests/lic/e2e`) are referenced by ARCHITECTURE but are not present in `tests/lic`. Only `tests/lic/unit` exists, so the guard-parity proof (P2.8.2) has not been run.
- Whether production runs more than one Node process (PM2 cluster). If it does, entitlement changes take up to 30 s to reach other workers, as documented.

---

## Top 3 must-fix (before production)

1. **H1 (backend):** keep today's enforced rules (Basic employee cap 2, monthly RMA caps 100/200, and the post-grace lockout, as read-only) active in shadow and `off`. Otherwise the shadow week relaxes billing limits for every Legacy firm.
2. **H2 (backend):** make the guard, login, limits and lifecycle fail open on resolver errors outside `on`, and validate `BUSINESS_TIMEZONE` and stored expiry dates. A config typo or one bad firm document must not cause a platform-wide 500 that the kill switch cannot clear.
3. **M1 + M2 (frontend + mobile + backend):** clients must follow the server's enforcement mode and the master override. Mobile must stop silently queueing (and later replaying) writes refused for read-only access.
