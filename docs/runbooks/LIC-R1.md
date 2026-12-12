# Runbook: LIC Release 1 rollout (modular features, plans, Legacy migration)

Status: DRAFT for Founder review. Covers PLAN T-161, ARCHITECTURE P2.8 and the "Data migration step and rollback" summary in PLAN.

Production is the Founder's VPS behind Cloudflare. The exact deploy command is not known to the author of this runbook, so every deploy step uses the placeholder `<FOUNDER: deploy command>`. Nothing in this document has been run against production.

Rules for the whole rollout:
- Do each step in order. Each production step has a sign-off box; do not start the step until the box is ticked and dated.
- `migrate-r1-legacy` never writes to `users`. It is idempotent; a second run changes nothing.
- All new data is additive, so the previous build keeps working at any point (see Rollback).
- Use placeholders below: `<PROD_URI>` (connection string), `<PROD_DB>` (database name). Do not paste real credentials into tickets, logs or this file.

## The two enforcement switches

| Variable | Values (default) | What it governs |
|---|---|---|
| `LIMITS_ENFORCEMENT` | `on` / `shadow` / `off` (default `on`) | All plan limits plus expiry grace, read-only and blocked states. This is exactly how production behaves today. Keep it `on`. |
| `ENTITLEMENTS_ENFORCEMENT` | `shadow` / `on` / `off` (default `shadow`) | Only feature-module gating (which modules a firm may use). This is the switch that goes `shadow` to `on` after the 7-day review. |

An unset or unknown value gets the default shown. `shadow` logs what would be refused and refuses nothing.

## Step 0. Before you start (no production access needed)

- [ ] **Founder pre-step:** save the real provider contact (name, email, phone) in master-admin Settings, Provider. Until it is saved, firms see "Contact your provider" with no details.
- [ ] **Pre-deploy check:** run `lic:usage-report` (Step 3 command) against a copy of production and look for any firm whose `subscriptionExpiryDate` is not a valid date. Those firms are treated as "no expiry" and a line is logged. Fix or accept each one.
- [ ] **Test note** (for rehearsals and CI): run vitest with `--no-file-parallelism` and a SHORT, unique `WS_TEST_MONGODB_DB` ending in `_test`. The backfill test builds a scratch database name from it, and the name must stay under MongoDB's length limit.

- [ ] R1 branch merged to master with green CI (lint/tsc are report-only; vitest incl. tests/lic route-coverage, next build and flutter checks must be green).
- [ ] Founder decisions D1, D2, D3, D5 recorded in docs/DECISIONS.md (PLAN T-162). Known question T-105: is anything calling the monthly reset cron today?
- [ ] Release note lists the intentional differences (ARCHITECTURE P2.8.4), shown in Step 7.
- [ ] Do a full dry rehearsal on a copy of production data (restore the Step 1 dump into a throwaway local database, run Steps 3-6 against it, review the output).

## Step 1. Backup

- [ ] Founder sign-off to proceed: ____________  date: ________

```
mongodump --uri "<PROD_URI>" --db <PROD_DB> --gzip --archive=smartcare-pre-lic-r1-$(date +%Y%m%d-%H%M).gz
```

- Repeat for the Tally database if it is separate (`MONGODB_TALLY_DB`).
- Store the archive off the VPS. Check it restores: `mongorestore --gzip --archive=<file> --nsFrom ... --nsTo ...` into a scratch database.
- Note the currently deployed build (git commit or image tag) here: `____________` (needed for rollback).

## Step 2. Deploy in shadow mode

- [ ] Founder sign-off to deploy: ____________  date: ________

1. Set in the production environment: `LIMITS_ENFORCEMENT=on`, `ENTITLEMENTS_ENFORCEMENT=shadow`, `SMARTCARE_EDITION=saas`, `BUSINESS_TIMEZONE=Asia/Kolkata` (see `.env.example`). Module gating in shadow only logs; limits and expiry keep working exactly as today.
2. Deploy: `<FOUNDER: deploy command>`
3. Smoke test: log in as master admin, firm admin and an employee; open a service request; confirm `GET /api/me/entitlements` returns data for a firm that has not been migrated yet (lazy Legacy default means behaviour is unchanged even before migration).
4. Confirm the logs show startup without errors, and the `[entitlements]` lines below are being written. Log location: `<FOUNDER: where the app logs go (pm2 / docker / journald)>`.

## Step 3. Usage report (before)

- [ ] Founder sign-off: ____________  date: ________

Read-only. Run from a checkout of the deployed commit, with network access to the database:

```
MONGODB_URI="<PROD_URI>" npm run lic:usage-report -- --db <PROD_DB> --out reports/usage-before
```

It asks you to type the database name to confirm (or pass `--yes`). It writes `reports/usage-before.json` and `.csv`. Keep both; do not commit them (they contain firm data). Send the CSV to the Founder (decision T-162).

## Step 4. Migration dry run, then execute

- [ ] Founder sign-off for the dry run: ____________  date: ________

Dry run is the default and writes nothing:

```
MONGODB_URI="<PROD_URI>" npm run lic:migrate-r1 -- --db <PROD_DB> --out reports/migrate-dry-run.json
```

Review the report with the Founder: every distributor firm gets its Legacy plan by tier; service-center organisations are skipped; this month's request counter is seeded from real data; past mass deactivations are only recorded (`firms.legacyExpiryDeactivation`), nobody is reactivated.

- [ ] Founder sign-off to EXECUTE (writes to production): ____________  date: ________

```
MONGODB_URI="<PROD_URI>" npm run lic:migrate-r1 -- --db <PROD_DB> --execute
```

Type the database name when asked. Re-running is safe and reports "already migrated".

## Step 5. Usage report (after) and compare

- [ ] Founder sign-off: ____________  date: ________

```
MONGODB_URI="<PROD_URI>" npm run lic:usage-report -- --db <PROD_DB> --out reports/usage-after
npm run lic:usage-report -- --compare reports/usage-before.json reports/usage-after.json --out reports/usage-diff
```

`--compare` exits 1 when anything differs. Expected differences are limited to: plan fields now present, and the monthly request count corrected to the real count (P2.8.4 item 2). Any difference in visible modules per role or in other counts is a stop: do not continue; use Rollback and report.

## Step 6. Shadow review: 7 days

- [ ] Founder sign-off to start the 7-day window: ____________  date: ________  (window ends: ________)

Each day, search the application logs for these markers:

```
grep "\[entitlements\] would-deny" <app log>
grep "\[entitlements\] would-skip" <app log>
grep "\[entitlements\] error where=" <app log>
grep "\[entitlements\] unmapped route" <app log>
```

- `error where=` means the entitlement code failed and the request was allowed anyway (fail-open). Investigate every one.
- `unmapped route` means an API route is missing from the module table. Investigate every one.

`would-deny` line format: `code=<CODE> firm=<id> route=<route> method=<M> role=<role>`. Group by code and firm.

Rule: zero `would-deny` lines for firms on a Legacy plan, except the intended differences below. `would-skip` lines are side effects (for example a WhatsApp or PDF action) that enforcement would skip silently; review them the same way.

Expected exceptions (ARCHITECTURE P2.8.4; the Founder must confirm D1-D3):
1. Web "Add employee" for Basic firms blocks at 2, matching the API, instead of 1.
2. Monthly RMA count is the real count, so firms blocked by a stale counter are unblocked (depends on whether the reset cron ever ran, T-105).
3. Expired firms get 30 days read-only after the 5-day grace instead of an immediate block (Legacy template `readOnlyDays: 30`; set 0 to keep the old rule).
4. Service-center organisations no longer expire.
5. Expiry is measured to the end of the expiry day in IST.
6. Android firm admins no longer see the Transactions tab or plan/expiry cards.
7. Firms with M15 on and no Tally collections see a "not connected" notice instead of an error tab.

Anything else: investigate before going on. Fix forward on a new build, or Reset to Legacy for the affected firm. Do not enforce while unexplained lines exist. If a fix needs a redeploy, restart the 7-day window.

Day log:

| Day | Date | would-deny (unexpected) | would-skip (unexpected) | Notes |
|---|---|---|---|---|
| 1 | | | | |
| 2 | | | | |
| 3 | | | | |
| 4 | | | | |
| 5 | | | | |
| 6 | | | | |
| 7 | | | | |

## Step 7. Turn enforcement on

- [ ] Release note with the P2.8.4 list approved by the Founder: ____________
- [ ] Founder sign-off to enforce: ____________  date: ________

1. Set `ENTITLEMENTS_ENFORCEMENT=on` in the production environment (leave `LIMITS_ENFORCEMENT=on`).
2. Restart the process: `<FOUNDER: restart/redeploy command>`
3. Smoke test as in Step 2.3. Watch error rates and support messages for the first day. Customers must not see blocked screens; if they do, use the kill switch below.

## Rollback options (cheapest first)

| Situation | Action | Notes |
|---|---|---|
| Module gating is refusing something it should not | Soft option: set `ENTITLEMENTS_ENFORCEMENT=off` alone and restart (`<FOUNDER: restart command>`) | Keeps limits and expiry lockout as today. Use `shadow` instead to keep logging. |
| Emergency: everything new must stop | Kill switch: set BOTH `ENTITLEMENTS_ENFORCEMENT=off` and `LIMITS_ENFORCEMENT=off`, then restart | Also removes today's caps (employee and request limits) and the expiry lockout. Emergencies only; restore `LIMITS_ENFORCEMENT=on` as soon as possible. |
| One firm has the wrong plan or overrides | Master admin: firm plan panel, "Reset to Legacy" (API: `POST /api/master-admin/firms/[id]/entitlements/apply-template` with `{ templateKey: "legacy-...", clearOverrides: true }`) | One audited action per firm. |
| The release itself must go | Redeploy the build noted in Step 1: `<FOUNDER: deploy command for previous build>` | New data is additive and ignored by old code. `enableWhatsApp`, `subscriptionTier` and `monthlyRequestCount` are mirrored, so the old build works. Caveat: old code deactivates users at login for firms past the 5-day grace, so re-enable R1 rather than running the old build for long. |
| Data damage (not expected; the migration never writes `users`) | Restore from the Step 1 dump into a scratch database first, compare, then restore only what is needed | Founder decision required. |

## Open items for the Founder

- Exact deploy and restart commands, and where the production logs live.
- Whether the monthly reset cron has ever run in production (T-105).
- Cloudflare: no change expected for R1 (no new public paths), but confirm that `/api/me/*` and `/api/meta/*` are not blocked by any existing rule.
