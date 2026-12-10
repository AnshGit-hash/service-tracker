# PLAN: LIC (modular features, subscription plans, lifetime single-firm edition)

Status: 2026-12-11, architect (T-106). Design: `docs/ARCHITECTURE.md` Part 2 (sections `P2.x`). Contract: `docs/API.md` "LIC API changes" (sections `L1`-`L5`). Requirements: `docs/PRD.md` (US-001..US-020). Founder decisions: `docs/DECISIONS.md` 2026-12-10.

Task ids continue the LIC block in `docs/TASKS.md` (T-100..T-108 used). Sizes: **S** ≤ 2 dev-days, **M** 3-5, **L** 6-10 (an L task ships as 2-4 small PRs). "Wave" = tasks that may run at the same time; tasks in the same wave never share a file or directory listed under "Files".

Rules for every task:
- Follow existing conventions (Next.js route handlers wrapped by `withAuth`, MongoDB native driver, vitest, Flutter + provider). No renames or restructuring beyond the listed files.
- Unit tests named in a task belong to that task (`tests/lic/unit/<name>.test.ts`). QA owns `tests/lic/{parity,e2e,contract}/**`.
- Nothing touches production. Production steps are devops runbook items that the Founder approves.
- The contract (`docs/API.md` LIC section) comes first. Web and mobile build against it with fixtures and only integrate when the backend task lands. A change to the contract needs an architect edit in the same PR.

---

## Milestones at a glance

| Milestone | Goal (demoable outcome) | Rough size |
|---|---|---|
| **R1** SaaS switches + plans + limits + lifecycle + audit | The Founder turns modules on or off per firm, applies templates and overrides, sets limits, and sees the audit trail. Expiry follows grace → read-only → blocked without touching user status. Every existing firm is on Legacy with no behaviour change. | 4-6 weeks, team in parallel (backend ~30 dev-days, web ~18, mobile ~12, QA ~10, devops ~4) |
| **R2** Single-firm mode + license + setup wizard + deploy-blocker fixes | A single-firm build with a Founder-issued key installs through the wizard, runs with only the licensed modules, has an owner login and its own WhatsApp/email, and fails safely on a bad key. | 4-5 weeks (backend ~30, web ~14, QA ~8, devops ~5) |
| **R3** Mobile connect + install package + update flow | The store app connects to a lifetime server by QR, code or URL. The firm installs from a compiled Docker package and upgrades with automatic backup and rollback. The first paying lifetime customer goes live. | 3-4 weeks (mobile ~10, devops ~10, backend ~8, web ~4, QA ~8) |

**M1 (thinnest demoable slice inside R1)** is T-110 → T-111 → T-112 → T-113 + T-130 + T-131 (firm-admin tabs only) + T-114 (override endpoint only). Demo: in shadow mode the Founder sets `transport-challans: false` on a test firm with a direct API call. Within 60 s the firm admin's tab disappears and the API answers `403 FEATURE_DISABLED`. All other firms are unchanged.

---

## R1: SaaS switches, plans, limits, lifecycle, audit (Legacy-safe)

### Wave R1-A (start immediately, in parallel)

#### T-110 Module registry, route table, shared access functions
- Owner: backend-engineer · Size: M · Depends on: none
- Files: `lib/modules/registry.ts`, `lib/modules/routes.ts`, `lib/modules/access.ts`, `lib/modules/index.ts`, `tests/lic/unit/registry.test.ts`, `tests/lic/unit/route-coverage.test.ts`, `tests/lic/unit/access-matrix.test.ts`
- Acceptance:
  - The registry has exactly the 20 modules, 6 limits, core/platform/single-firm area lists and dependencies of P2.1.2 (US-001, US-003).
  - `validateModuleSet` returns `missing` and `dependants`, handles `anyOf`, and covers every row of the dependency table (US-003).
  - `route-coverage.test.ts` enumerates all `app/api/**/route.ts` (161 today) and fails on any unmapped path, or any non-GET export not classified for read-only.
  - `canUse()` passes the US-010 matrix (firmAdmin / employee-explicit / employee-legacy / engineer × module on/off × permission yes/no) for all 9 permission keys.
  - No existing file is modified.

#### T-130 Web entitlements provider, error mapping, "Not included" page
- Owner: frontend-engineer · Size: M · Depends on: none (fixtures from API.md L1). Integrates with T-113.
- Files: `components/entitlements/**` (provider, `useEntitlements`, `useCanUse`, `surfaces.ts`, banners, `error-codes.ts`), `app/not-included/page.tsx`, `components/auth-provider.tsx`, `tests/lic/unit/web-visible-tabs.test.ts`
- Acceptance:
  - Entitlements come from the login response, then from `GET /api/me/entitlements`. The provider refetches when `X-SC-Entitlements-Version` changes, on window focus and every 60 s while visible (US-001: change visible within 60 s).
  - Every `code` in P2.3.8 maps to a user message. Firm admins on web see "Not included in your plan. Contact your provider." (US-002).
  - `/not-included?module=<key>` shows the friendly page with provider contact and no price or purchase flow (US-002).
  - `visibleTabs(role, permissions, entitlements)` with Legacy entitlements equals today's tab lists for every role (US-009).

#### T-140 Flutter entitlements core
- Owner: mobile-engineer · Size: M · Depends on: none (fixtures from API.md L1)
- Files: `smart_care_flutter/lib/core/entitlements.dart`, `core/modules.dart`, `core/api_client.dart`, `core/session.dart`, `smart_care_flutter/test/core/entitlements_test.dart`
- Acceptance:
  - Entitlements are parsed from the login response and `GET /api/me/entitlements`, cached per user (works offline), and refreshed on launch, foreground, version-header change and any `FEATURE_DISABLED` (US-020).
  - `AppSession.canUse(moduleKey)` = firm module on AND `UserSession.hasModuleAccess` (US-010).
  - Error codes map to PRD wording. "This feature is not available for your organization. Please contact your administrator." is identical on iOS and Android (US-002).
  - Requests send `X-SC-Client: mobile/<version>`.
  - `UserSession` maps role `owner` to the firm-admin UI with `isOwner = true` (ready for R2).
  - An app that receives no `entitlements` (older server) treats every module as on.

#### T-160 CI pipeline
- Owner: devops-engineer · Size: S · Depends on: none
- Files: `.github/workflows/ci.yml`, `vitest.config.mts` (CI env block only, coordinate with qa-engineer)
- Acceptance:
  - Every PR runs: vitest (`tests/ws/**`, `tests/lic/**`) against a MongoDB single-node replica-set service, `next build`, and `flutter analyze` + `flutter test`.
  - The route-coverage test is required to pass. TypeScript and lint errors are reported but not blocking (they are pre-existing).
  - R1 PRs from T-112 onward merge only with green CI.

### Wave R1-B (after T-110)

#### T-111 Entitlement model, resolver, Legacy default, lifecycle function, cache
- Owner: backend-engineer · Size: M · Depends on: T-110
- Files: `lib/models/plan.model.ts`, `lib/models/entitlement.model.ts`, `lib/models/firm.model.ts` (optional fields only), `lib/entitlements/resolver.ts`, `lib/entitlements/cache.ts`, `lib/entitlements/templates.ts`, `lib/entitlements/lifecycle.ts`, `lib/entitlements/firm-checks.ts`, `lib/entitlements/errors.ts`, `tests/lic/unit/resolver.test.ts`, `tests/lic/unit/lifecycle.test.ts`
- Acceptance:
  - A firm document without new fields resolves to `legacy-basic` (RMA 100/month, employees 2, rest unlimited) or `legacy-advanced` (RMA 200/month, rest unlimited), with M18 = `enableWhatsApp` and lifecycle 5 + 30 (US-009). The employees value follows Founder decision D1.
  - Missing keys fill from the template, then the registry. Unknown keys are ignored. Dependency defence turns off broken dependants without writing.
  - SC-type firms resolve to "free" (no modules, no expiry).
  - `lifecycle()` returns active/grace/readOnly/blocked with IST end-of-day boundaries. Tests use fixed clocks across month and year ends (US-008).
  - Cache: TTL 30 s, explicit invalidate, cached lookup < 5 ms p50 in a micro-benchmark test.

#### T-131 Web: firm-admin and employee dashboards gated, limits, banners, read-only
- Owner: frontend-engineer · Size: L · Depends on: T-130
- Files: `components/dashboards/firm-admin-dashboard.tsx`, `components/dashboards/employee-dashboard.tsx`, `components/stock-view.tsx`, `components/transport-challan-view.tsx`, `components/tally-billing-view.tsx`, `components/collections-report-view.tsx`
- Acceptance:
  - Every tab, sub-tab and header button is filtered through `surfaces.ts`. Off modules are hidden, not greyed (US-001, US-002). `?tab=<off module>` routes to `/not-included`.
  - The hard-coded `2/5/100/200` (`firm-admin-dashboard.tsx:526-528,618-619`, `employee-dashboard.tsx:462-464`) are gone. Buttons and KPI cards use limits and usage (US-007).
  - Banners: 80% and 100% of a limit; grace (daily, with end date); read-only with create/edit disabled (US-007, US-008).
  - The Tally tab with no collections shows "No Tally data connected".
  - With Legacy entitlements the rendered tabs equal today's (snapshot of the tab list).

#### T-132 Web: other dashboards, on-site panels and cross-module sub-actions
- Owner: frontend-engineer · Size: M · Depends on: T-130
- Files: `components/dashboards/{engineer,branch,customer,service-center}-dashboard.tsx`, `components/on-site/**`, `components/modals/{on-site-details-modal,on-site-parts-panel,on-site-doa-panel,status-update-details-modal,service-details-modal,create-service-request-modal,create-pre-service-request-modal}.tsx`
- Acceptance:
  - Sub-actions into off modules are hidden, per the P2.1.4 table: the RMA stock picker needs M9, the pre-RMA lookup M2, the branch options M6, and the parts/DOA panels M4 with M9/M6.
  - Links from a record to an off module render as plain text and the record still opens (US-002).
  - Engineer, branch and customer dashboards follow module state (US-010 role rules).

#### T-134 Web: master-admin plans, firm entitlements editor, renewal, audit, alerts
- Owner: frontend-engineer · Size: L · Depends on: T-130 (UI against L2 fixtures). Integration needs T-114, T-115, T-116.
- Files: `components/master-admin/**` (new: plans list/editor, firm entitlements panel, renewal dialog, audit view, limit alerts), `components/dashboards/master-admin-dashboard.tsx`, `components/modals/manage-subscription-modal.tsx`
- Acceptance:
  - The firm list shows template name, expiry, access state, "N of 20 modules on" and an "overridden" marker (US-004).
  - Firm detail: 20 switches with one-line descriptions, the dependency table, "Enable required" / "Turn these off too" built from the 422 body, limits with usage ("Employees 4/10"), whole number or Unlimited with 0 allowed, overridden items marked, Reset to template (US-001, US-003, US-004, US-006).
  - Templates: create, rename, edit, archive. The confirmation shows the number of firms and offers "Only apply to new firms" (default) or "Update firms on this template" (US-005).
  - Renewal dialog uses `PUT …/access`. When `legacyExpiryDeactivation` exists it lists those users with checkboxes (P2.6.3). No other user changes (US-008).
  - Audit view: filters by firm, date and person, CSV export, read-only (US-011). Limit alerts list (US-007).
  - The dialog is usable in under 2 minutes for one firm change (PRD goal).

#### T-135 Web: employee permission picker limited to enabled modules
- Owner: frontend-engineer · Size: S · Depends on: T-130
- Files: `components/modals/create-employee-modal.tsx`, `components/modals/edit-employee-modal.tsx`
- Acceptance:
  - Only keys of enabled modules are shown. Saving never drops stored keys of off modules (the server merges them). A `400 MODULE_NOT_ENABLED` is shown inline (US-010).

#### T-141 Flutter: shells, menus, banners, permission picker, no plan UI
- Owner: mobile-engineer · Size: L · Depends on: T-140
- Files: `smart_care_flutter/lib/dashboard/firm/{firm_shell,more_screen,request_wizard_screen}.dart`, `dashboard/firm/tabs/{employees_tab,dashboard_tab,stock_tab,requests_tab,transactions_tab}.dart`, `dashboard/branch/**`, `dashboard/engineer/**`, `dashboard/customer/**`, `dashboard/service_center/**`, `dashboard/shared/{onsite_detail_screen,onsite_doa_card,onsite_parts_cards}.dart`, `sheets/status_update_sheet.dart`, `core/store_policy.dart`, `core/alerts.dart`, matching widget tests under `smart_care_flutter/test/`
- Acceptance:
  - Off modules are absent from all tabs, More menus and sub-actions (US-001, US-002, US-020).
  - The permission picker shows only enabled keys and its duplicated key list is replaced by `core/modules.dart` (US-010).
  - No firm-user screen on iOS or Android shows plan, price, upgrade, transactions or expiry detail. Grace and read-only show neutral notices, and limit alerts appear in Alerts without upsell wording (US-002, US-007, US-008).
  - Widget tests: with Legacy entitlements every shell shows today's tabs for every role (US-009).

#### T-142 Flutter: master-admin (Android) uses the new access endpoint
- Owner: mobile-engineer · Size: S · Depends on: T-140
- Files: `smart_care_flutter/lib/dashboard/master_admin/**`
- Acceptance:
  - The expiry edit calls `PUT /api/master-admin/firms/[id]/access`, and the tier control is removed.
  - The firm list shows template name and access state.
  - Module and limit editing is web-only and the app says so.
  - No user-status side effects (US-008).

### Wave R1-C (after T-111)

#### T-112 Server guard in `withAuth`, `guardPublic`, error contract, shadow mode
- Owner: backend-engineer · Size: M · Depends on: T-110, T-111
- Files: `lib/handlers/api-handler.ts`, `lib/entitlements/guard-public.ts`, `tests/lic/unit/guard.test.ts`
- Acceptance:
  - Check order and outcomes exactly as P2.3.1, with bodies as P2.3.8. FEATURE_DISABLED is returned before the employee-permission error. Role `loginRoles` are enforced. A Bearer request with M20 off is refused. Read-only refuses non-GET unless `readOnlySafe`. Blocked refuses everything. masterAdmin is never gated. A masterOverride session skips lifecycle only (US-001, US-008).
  - `ENTITLEMENTS_ENFORCEMENT=shadow` logs `would-deny` and lets the request through. `off` disables the checks.
  - Every authenticated response carries `X-SC-Entitlements-Version`.
  - No `withAuth(...)` call site changes (grep shows 147 unchanged call sites).

#### T-113 Client entitlement endpoints
- Owner: backend-engineer · Size: S · Depends on: T-111
- Files: `app/api/me/entitlements/route.ts`, `app/api/meta/modules/route.ts`, `tests/lic/unit/me-entitlements.test.ts`
- Acceptance:
  - Responses match API.md L1 for each role class (firm roles, FA extras, MA, CU/SC).
  - The endpoint never returns 403 for module or lifecycle reasons.
  - `GET /api/meta/modules` matches the registry.

#### T-114 Master-admin plans, overrides and audit APIs
- Owner: backend-engineer · Size: L · Depends on: T-111
- Files: `lib/services/plan.service.ts`, `lib/services/entitlementAudit.service.ts`, `app/api/master-admin/plans/**`, `app/api/master-admin/firms/[id]/entitlements/**`, `app/api/master-admin/audit/route.ts`, `app/api/master-admin/firms/route.ts`, `app/api/firm-admin/plan-history/route.ts`, `tests/lic/unit/plan.service.test.ts`, `tests/lic/unit/audit.test.ts`
- Acceptance:
  - All L2 plan/entitlement/audit endpoints match the contract.
  - Every saved combination is validated, and the server rejects broken dependencies with 422 (US-003).
  - A template edit with `firms-on-template` changes only non-overridden items, writes one audit entry per firm, and `new-only` changes no firm. System templates cannot be deleted or archived (US-005).
  - Each write bumps `entitlements.version` and invalidates the cache, and is visible to the firm within 60 s (US-001).
  - The audit is append-only: there is no update/delete code path, and CSV export works (US-011). Plan history hides `internalNote`.
  - A change to one firm never changes another firm's document (test with two firms) (US-001).

#### T-115 Limits engine, monthly period counter, storage accounting, usage endpoint
- Owner: backend-engineer · Size: L · Depends on: T-111
- Files: `lib/entitlements/limits.ts`, `lib/entitlements/usage-alerts.ts`, `app/api/me/usage/route.ts`, `app/api/master-admin/limit-alerts/**`, `lib/services/employee.service.ts`, `lib/services/engineer.service.ts`, `lib/services/product.service.ts`, `lib/services/onSiteBranch.service.ts`, `lib/services/serviceRequest.service.ts` (cap and counter blocks only, `:385-400`, `:515-518`), `lib/services/upload.service.ts` (accounting + `<type>/<firmId>/` prefix only), `lib/pdf-utils.ts` (`uploadPdfToMinio` accounting only), `lib/services/subscription.service.ts` (delete), `app/api/cron/reset-monthly-counts/route.ts`, `tests/lic/unit/limits.test.ts`
- Acceptance:
  - All six limits are enforced as in P2.5.1, with the `LIMIT_REACHED` body. There is no partial creation, including bulk with `adding = n` (US-007).
  - Concurrency test: 20 parallel creates against 1 free slot gives exactly 1 success, for both the record-count and the monthly counter paths (US-007).
  - The monthly counter uses the IST `YYYY-MM` key and resets on the 1st with no job. A failed RMA insert releases its reservation. `firms.monthlyRequestCount` is mirrored (US-007).
  - A lower limit than usage blocks only new creation (US-006).
  - 80% and 100% alerts are created once per period. The Founder is notified the first time a firm reaches 100% in a period (US-007).
  - The cron route is a no-op returning success.
  - The old caps (`employee.service.ts:34-44`, `serviceRequest.service.ts:394-400`, `subscription.service.ts`) no longer exist.
  - End customers are never counted (Q14).

### Wave R1-D (after the tasks named)

#### T-116 Lifecycle in login and renewal, no user-status mutation
- Owner: backend-engineer · Size: M · Depends on: T-111, T-114
- Files: `lib/services/login.service.ts`, `lib/services/firm.service.ts` (`updateFirmSubscriptionDetails`, list status computation), `app/api/master-admin/firms/[id]/subscription/route.ts`, `app/api/master-admin/firms/[id]/access/route.ts`, `app/api/master-admin/transactions/route.ts`, `app/api/auth/login/route.ts`, `app/api/auth/login-otp/verify/route.ts`, `tests/lic/unit/lifecycle-login.test.ts`
- Acceptance:
  - Login refuses only `blocked` (`403 ACCESS_BLOCKED`). Grace and read-only set `isGracePeriod` and `gracePeriodEndDate`. The response includes `entitlements` (US-008).
  - A grep test asserts no `users.updateMany` remains in the login, expiry, renewal or subscription code paths (`login.service.ts:56-74` and `firm.service.ts:203-207` are removed) (DECISIONS 2026-12-10).
  - `PUT …/access` sets expiry and returns the state. `reactivateUserIds` must be a subset of `legacyExpiryDeactivation` (400 otherwise). Users deactivated by a firm admin stay inactive after renewal (test) (US-008).
  - The legacy `PUT …/subscription` adapter behaves as API.md L2: omitted fields are not reset, and the tier only switches Legacy templates.
  - Every expiry change, including via transactions, is audited (US-011).
  - The `X-SC-Client: mobile` login with M20 off → FEATURE_DISABLED.

#### T-117 Side effects: notifications, WhatsApp, serial anchors, cross-module couplings
- Owner: backend-engineer · Size: L (one PR per service) · Depends on: T-111, T-115
- Files: `lib/services/notification-events.ts`, `lib/services/notification.service.ts`, `lib/services/serviceRequest.service.ts` (WhatsApp checks, stock and lineage couplings), `lib/services/onSiteRequest.service.ts`, `lib/services/onSiteDoa.service.ts`, `lib/services/onSiteParts.service.ts`, `lib/services/directStockBill.service.ts`, `lib/services/transportChallan.service.ts`, `lib/services/serialAnchor.service.ts` (`getAnchorMode`), `app/api/firm-admin/service-requests/installation-lineage/route.ts`, `tests/lic/unit/side-effects.test.ts`
- Acceptance:
  - Every row of the P2.1.4 table behaves as specified. User-requested sub-actions into off modules are refused with FEATURE_DISABLED naming the target. Automatic side effects are skipped. Integrity bookkeeping completes.
  - `notify*` functions are no-ops for off modules, and `GET /api/notifications` hides alerts of off modules (US-001).
  - WhatsApp sends only when M18 and the source module are on and access is active or grace. The RMA delivery OTP is unchanged.
  - With Legacy entitlements every existing `tests/ws/**` test passes unchanged (US-009).

#### T-118 Cross-tenant roles and public routes
- Owner: backend-engineer · Size: M · Depends on: T-112
- Files: `lib/services/customer.service.ts`, `lib/services/serviceCenter.service.ts`, `lib/services/public.service.ts`, `lib/services/preServiceRequest.service.ts`, `app/api/public/**`, `app/api/customer/**`, `app/api/service-center/**`, `tests/lic/unit/cross-tenant.test.ts`
- Acceptance:
  - Customers see RMAs only of firms with M2 on and not blocked. Pre-RMA creation is refused for other firms. The public firm list includes only M2 + non-blocked firms (P2.3.5).
  - SC users see items only of firms with M11 on. Writes are refused for read-only firms. SC organisations have no expiry.
  - Public tracking: M3 is required and blocked firms are hidden, with the same response as an unknown code. Read-only firms still track (US-008).
  - The tenancy suites (`tests/ws/tenancy-concurrency.test.ts`, `tests/security/b_data.mjs`) still pass.

#### T-119 Employee permissions intersect firm modules
- Owner: backend-engineer · Size: S · Depends on: T-110, T-115
- Files: `lib/permissions.ts` (add helpers; keep existing exports and signatures), `app/api/firm-admin/employees/**`, `lib/services/employee.service.ts` (permission merge on update), `tests/lic/unit/employee-permissions.test.ts`
- Acceptance:
  - Granting an off-module key → `400 MODULE_NOT_ENABLED`.
  - Updating stores `(requested ∩ on) ∪ (previous ∩ off)`, and `undefined` stays `undefined`.
  - Switching a module off and on restores the previous effective permissions (US-010).
  - `hasModuleAccess` keeps its existing behaviour.

#### T-120 Usage report and Legacy migration scripts
- Owner: backend-engineer (content); devops-engineer runs them · Size: M · Depends on: T-111, T-114, T-115, T-116
- Files: `scripts/lic/usage-report.ts`, `scripts/lic/migrate-r1-legacy.ts`, `tests/lic/unit/migrate-r1.test.ts`
- Acceptance:
  - The usage report is read-only and contains the P2.8.1 step 1 columns. `--compare` diffs two runs (PRD success metric 2).
  - The migration is idempotent and has `--dry-run`. It seeds the 5 templates. For each firm it writes `plan` + `entitlements` = Legacy for its tier (M18 = `enableWhatsApp`). It seeds the current-period RMA counter from actual `createdAt` counts (per decision D2). It records `legacyExpiryDeactivation` for firms past grace whose users are all inactive. It writes one `migration.legacy` audit entry per firm.
  - It **never** writes to `users`.
  - Running it twice changes nothing the second time.
  - The test runs it against a fixture DB and checks that guard decisions are identical before and after (US-009).

#### T-133 Web: "My plan" page and plan history for firm admins
- Owner: frontend-engineer · Size: M · Depends on: T-131 (shares `firm-admin-dashboard.tsx`)
- Files: `components/my-plan/**`, `components/dashboards/firm-admin-dashboard.tsx` (mount point only)
- Acceptance:
  - Shows the template name, the modules included and the off modules as "Not included. Contact your provider." (US-002).
  - Usage bars are refreshed on page load (US-006).
  - Expiry and access state are shown.
  - Read-only plan history comes from `GET /api/firm-admin/plan-history` (US-011).
  - Web only. Nothing equivalent exists on mobile.

### Wave R1-E: verification and rollout

#### T-150 QA: R1 parity, guard, permission matrix, limits, lifecycle
- Owner: qa-engineer · Size: L · Depends on: T-112..T-120 (writing starts at T-110)
- Files: `tests/lic/parity/**`, `tests/lic/e2e/**`, `tests/lic/contract/modules-dart.test.ts`, `docs/QA_REPORT_LIC_R1.md`
- Acceptance:
  - Guard parity: every route × allowed role × {legacy-basic, legacy-advanced} × {no expiry, future, grace} gives the same decision as the pre-R1 `withAuth` (US-009).
  - Existing suites (`tests/ws`, `tests/security`, `tests/ws-e2e`) pass unchanged.
  - Every module off/on via the API for each firm role returns 403 FEATURE_DISABLED with a stable code. Records are kept and reappear when the module is switched back on (US-001).
  - Every dependency rule is tested (US-003).
  - Each limit, including concurrency and the 80/100 alerts, is tested (US-007).
  - The lifecycle state table, including a read-only firm whose customers can still track, is tested (US-008).
  - The US-010 matrix passes over HTTP.
  - The Dart key list equals the registry (contract test).
  - Audit entries exist for every change type (US-011).

#### T-151 QA: mobile against R1 (old and new app)
- Owner: qa-engineer · Size: M · Depends on: T-141, T-142, T-116
- Files: `tests/mobile/lic-r1-seed.mjs`, `docs/QA_REPORT_LIC_R1_MOBILE.md`
- Acceptance:
  - The current store build against the R1 server: login, all tabs and offline queue replay work for Legacy firms. An off module gives a readable error and no crash (US-009).
  - The new build hides off modules, refreshes within 60 s of a change, and shows no plan or price wording on either store (US-002, US-020).

#### T-161 R1 rollout runbook and deploy
- Owner: devops-engineer · Size: S · Depends on: T-120, T-150
- Files: `docs/runbooks/LIC-R1.md`, `.env.example`
- Acceptance:
  - The runbook covers: backup → deploy in shadow → `migrate-r1-legacy --dry-run` → migrate → 7 days of shadow-log review (zero would-deny for Legacy firms except P2.8.4 items) → `ENTITLEMENTS_ENFORCEMENT=on`.
  - Rollback: per firm "Reset to Legacy". The kill switch is `ENTITLEMENTS_ENFORCEMENT=off`. Full rollback is redeploying the previous build (additive data, mirrored fields) (US-009).
  - The Founder signs off each production step.

#### T-162 Founder: R1 decisions and facts
- Owner: Founder · Depends on: T-120 report
- Acceptance: decisions D1, D2, D3, D5 recorded in DECISIONS.md; T-105 answered (is anything calling the monthly reset cron?); usage report reviewed; numbers for Basic/Pro/Enterprise entered after rollout (Q3).

---

## R2: Single-firm mode, license, setup wizard, deploy-blocker fixes

### Wave R2-A (start after R1 merges)

#### T-171 License core: format, verification, state, boot check
- Owner: backend-engineer · Size: M · Depends on: none (pure library)
- Files: `lib/license/{format,verify,state,trusted-keys,instance-cert}.ts`, `instrumentation.ts`, `tests/lic/unit/license-verify.test.ts`, `tests/lic/fixtures/test-keys/**`
- Acceptance:
  - Parses the two-block file and verifies `EdDSA`, `kid`, `typ`, edition and payload schema (zod) (US-012, US-015).
  - Every failure reason (MALFORMED, BAD_SIGNATURE, UNKNOWN_KEY, WRONG_EDITION, WRONG_FIRM, OLDER_THAN_INSTALLED, WRONG_DOMAIN) has a test. Changing any character of a key fails (US-012, US-015).
  - The test key is trusted only when `SMARTCARE_TRUST_TEST_KEY=1`.
  - Boot plus a 6-hourly re-verify feed `licenseState()`. Clock-rollback detection logs without locking.

#### T-176 Deploy-blocker fixes for a second install (TASKS T-104)
- Owner: backend-engineer · Size: M · Depends on: R1 merged (T-115, T-117 touched the same files)
- Files: `lib/storage/config.ts`, `lib/branding.ts`, `lib/services/upload.service.ts`, `lib/pdf-utils.ts` (MinIO client/config only), `lib/services/onSiteRequest.service.ts` (`:494,729,1278,1455` URL checks only), `lib/services/onSiteDoa.service.ts` (`:65`), `lib/services/onSiteParts.service.ts` (`:82`), `lib/tally-mongodb.ts`, `app/api/tally/billing-data/route.ts`, `scripts/create-master-admin.ts`, `tests/lic/unit/storage-config.test.ts`
- Acceptance:
  - No `storage.smarttcare.com` literal is left outside the SaaS legacy fallback.
  - `STORAGE_USE_SSL` has normal semantics. With only `MINIO_USE_SSL` set, the old inverted meaning is kept and a warning is logged. Tests cover both variables (production needs no env change on deploy day).
  - Photo and proof URL checks accept the configured base plus `STORAGE_LEGACY_PUBLIC_URLS`.
  - Tally is lazy: without `MONGODB_TALLY_URI` only tally routes report "Setup needed".
  - `brand()` returns firm name, logo and poweredBy for both editions.
  - `create-master-admin.ts` works on an empty SaaS DB.

#### T-185 Build variants and dependencies
- Owner: devops-engineer · Size: S · Depends on: T-160
- Files: `next.config.mjs`, `package.json`, lockfiles, `.github/workflows/ci.yml`, `.env.example`
- Acceptance:
  - `SMARTCARE_EDITION` is inlined at build. CI builds both `saas` and `single-firm`. Changing the runtime env of a single-firm build does not change `EDITION` (test).
  - CI fails if the test-key fingerprint appears in a non-test build.
  - Adds `nodemailer` and a zod version if needed.
  - `.env.example` lists every new variable from P2.18.

### Wave R2-B

#### T-170 Edition core, edition masks, owner role in the guard
- Owner: backend-engineer · Size: M · Depends on: T-112, T-185
- Files: `lib/edition.ts`, `lib/handlers/api-handler.ts`, `lib/modules/routes.ts` (editions column), `lib/models/user.model.ts` (`owner`, `mustChangePassword`), `tests/lic/unit/edition-guard.test.ts`
- Acceptance:
  - In single-firm, every SaaS-only route returns 404 `EDITION_NOT_AVAILABLE`. `masterAdmin` cannot authenticate. `owner` passes wherever `firmAdmin` does. `SETUP_REQUIRED` and `LICENSE_INVALID` gates behave as in P2.3.1 (US-014, PRD section 7).
  - In SaaS, single-firm-only routes return 404 and behaviour is otherwise unchanged (the R1 parity suite still passes).

#### T-172 License issuer, register, recovery token, revocation status (SaaS)
- Owner: backend-engineer · Size: M · Depends on: T-171, T-114
- Files: `lib/license/issuer.ts`, `lib/services/licenseIssuer.service.ts`, `app/api/master-admin/licenses/**`, `app/api/licenses/status/route.ts`, `scripts/lic/sign-license.ts`, `tests/lic/unit/license-issuer.test.ts`
- Acceptance:
  - L3 endpoints match the contract. Issuing validates dependencies and domains (US-012).
  - Reissue increments `seq` and supersedes the old version. Reductions need `reduce: true` (US-016). Revoke works.
  - Every action is audited (US-011).
  - The private key is read only from env or file. The endpoint returns 503 `SIGNING_KEY_MISSING` without it.
  - The offline CLI produces byte-identical payload semantics.
  - Recovery tokens expire after 48 h and are single use.

#### T-173 Single-firm entitlement source, license install API, recovery redeem
- Owner: backend-engineer · Size: M · Depends on: T-170, T-171
- Files: `lib/entitlements/resolver.ts` (single-firm branch), `lib/license/install.ts`, `app/api/license/route.ts`, `app/api/license/recover/route.ts`, `tests/lic/unit/single-firm-entitlements.test.ts`
- Acceptance:
  - In single-firm, modules and limits come only from the verified license. Flipping `firms.entitlements`, limits or expiry in the DB changes nothing and logs `tamper.detected` (US-015, PRD NFR "paid features stay paid").
  - Pasting a higher-`seq` key for the same `lid` applies within seconds with no restart. Lower `seq` or another firm's key is refused (US-016).
  - The wrong-domain and revoked warning window and lockout follow P2.10.5 (US-015).
  - Recovery redeem works for each reason code.
  - The license page data includes `updatesUntil` and app version (US-017, US-018).

#### T-174 Owner role: master password, admin management, forced password change
- Owner: backend-engineer · Size: M · Depends on: T-170
- Files: `lib/services/login.service.ts`, `lib/services/owner.service.ts`, `app/api/owner/admins/**`, `tests/lic/unit/owner.test.ts`
- Acceptance:
  - In single-firm the master-password fallback looks only for the active owner. It opens any user except the owner, is audited and is rate-limited as today. In SaaS it is unchanged (DECISIONS 2026-12-10).
  - The owner can manage firm admins. Firm admins cannot manage the owner.
  - `mustChangePassword` is enforced at login.
  - Owner password policy: 12+ characters with letters and digits (US-014).

#### T-177 Per-install integrations: WhatsApp, templates, firm inbox, email OTP channel
- Owner: backend-engineer · Size: L · Depends on: T-170, T-185 (nodemailer)
- Files: `lib/integrations/{whatsapp-config,email,settings-store}.ts`, `lib/auth-channels.ts`, `lib/whatsapp-utils.ts`, `lib/services/whatsappInbox.service.ts`, `lib/services/settings.service.ts`, `lib/services/passwordReset.service.ts`, `lib/services/loginOtp.service.ts`, `lib/services/phoneChange.service.ts`, `app/api/auth/send-otp/route.ts`, `app/api/owner/settings/**`, `app/api/firm-admin/whatsapp/**`, `app/api/whatsapp/webhook/route.ts`, `tests/lic/unit/integrations.test.ts`
- Acceptance:
  - WhatsApp credentials resolve from install settings, then env. Template names come from `templateMap`, with defaults equal to today's names (SaaS unchanged).
  - Secrets are AES-GCM encrypted and never returned by any API.
  - Auth codes go via WhatsApp → email → "ask your administrator" (P2.11.5).
  - The firm inbox works for owner and firm admins in single-firm with M18 (PRD section 7).
  - "Test connection" endpoints report pass/fail (US-013).

### Wave R2-C

#### T-175 Setup wizard API, setup code, instance and health endpoints, first-run redirect
- Owner: backend-engineer · Size: M · Depends on: T-171, T-173, T-174, T-177
- Files: `app/api/setup/**`, `lib/services/setup.service.ts`, `proxy.ts`, `app/api/instance/route.ts`, `app/api/health/route.ts`, `tests/lic/unit/setup.test.ts`
- Acceptance:
  - The wizard steps match API.md L4. Every call needs the one-time setup code.
  - Before completion, pages redirect to `/setup` and APIs return `503 SETUP_REQUIRED`. After completion every `/api/setup/*` returns 404 and a second owner cannot be created (US-013).
  - The key is validated offline with no network to the Founder (US-013).
  - `/api/instance` and `/api/health` match L4 and reveal no business data.

#### T-178 Single-firm behaviour of multi-firm features
- Owner: backend-engineer · Size: M · Depends on: T-170, T-176
- Files: `app/api/auth/register/route.ts`, `lib/services/register.service.ts`, `app/api/public/firms/route.ts`, `app/api/public/inquiries/route.ts`, `app/api/firm-admin/inquiries/**`, `app/api/firm-admin/service-center-accounts/route.ts`, `lib/services/accountDeletion.service.ts`, `lib/services/notification-events.ts` (`notifyInquiryReceived` target only), `lib/pdf-utils.ts` (Powered-by footer via `brand()` only), `tests/lic/unit/single-firm-behaviour.test.ts`
- Acceptance:
  - Each row of P2.9.2 has a test: firm and SC sign-up absent, the implicit firm in public lists, SC accounts created by owner or firm admin, inquiries and account-deletion requests reaching the owner and admins, and the PDF footer omitted when `whiteLabel` (PRD section 7, Q9).

#### T-179 Full data export
- Owner: backend-engineer · Size: M · Depends on: T-112, T-176
- Files: `lib/services/dataExport.service.ts`, `app/api/firm-admin/exports/**`, `tests/lic/unit/data-export.test.ts`
- Acceptance:
  - Export works in both editions and in read-only (Q11, US-008).
  - The manifest counts equal the DB counts per collection. One export runs per firm at a time. Links expire after 7 days.
  - The zip contains no other firm's data (tenancy test).

### Web R2 (parallel with backend R2-B/C; builds against the L4 contract)

#### T-190 Edition-aware pages and owner administration
- Owner: frontend-engineer · Size: L · Depends on: T-130; integrates with T-170, T-174, T-177
- Files: `app/page.tsx`, `app/dashboard/page.tsx`, `app/home/page.tsx`, `app/register/page.tsx`, `components/dashboards/owner-dashboard.tsx`, `components/owner/**`
- Acceptance:
  - A single-firm build has no master-admin dashboard, firm/SC sign-up, pricing, homepage marketing, subscription, plan or expiry UI (PRD section 7, US-014).
  - The owner dashboard has the firm-admin views plus Administration: firm admins, users and permissions, branding, integrations with Test buttons, Tally collections and Inquiries.
  - There is no control for modules or limits anywhere (US-014).

#### T-191 Setup wizard, license page, License-problem page, recovery page
- Owner: frontend-engineer · Size: L · Depends on: T-130; integrates with T-173, T-175
- Files: `app/setup/**`, `app/license/**`, `app/license-problem/**`, `app/recover/**`, `components/license/**`
- Acceptance:
  - The 7 wizard steps follow US-013 with plain-language errors for each `LICENSE_INVALID` reason. Integrations can be skipped with "Setup needed" shown.
  - The license page is read-only and lists modules, limits with usage, domain, updates-until (with an info note when it has passed), key id and version. It has a paste-new-key form (US-014, US-016, US-018).
  - The License-problem page shows the reason code and Founder contact, plus a paste form for the owner (US-015).
  - The recovery page redeems a token (Q10).

#### T-192 License issuer UI (SaaS master admin)
- Owner: frontend-engineer · Size: M · Depends on: T-134; integrates with T-172
- Files: `components/master-admin/licenses/**`, `components/dashboards/master-admin-dashboard.tsx` (tab mount only)
- Acceptance:
  - The issuer form has every US-012 field, applies dependency rules, shows a summary before confirm, and offers download and copy.
  - The register shows v1, v2… history, re-issue (with a reduction warning), revoke and recovery token (US-012, US-016).
  - Only rendered in the SaaS build.

#### T-193 Branding, login branding, legal pages, data-export UI
- Owner: frontend-engineer · Size: M · Depends on: T-190; integrates with T-175, T-179
- Files: `components/login-form.tsx`, `components/legal-page.tsx`, `app/layout.tsx`, `app/{privacy,privacy-policy,terms,terms-of-service,support}/**`, `components/data-export/**`, `lib/export-service-requests.ts`, `lib/export-stock.ts`, `lib/export-transport-challans.ts` (title strings only; coordinate with backend)
- Acceptance:
  - In single-firm, the header, login, page title, Excel titles and legal pages show the firm's name and logo. "Powered by SmartCare" is hidden only when `whiteLabel` (Q9).
  - SaaS is visually unchanged.
  - The export button (owner, and firm admin in both editions) shows progress and the download link (Q11).

### Verification and ops R2

#### T-186 License key ceremony
- Owner: devops-engineer with the Founder · Size: S · Depends on: T-171
- Files: `scripts/lic/gen-keypair.ts`, `docs/runbooks/license-keys.md`
- Acceptance:
  - The Founder generates the production Ed25519 key pair on his own machine. The private key goes only to the SaaS server env (or a mode-600 file) plus an offline backup. The public key and `kid` are handed to backend for `trusted-keys.ts` (a one-line PR).
  - The rotation procedure is written down.
  - D4 (Mongo port closed, secrets rotated) is confirmed before the first key is issued.

#### T-205 QA: single-firm, license and wizard suite
- Owner: qa-engineer · Size: L · Depends on: T-170..T-179, T-190..T-193
- Files: `tests/lic/e2e/single-firm/**`, `tests/lic/parity/edition-saas-unchanged.test.ts`, `docs/QA_REPORT_LIC_R2.md`
- Acceptance:
  - Automated test for every US-015 case.
  - DB-flip tamper test: set every module flag, limit and expiry in the DB of a single-firm install and expect no change (PRD NFR).
  - Route 404 matrix by edition. Setup-code takeover attempt refused. Wizard cannot be re-run. Recovery token cases.
  - Owner can do everything in US-014 "can" and nothing in "cannot".
  - SSL variable compatibility. SaaS parity suite still green.

#### T-187 R2 SaaS deploy runbook
- Owner: devops-engineer · Size: S · Depends on: T-205
- Files: `docs/runbooks/LIC-R2.md`
- Acceptance:
  - Deploying R2 to smarttcare.com needs no env change (storage fallback). Optional new env vars are `LICENSE_SIGNING_KEY` and `SMARTCARE_INSTANCE_CERT`.
  - Post-deploy checks: uploads, PDFs, on-site photo validation, WhatsApp, issuer reachable only by MA.

---

## R3: Mobile connect, install package, update flow

### Wave R3-A

#### T-210 Company-code directory and connect QR
- Owner: backend-engineer · Size: S · Depends on: T-172, T-175
- Files: `app/api/directory/[code]/route.ts`, `app/api/firm-admin/connect-qr/route.ts`, `lib/services/directory.service.ts`, `tests/lic/unit/directory.test.ts`
- Acceptance:
  - L3 and L4 shapes. Rate-limited per IP. Unknown and inactive codes return the same 404.
  - Issuer writes and updates directory entries.
  - The QR text carries the server origin (US-020, Q7).

#### T-211 Boot migration runner and version metadata
- Owner: backend-engineer · Size: M · Depends on: T-171
- Files: `lib/migrations/**`, `lib/version.ts`, `instrumentation.ts`, `tests/lic/unit/migrations.test.ts`
- Acceptance:
  - Ordered, idempotent, additive migrations recorded in `schemaMigrations` and run under a lock before serving. A failure stops boot with a clear log.
  - `/api/health` and the license page report `version` and `featureLine` (US-017).

#### T-212 SaaS → lifetime export and import scripts
- Owner: backend-engineer · Size: M · Depends on: T-179, T-176
- Files: `scripts/lic/export-firm.ts`, `scripts/lic/import-firm.ts`, `lib/services/firmTransfer.service.ts`, `tests/lic/unit/firm-transfer.test.ts`
- Acceptance:
  - Follows P2.14. After import, per-collection counts equal the export manifest. Storage URLs are rewritten. Customers must reset their password. SC accounts are not copied.
  - The export is read-only on SaaS (US-019).

#### T-220 Flutter: connect to your company (QR, code, URL), certificate check, switch company
- Owner: mobile-engineer · Size: L · Depends on: T-175 (`/api/instance`), T-210
- Files: `smart_care_flutter/lib/core/{instance_cert,server_connect}.dart`, `auth/connect_screen.dart`, `auth/login_screen.dart`, `core/api_client.dart`, `core/session.dart`, `core/whatsapp.dart`, `dashboard/shared/profile_screen.dart`, `pubspec.yaml`, tests under `smart_care_flutter/test/`
- Acceptance:
  - With nothing entered the app uses SaaS, and old versions are unaffected.
  - QR, code and URL routes all verify the instance certificate (signature, `typ`, https, host in `domains`) before showing the firm-branded login. An invalid certificate or TLS error stops with a clear message.
  - The server is remembered and re-verified offline. "Switch company" signs out and wipes the queue and caches.
  - Release builds accept only verified servers; the debug override is kept.
  - The track link uses the connected server's `publicUrl`.
  - No plan or purchase UI (US-020).

#### T-221 Flutter: single-firm UI rules
- Owner: mobile-engineer · Size: S · Depends on: T-140, T-170
- Files: `smart_care_flutter/lib/dashboard/dashboard_shell.dart`, `public/register_screen.dart`, `dashboard/customer/new_prerma_screen.dart`
- Acceptance:
  - In single-firm: the owner gets the firm-admin shell, the register screen offers only customer sign-up (if M2), the pre-RMA firm picker is hidden, and the firm's branding is used (PRD section 7).

#### T-225 Web: mobile-connect QR page and `/connect` landing page
- Owner: frontend-engineer · Size: S · Depends on: T-210
- Files: `components/owner/connect-mobile.tsx`, `app/connect/page.tsx`
- Acceptance:
  - Owner and firm admin see the QR and directory code.
  - A phone camera opening `/connect` sees "Open the SmartCare app and scan this code" (US-020).

#### T-230 Docker package, compose, `smartcare` CLI
- Owner: devops-engineer · Size: L · Depends on: T-185
- Files: `Dockerfile`, `docker/**` (compose, Caddyfile, `smartcare` script), `next.config.mjs` (`output: 'standalone'`)
- Acceptance:
  - The image contains no `.ts` sources, tests or source maps (verified by listing the image).
  - `canvas` PDFs render inside the image.
  - Compose runs app, Mongo replica set, MinIO and Caddy with HTTPS.
  - `smartcare install` generates every secret, starts the stack and prints the URL plus setup code. `backup`, `restore`, `status` and `logs` work.
  - A clean 2 vCPU / 4 GB VM reaches the wizard in under 30 minutes of Founder time (PRD goal).

### Wave R3-B

#### T-231 Upgrade flow and release pipeline
- Owner: devops-engineer · Size: M · Depends on: T-230, T-211
- Files: `docker/smartcare` (upgrade subcommand), `.github/workflows/release.yml`
- Acceptance:
  - `smartcare upgrade` checks license coverage (`featureLineDate <= updatesUntil`; security patch builds on a covered line always pass), takes an automatic backup, swaps the image, waits for health, and on failure restores the backup and the old image (US-017, US-018).
  - The release workflow produces a tarball, SHA-256 and image labels, and fails if the test key is present.

#### T-232 Install and operations guides
- Owner: devops-engineer · Size: M · Depends on: T-230, T-177
- Files: `docs/install/**`
- Acceptance:
  - Covers: a self-hosted install, the Founder-hosted recipe (one compose project per firm, separate DB, bucket and credentials), and DNS/TLS.
  - A WhatsApp guide with every template body and its variables, SMTP setup, backups and restore, and upgrades (US-013, US-017).

#### T-235 QA: end-to-end lifetime go-live rehearsal
- Owner: qa-engineer · Size: L · Depends on: T-210..T-232
- Files: `tests/lic/e2e/install/**`, `docs/QA_REPORT_LIC_R3.md`
- Acceptance:
  - On a clean VM: install from the package → wizard → owner → mobile connect by QR, code and URL (iOS and Android) → add-on key applied → upgrade with backup → forced failed upgrade rolls back → an uncovered feature line is refused → SaaS→lifetime import counts match (US-013, US-016, US-017, US-018, US-019, US-020).
  - Old store app against SaaS still works.

#### T-236 Founder: first lifetime deal
- Owner: Founder · Depends on: T-235, T-186
- Acceptance: the license is issued with the hosting choice and directory code; D6 and D7 are decided; the install is completed (US-012, US-013).

---

## Parallel-safety check (same wave = no shared files)

| Wave | Tasks running together | Shared files? |
|---|---|---|
| R1-A | T-110, T-130, T-140, T-160 | none |
| R1-B | T-111, T-131, T-132, T-134, T-135, T-141, T-142 | none (T-131/T-132/T-134/T-135 have disjoint component files; T-141 and T-142 disjoint Flutter dirs) |
| R1-C | T-112, T-113, T-114, T-115 (+ web/mobile from R1-B still running) | none (`app/api/me/entitlements` vs `app/api/me/usage`; `master-admin/{plans,firms/[id]/entitlements,audit,firms/route.ts}` vs `master-admin/limit-alerts`) |
| R1-D | T-116, T-117, T-118, T-119, T-133 | none (`serviceRequest.service.ts` and `employee.service.ts` were released by T-115 before T-117 and T-119 start; T-116 has `login.service.ts` and `firm.service.ts` alone) |
| R2-A | T-171, T-176, T-185 | none |
| R2-B | T-170 and T-172 first; then T-173, T-174, T-177 (need T-170); T-190, T-191, T-192 throughout | none (`lib/license/issuer.ts` vs `install.ts`; `login.service.ts` only in T-174; `loginOtp.service.ts` only in T-177) |
| R2-C | T-175, T-178, T-179, T-193, T-186 | none (`lib/branding.ts` created in T-176, only imported later; `pdf-utils.ts` released by T-176 before T-178) |
| R3-A | T-210, T-211, T-212, T-220, T-221, T-225, T-230 | none |
| R3-B | T-231, T-232, T-235 | none |

Sequenced on purpose (same file, different tasks): `lib/handlers/api-handler.ts` (T-112 → T-170); `lib/entitlements/resolver.ts` (T-111 → T-173); `serviceRequest.service.ts` (T-115 → T-117); `employee.service.ts` (T-115 → T-119); `upload.service.ts` and `pdf-utils.ts` (T-115 → T-176 → T-178); `onSiteRequest.service.ts` (T-117 → T-176); `notification-events.ts` (T-117 → T-178); `firm-admin-dashboard.tsx` (T-131 → T-133); `master-admin-dashboard.tsx` (T-134 → T-192); `instrumentation.ts` (T-171 → T-211); `login.service.ts` (T-116 → T-174); Flutter `core/api_client.dart`/`session.dart` (T-140 → T-220); `docker/smartcare` (T-230 → T-231); `next.config.mjs` (T-185 → T-230).

---

## Traceability: PRD user stories → design → tasks

| Story | Design (ARCHITECTURE Part 2 / API.md) | Tasks |
|---|---|---|
| US-001 module on/off per firm, 60 s, 403 code, data kept | P2.1, P2.2.4, P2.3, L1, L2 | T-110, T-111, T-112, T-114, T-117, T-131, T-132, T-134, T-141, T-150 |
| US-002 off modules absent / explained; no plan wording on mobile | P2.3.6, P2.3.7, P2.3.8 | T-130, T-131, T-132, T-133, T-141, T-151 |
| US-003 dependencies enforced | P2.1.2, P2.1.3, L2 (422) | T-110, T-114, T-134, T-150 |
| US-004 firm at a glance | L2 firm list + entitlements GET | T-114, T-115, T-134 |
| US-005 templates + overrides | P2.2.1, L2 plans | T-114, T-134 |
| US-006 limits per firm | P2.5, L2 | T-114, T-115, T-133, T-134 |
| US-007 limit hit message, banners, monthly reset, concurrency | P2.5.2, P2.5.3 | T-115, T-131, T-141, T-150 |
| US-008 grace → read-only → blocked; no user mutation | P2.6, L2 access | T-111, T-112, T-116, T-118, T-131, T-134, T-141, T-150 |
| US-009 existing firms unchanged (Legacy), rollback, old apps | P2.2.3, P2.8 | T-111, T-120, T-150, T-151, T-161, T-162 |
| US-010 permissions inside enabled modules | P2.4 | T-110, T-119, T-135, T-141, T-150 |
| US-011 audit log | P2.7, L2 audit, L1 plan history | T-114, T-116, T-133, T-134, T-172 |
| US-012 issue license | P2.10.1, P2.10.2, P2.10.6, L3 | T-171, T-172, T-186, T-192 |
| US-013 guided setup | P2.11.2-P2.11.5, L4 setup | T-175, T-176, T-177, T-191, T-230, T-232 |
| US-014 master login: users/roles/settings, not features | P2.9.3, L4 owner | T-170, T-174, T-190, T-205 |
| US-015 bad license fails safely | P2.10.3-P2.10.5 | T-171, T-173, T-191, T-205 |
| US-016 add-on keys | P2.10.3, P2.10.6, L3 reissue, L4 `POST /api/license` | T-172, T-173, T-191, T-192 |
| US-017 updates, backups, rollback | P2.13.2 | T-211, T-230, T-231, T-232 |
| US-018 keeps running after updates period | P2.13.4, P2.10.5 | T-173, T-191, T-231 |
| US-019 SaaS → lifetime migration | P2.14, P2.11.6 | T-179, T-212, T-235 |
| US-020 mobile connect, module-aware app | P2.12, P2.3.7 | T-140, T-141, T-210, T-220, T-221, T-225 |

## Traceability: Founder decisions (DECISIONS.md 2026-12-10) → design

| Decision | Where honoured |
|---|---|
| One codebase, two editions; every feature switchable per firm | P2.0, P2.1, P2.9.1 |
| Lifetime on firm's server or Founder-hosted | P2.13.1 (compose per firm; separate DB/bucket for hosted) |
| Compiled package + signed key locking features and domain; only Founder issues | P2.10, P2.13.1, P2.13.3 |
| Lifetime master login: users/roles/settings only; add-ons via new key | P2.9.3, P2.10.3, L4 |
| Same store app + company code / QR | P2.12, T-220 |
| Templates + per-firm overrides; manual renewals | P2.2, P2.6.2 (`PUT …/access`, no online payment) |
| R1 → R2 → R3 order | this plan |
| Q1-Q3, Q6-Q14 defaults | Q1/Q2 P2.2.1 + P2.8; Q3 P2.5; Q6 P2.10.8; Q7 P2.12; Q8 P2.14; Q9 P2.9.2; Q10 P2.10.7; Q11 P2.11.6; Q12 P2.13.1; Q13 P2.9.3; Q14 P2.5 (customers never counted) |
| 5-day grace → 30-day read-only → blocked; never change users' status | P2.6, T-116 grep test |
| Updates 12 months then AMC; security fixes always; keeps running | P2.13.4 |
| Lifetime WhatsApp = firm's own number; Founder's as paid option | P2.11.3 (paid option: Founder-hosted in MVP, D6) |
| No required phone-home | P2.10.3 (offline verify), P2.10.8 (optional, never locks) |
| Master-password override only for the firm's master login; no Founder backdoor | P2.9.3, P2.15-5 |
| Service centers: separate accounts per server, free (no plans) | P2.3.5, P2.9.2 |
| Existing firms on Legacy with everything on | P2.2.3, P2.8 |

## Data migration step and rollback (summary)

- **Migration (R1):** T-120 `migrate-r1-legacy` puts every existing firm on `legacy-basic` or `legacy-advanced` (all modules on; M18 as today; RMA 100/200; employees per D1; grace 5 + read-only 30 per D3). It seeds this month's RMA counter from real data and records past mass deactivations. It **never writes to `users`**. The lazy Legacy default means behaviour is identical even before it runs.
- **Proof of no change:** T-150 guard parity + unchanged existing suites + UI tab parity + T-120 `--compare` on a production dump + 7 days of shadow mode with zero would-deny lines for Legacy firms (other than the listed intentional differences, ARCHITECTURE P2.8.4).
- **Rollback:** per firm "Reset to Legacy" (one action, audited); kill switch `ENTITLEMENTS_ENFORCEMENT=off`; full rollback = redeploy the previous build (all new data is additive; `enableWhatsApp`, `subscriptionTier`, `monthlyRequestCount` are mirrored so old code keeps working).
- **R2/R3** are additive for SaaS (no data migration). Lifetime installs use boot migrations with an automatic pre-upgrade backup (T-211, T-231).
