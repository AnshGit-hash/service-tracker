# Runbook: LIC Release 1 rollout (SUPERSEDED)

**Superseded by [`GO-LIVE.md`](GO-LIVE.md).** Do not follow steps from this file. The Founder said "update the go-live steps to cover all three releases": Releases 1, 2 and 3 (PRs #75, #76, #77) went live together on 17 December 2026 (the top of `GO-LIVE.md` says which version runs). `GO-LIVE.md` is the only place that holds the steps, commands, rollback and sign-offs. They are not repeated here, so they cannot drift apart.

Other documents (PLAN T-161, TASKS T-161 and GATE-R1-DEPLOY, STATUS) point at this file by name. Read them as pointing at `GO-LIVE.md`.

## Where the old content went

| Old step or section in this file | Now |
|---|---|
| The two enforcement switches (`LIMITS_ENFORCEMENT`, `ENTITLEMENTS_ENFORCEMENT`) | `GO-LIVE.md` Appendix 3 (all variables, defaults, build or run time) |
| Step 0, provider contact before deploy | **Corrected.** The contact screen is new in this build, so it can only be saved after the deploy: `GO-LIVE.md` Part F. It is in the master admin "Plans" tab, card "Support contact shown to firms" (the old text said "Settings, Provider") |
| Step 0, usage report on a copy to find bad expiry dates | `GO-LIVE.md` A4a and Part B. **Corrected.** Before the fix PR the report stops with "Invalid time value" on the first bad date; A4a has a read-only check instead |
| Step 1, backup (`mongorestore ... --nsFrom ... --nsTo`) | `GO-LIVE.md` Part C. **Corrected.** The old restore command was unfinished; the working form is `sc_restore_copy` (`--nsInclude`, `--nsFrom`, `--nsTo`, scratch name must end `_rehearsal` or `_restoretest`); the address is read inside the program so no password lands in shell history or `ps` |
| Step 2, deploy in shadow mode | `GO-LIVE.md` Part D. Builds in a new folder. The old text did not warn that a build in the live folder can break the running site |
| Step 3, usage report (before) | `GO-LIVE.md` G1 |
| Step 4, migration dry run and execute | `GO-LIVE.md` G3 to G5 |
| Step 5, usage report (after) and compare | `GO-LIVE.md` G6. **Corrected.** The compare shows no difference after a clean migration. The old text said plan fields and the monthly count would differ. They do not appear in the report |
| Step 6, 7-day shadow review and the day log | `GO-LIVE.md` Part H |
| The seven expected exceptions (P2.8.4) | `GO-LIVE.md` section 5, and `ARCHITECTURE.md` P2.8.4. Item 6 (Android hides the Transactions tab) is a store-app change and is not part of the server deploy |
| Step 7, turn enforcement on | `GO-LIVE.md` Part I |
| Rollback options | `GO-LIVE.md` Part J |
| Open items (deploy and restart commands, log location, T-105 cron question, Cloudflare) | `GO-LIVE.md` section 3 (the values and the helper file) and A7. The cron question no longer matters: the route is now a no-op (`app/api/cron/reset-monthly-counts/route.ts`) |

## Developer notes kept from this file (not for the Founder)

- Test note for rehearsals and CI: run vitest with `--no-file-parallelism` and a SHORT, unique `WS_TEST_MONGODB_DB` ending in `_test`. The backfill test builds a scratch database name from it, and the name must stay under MongoDB's length limit.
- The Release 1 merge checklist (green CI incl. `tests/lic` route coverage, `next build`, flutter checks; Founder decisions D1, D2, D3, D5 in `docs/DECISIONS.md`) was met when #75 merged.
