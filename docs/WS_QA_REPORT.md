# WS QA report: serial purchase-date anchor (T-109)

Branch `feature/serial-purchase-anchor`, local only. Date of run: 2026-10-11. Nothing was committed or pushed. Product code was not touched.

**Verdict: PASS WITH ISSUES.** No blocker. Every PRD rule that was exercised (R15-R20, examples 15-25 incl. 16a, D13-D17) behaves as specified in modes on, shadow and off. Four minor findings, none of which corrupts data.

## Environment and commands

| What | Command / detail | Result |
|---|---|---|
| Replica set | `MONGO_RS_DBPATH=<scratchpad>/mongo-rs scripts/dev/start-test-replset.sh start` (27018) | up |
| Server tests | `npm test` | 7 files, 91 passed |
| Typecheck | `npx tsc --noEmit \| grep -c "error TS"` | 13 (baseline) |
| Flutter tests | `flutter test` in `smart_care_flutter/` | 621 passed |
| Flutter analyze | `flutter analyze` | 1 warning, pre-existing file not in the diff (`integration_test/batch2_retest_test.dart:9` unused import) |
| Black-box API run | `source tests/ws-e2e/env.sh; node tests/ws-e2e/api-e2e.mjs on\|shadow\|off` | on 72/76 (4 findings below), shadow 63/63, off 39/39 |
| On-site API run | `node tests/ws-e2e/onsite-e2e.mjs on\|shadow\|off` | on 14/14, shadow 9/9, off (functional checks pass) |
| Backfill | `npx tsx scripts/backfill-serial-anchors.ts ...` | see section 4 |

Black-box setup: `next dev -p 3300` with the canvas/minio stub preload and the fake object store (both from the scratchpad), database `ws_qa_test` on 27018, real logins (bcrypt users seeded by `tests/ws-e2e/seed.mjs`), firm mode switched per run through `firms.serialAnchorMode`. Re-run: start the replset, `source tests/ws-e2e/env.sh`, start `node <scratchpad>/fake-s3.js`, then `NODE_OPTIONS="--require <scratchpad>/stub-canvas.js" npx next dev -p 3300`, then the node scripts above (each reseeds the database). Delete the `AGENTS.md`/`CLAUDE.md` that `next dev` writes.

## Acceptance table

| Area | Case | Mode on | Shadow | Off |
|---|---|---|---|---|
| R15 | RMA create, new real serial, no date: 400 `PURCHASE_DATE_REQUIRED`, nothing saved (no job, no anchor) | PASS | accepted, anchor written | accepted, nothing written |
| R15 | Multi-item request with one missing date: whole request refused, the good item not saved | PASS | n/a | n/a |
| R15 | Invalid / future / pre-2000 / garbage date: 400 `PURCHASE_DATE_INVALID` | PASS (but see WS-BUG-002) | lenient | untouched |
| R15 | Placeholders (`NO SN`, `no sn`, `N/A`, `000`, `--`, `NA`, `ab`) need no date, no anchor, each job keeps its own date | PASS | PASS | PASS |
| R16 / ex 16 | Second visit (other customer, other date): stored = anchor, typed date kept in `typedPurchaseDate`, source `anchor` | PASS | typed kept, `anchorCheck` recorded, nothing locked | typed kept |
| R16 | Old client sends no date for a known serial (lower-case, trailing space): accepted, anchored date | PASS | | |
| R16 | RMA edit with another date or empty date on anchored item: ignored | PASS | | |
| ex 16a / D16 | Same-job fix on the serial's only open job moves the anchor, audit row `edited_at_source`, no reason | PASS | | |
| ex 16a | After a second job exists the fix is refused | PASS | | |
| closed jobs | Edit of a closed only-job cannot rewrite its date | PASS (but view lies, WS-BUG-001) | | |
| ex 17/18 | Same-day replacement: B inherits A, C inherits via B, label "Inherited from serial A via B", chain returned | PASS | link written, jobs keep typed date | nothing written |
| ex 17 | New RMA for the replacement unit (other customer, other date) uses the inherited date, source `inherited` | PASS | | |
| D13 | Loop (A replaced by its own descendant) refused silently, job saves | PASS | | |
| ex 21 | Correction by firm admin: chain A,B,C all follow; open job gets new date + log line; closed job keeps old date; audit row has who, when, before, after, reason | PASS | PASS | 409 `ANCHOR_MODE_OFF` |
| ex 21 | Employee 403, anonymous 401, employee without module 403, other firm's admin 404 | PASS | PASS | |
| ex 21 | `CORRECT_ROOT_SERIAL` on a replacement (with `rootSerial`), reason 9 / 301 chars / padded whitespace `REASON_REQUIRED`, future and 1999 date `DATE_INVALID`, `PLACEHOLDER_SERIAL`, unknown `ANCHOR_NOT_FOUND`, object serial and 100k-char serial not a 500 | PASS | PASS | |
| ex 21 | `VERSION_CONFLICT` with stale `expectedVersion`; two simultaneous corrections on the same version: exactly one 200 and one 409 | PASS (API) | | |
| ex 25 / R17 | R replaces A (customer X), then B (customer Y): R shows B's date, "Inherited from serial B", A unchanged, history `linked,reissued` | PASS | | |
| ex 24 | Undated old root gets a date from the next registration (covered by the 91 server tests; not repeated black-box) | covered | | |
| G4 | Service-centre swap (receive with a different unit) links the new unit; reverse-receive unlinks | PASS | | no link |
| direct bill | Bill starts a new episode dated by the bill (source `direct_sale`) | PASS | | no change |
| on-site | Create needs a date for a real serial; first date anchored; 2nd ticket (other customer, other date) gets the anchored date, typed kept; 3rd ticket with no date accepted | PASS | typed kept + `anchorCheck` | typed kept |
| on-site | PATCH locked (`locked: true`), same-job fix on the only ticket, refused after a second ticket; future date refused; placeholder and no-serial tickets still work | PASS | | |
| on-site | On-site ticket after an RMA for the same serial gets the RMA's date; serial-history carries the anchor (absent in off) | PASS | | PASS |
| isolation | Firm B sees no anchor / lineage / history for firm A's serial; same serial in firm B has its own anchor; firm A's unchanged; cross-firm RMA read 404, ticket patch refused | PASS | | |
| races | 4 parallel first registrations of one serial: one anchor, all jobs get one date | PASS | | |
| off mode | `serialPurchaseAnchors` collection not even created, no extra job fields (`purchaseDateSource`, `anchorKey`), view answers `mode: "off"` with nothing | PASS | | |
| Flutter | 621 tests pass; analyze clean for the diff | PASS | | |

## Browser and simulator

Web (built-in browser, mode on, employee and firm admin, synthetic data):
- Edit RMA modal on a repeat visit: date input is read-only, "Locked" badge, text "First registered on 10 Oct 2026 (job ...). It can't be changed on this job." Employee sees no correction link.
- New RMA modal: typing a known serial in lower case resolves to the locked anchored date; a new serial shows the "Required. This is the first time this serial is registered..." hint and Add Product is refused with no date.
- Firm admin sees "Correct date". Dialog disables Save until the reason is 10+ characters. VERSION_CONFLICT was provoked by correcting the same serial through the API while the dialog was open: the dialog showed "Someone else changed this purchase date a moment ago. The latest date is shown now", reloaded the current value, and a second Save then succeeded ("Purchase date corrected, From 04 Feb 2026 to 01 Feb 2026"). Anchor history shows `created, corrected, corrected`.
- 375px: the dashboard page itself is 970px wide at a 375px viewport with no modal open (scrollWidth 970), so the horizontal overflow pre-exists and was not caused by the new components. The new components use `flex-wrap` and have no fixed widths. The emulated viewport laid out at 970px, so the modal could not be measured at true 375px; treat component fit as unverified in situ.

Flutter (iOS Simulator, iPhone 17 Pro, debug build via `flutter build ios --simulator --debug`, API server set to `http://127.0.0.1:3300` in Server settings before any sign-in): RMA wizard works against the local server. New serial: "Purchase date *" with a `YYYY-MM-DD` field and no "unknown" option. Known serial typed in lower case: field becomes "Purchase date (locked)" with 2026-02-05 and "Locked: First registered on 11 Oct 2026 (job ...). It is used on every visit for this serial." Typing `#` in the password field made the sign-in fail (11 dots for 10 characters), a simulator typing artefact, so the QA employee's password was changed in the test database to one without symbols.

## Backfill (`scripts/backfill-serial-anchors.ts`, synthetic `ws_qa_test`, 33 legacy RMAs, 1 bill, 4 links)

| Step | Result |
|---|---|
| Dry run (`--confirm=ws_qa_test`) | report written (25 registrations, 4 links, 20 anchors: 17 roots, 3 replacements; categories conflicting_dates 3, first_vs_earliest 2, would_change_open_job 4, placeholder 6, undated_chain 2, case_mismatch 1). Hash of every collection before and after is identical, scratch database dropped. |
| `--apply` | 20 anchors, all tagged with the run id; `serviceRequests` content hash unchanged (jobs are not rewritten) |
| Rerun `--apply` (new run id) | still 20 anchors, none retagged: idempotent |
| `--rollback=<id>` | dry: "20 can be rolled back, 0 kept"; with `--apply`: deleted 20, back to 0 anchors |
| Refusals | wrong `--confirm`, missing `--confirm`, `--apply` without `--confirm`: exit 2. Remote host, `localhost.evil.com`, `127.0.0.1:27018@evil.com`, mixed local/remote host list, `mongodb+srv`: all refused with exit 2 |

## Bugs

All minor. None blocks the rollout; WS-BUG-001 and WS-BUG-002 are worth fixing before turning mode on for firms.

**WS-BUG-001 | Minor | Owner: server engineer | `lib/services/serialAnchor.service.ts:1125`**
`getAnchorView` reports `canEditOnThisJob: true` (and `locked: false`) for the only job of a serial even when that job's item is already closed. The same-job fix is correctly refused on save (closed jobs are never rewritten), so the web and Flutter form shows an editable date on a closed job and the edit is silently discarded.
Steps: mode on; create an RMA for serial S with a date; close the item (OTP status update to `closed`); `GET /api/serial-anchors?serial=S&jobKind=rma&jobId=<rma id>`.
Expected: `canEditOnThisJob: false`, `locked: true`, `lockedReason: "anchored"`. Actual: `canEditOnThisJob=true locked=false`.
Evidence: `tests/ws-e2e/api-e2e.mjs on`, check 3.4 (3.3, the server refusal, passes). Same gap applies to a closed on-site ticket (the view takes only job kind and id).

**WS-BUG-002 | Minor | Owner: server engineer | `lib/utils/serial-key.ts:23-27` (`toUtcDay`), used by `parseTypedDate` at `serialAnchor.service.ts:180`**
The typed date is parsed with `new Date(string)`, so a non-ISO or rolled-over date is accepted and permanently becomes the anchor: `2026-02-30` is stored as 2 Mar 2026 and `05/02/2026` is parsed in the server's local timezone and stored as 2026-05-01 (one day off the intended 2 May). Web and Flutter send `YYYY-MM-DD`, so only API clients are exposed, but the date is permanent and locked afterwards.
Steps: mode on; POST an RMA with `purchaseDate: "2026-02-30"` (or `"05/02/2026"`) on a new serial.
Expected: 400 `PURCHASE_DATE_INVALID`. Actual: 201, stored 2026-03-02 / 2026-05-01.
Evidence: `api-e2e.mjs on` checks 1.6-feb30 and 1.6-dd/mm/yyyy. Suggest accepting only `^\d{4}-\d{2}-\d{2}$` plus full ISO datetimes and checking the day round-trips.

**WS-BUG-003 | Minor | Owner: server engineer | `app/api/employee/service-requests/[id]/items/[serialNumber]/status/route.ts:36-69`**
The pre-existing, undocumented `replacementDetails.newSerial` field renames the serial on the RMA after the status update, without registering or linking anything in the anchor store: the old anchor is orphaned and the new serial has none, so its next job is treated as a first registration. No client sends this field (grep of web, mobile and lib), so it is latent.
Steps: PUT `.../items/<serial>/status` with `{status:"in_for_service", details:{}, replacementDetails:{newSerial:"X"}}`.
Expected: rename goes through the anchor logic (or the field is rejected in mode on). Actual: 200, item renamed, `anchor(new)=false`.
Evidence: `api-e2e.mjs on` check 10.7.

**WS-BUG-004 | Minor | Owner: server engineer | `lib/services/serialAnchor.service.ts:1060` (`fmt`, `timeZone: "UTC"`) and `root.firstRegisteredOn` via `dayString`**
The "First registered on <date>" label and `root.firstRegisteredOn` are the UTC calendar day of the registration time. For registrations between 00:00 and 05:30 IST this shows the previous day. Reproduced by setting `firstRegistration.at` to 2026-10-11T20:30:00Z (02:00 IST on 12 Oct): label "First registered on 11 Oct 2026", `firstRegisteredOn: 2026-10-11`. PRD example 15 expects the real (IST) registration date.
Expected: format in `Asia/Kolkata` for the registration timestamp (the purchase date itself is a date-only value and is correct).

### Observations (not bugs)
- `canCorrect` is `false` in mode shadow, while the correct endpoint still works in shadow (it only refuses in off). Harmless; matches the contract text "caller is a firm admin and this serial is a root" only for mode on.
- At 375px the existing dashboard overflows horizontally (see above); not caused by this change.
- The backfill writes its report to `.tmp/anchor-backfill/<runId>` (gitignored); reports contain serials, dates and job codes only.

## Not tested, and why
- Flutter on-site ticket form and on-site detail/warranty screens in the simulator: only the RMA wizard was driven (the simulator's typing is slow and screenshots lag). The on-site rules are covered by the on-site API run and the Flutter unit tests.
- On-site DOA hand-over linking, engineer `assessOnSiteWarranty`: covered by the 91 server tests, not repeated black-box.
- Real 375px layout of the new web components (the emulated viewport kept the page at 970px because of the pre-existing overflow).
- Two physical browser tabs for VERSION_CONFLICT: reproduced with one browser tab plus an API correction, plus a parallel API race (5.11).
- Branch-manager role, expired sessions and slow-network behaviour.

## Process note
During the safety-refusal checks one run of the backfill dry run was pointed at the restored database `st_dryrun_20261010` that lives on the same test replica set (a copy of real data). It was a dry run: the script only reads that database, drops its scratch database and writes a counts-only report. No data was written, the report folder for that run was deleted, and no values from it were read or kept. Recorded here for transparency.

## Files added (QA-owned)
`tests/ws-e2e/env.sh`, `seed.mjs`, `lib.mjs`, `api-e2e.mjs`, `onsite-e2e.mjs`; this report. `tests/ws/**` was not changed.

---

# Re-test after fix round (T-127)

Date: 2026-10-11. Same setup as above (`next dev -p 3300`, `ws_qa_test` on the 27018 replica set, fake object store, canvas stub). Nothing committed; product code untouched. Browser walk used `http://localhost:3300` (not 127.0.0.1: `next dev` blocks HMR for 127.0.0.1).

**Verdict: PASS WITH ISSUES.** All four earlier WS-BUGs and all three WS-CR Majors are fixed and verified black-box. One new minor (React `<p>` in `<p>` warning). No blocker, no Major.

## Commands and results

| What | Command | Result |
|---|---|---|
| Server tests | `npm test` | 9 files, 161 passed |
| Typecheck | `npx tsc --noEmit \| grep -c "error TS"` | 13 (same baseline as before) |
| Flutter | `cd smart_care_flutter && flutter test` / `flutter analyze` | 628 passed; 1 pre-existing warning (`integration_test/batch2_retest_test.dart:9`, file not in the diff) |
| API suite (updated: shadow section 5 now expects 409 `ANCHOR_MODE_NOT_ON`) | `source tests/ws-e2e/env.sh; node tests/ws-e2e/api-e2e.mjs on\|shadow\|off` | on 76/76, shadow 49/49, off 39/39 |
| On-site suite | `node tests/ws-e2e/onsite-e2e.mjs on\|shadow\|off` | 14/14, 9/9, 9/9 |
| New re-test suite | `node tests/ws-e2e/retest-e2e.mjs on\|shadow\|off` | 65/65, 59/59, 29/29 |
| New grandfathering suite (needs the server; runs the real backfill `--apply` on `ws_qa_test`) | `node tests/ws-e2e/grandfather-e2e.mjs` | 32/32 |
| Browser seed (manual walk) | `node tests/ws-e2e/browser-seed.mjs` | seeds mode-on firm with grandfathered root + replacement, closed-item RMA, on-site ticket |

Re-run: start the replica set, `source tests/ws-e2e/env.sh`, `node <scratchpad>/fake-s3.js &`, `NODE_OPTIONS="--require <scratchpad>/stub-canvas.js" npx next dev -p 3300 &`, then the scripts (each reseeds). Delete the `AGENTS.md`/`CLAUDE.md` that `next dev` writes.

## Earlier findings

| ID | Status | Evidence |
|---|---|---|
| WS-BUG-001 closed only-job view offered an edit | FIXED | retest B2: `canEditOnThisJob=false, locked=true, lockedReason=anchored` for a closed item |
| WS-BUG-002 loose date parsing | FIXED | retest C: `2026-02-30`, `2026-02-29`, `05/02/2026`, `2026-2-5`, `20260205`, `0000-00-00` all 400 `PURCHASE_DATE_INVALID` in mode on; `2024-02-29` and an ISO date-time accepted; trailing space accepted (trimmed) |
| WS-BUG-003 `replacementDetails.newSerial` rename skipped the anchor | FIXED | retest E1 (mode on): new serial gets an anchor and inherits 2026-02-05. Shadow/off: rename still unlinked, by design |
| WS-BUG-004 UTC day in labels | FIXED | retest D1: registration at 02:00 IST 12 Oct shows "12 Oct 2026" and `firstRegisteredOn 2026-10-12` |
| WS-CR-001 shadow anchor error fails a save | FIXED | retest A (anchor collection forced to reject every write via `collMod` validator): shadow and off: RMA create 201 with typed date, RMA edit 200, challan receive 200 and committed, `back_from_service` written once, no `newSerialNumber` on the job (WS-CR-007/016). Mode on correctly refuses and saves nothing |
| WS-CR-002 correction in shadow | FIXED | api-e2e shadow 5.3/5.4: 409 `ANCHOR_MODE_NOT_ON`, anchor version/history and open job unchanged; `canCorrect` false; off still 409 `ANCHOR_MODE_OFF` |
| WS-CR-003 / 003m autofill and closed items | FIXED (server, web, Flutter unit) | Server retest B1/B3 mode on: editing a request with a closed item whose form says `inWarranty:false, charge 500` and another date leaves the closed item's flag, charge and date untouched; the open item beside it follows the form. Web (browser): Edit on an RMA whose closed item stored 2026-01-15, out of warranty, Rs 450 shows the anchor date read-only with "The warranty status was not changed; please check it", keeps Out of Warranty and Rs 450 in the list, and after Save the DB still has false / 450 / 2026-01-15. Flutter: widget test `serial_anchor_test.dart:554` (closed item keeps date, flag, charge); not driven in the simulator |
| WS-CR-004 | Not re-verified in the browser (see untested) | |
| WS-CR-005 on-site ticket number burned | FIXED in mode on | retest G1-G3: future date, `2026-02-30` and missing date refused, `counters` value unchanged. In shadow/off a bad calendar date (`2026-02-30`) still takes a number, as before (shadow/off are unchanged by design); a future date is refused without burning in both |
| WS-CR-006 shadow dropped typed dates | FIXED | retest C shadow: 10 odd values (`2026-02-30`, `05/02/2026`, `20260205`, `not-a-date`, 2099...) all save (201) and keep what was typed, with `anchorCheck { invalidTyped: true, typedRaw }` |
| WS-CR-012 GET rate limit | FIXED | retest H1: 130 lookups in a minute gave 429 with `Retry-After`; another user unaffected |

## New behaviour verified

| Area | Result |
|---|---|
| Closed items keep flag/charge | Mode on only; shadow and off keep today's behaviour (the form wins), matching the unit tests |
| Origin "none" / label | Undated root: `origin: "none"`, label "The purchase date is required: it is not on record yet." (G5) |
| On-site warranty check, mode on | Anchored serial: "no invoice" ignored, `anchored: true` and the anchored date returned (G4). Undated real serial + no invoice: 400 `PURCHASE_DATE_REQUIRED` (G6). Future or `2026-02-30` sale date: 400 (G7/G8). Placeholder serial + no invoice still 200 (G9) |
| Placeholder API | GET `{values, builtIn}`; employee 403, engineer 403, anonymous 401; validation (501 entries, 65 chars, empty, non-array, number, object) 400 `PLACEHOLDER_LIST_INVALID`; exactly 500 accepted; values trimmed/upper-cased/de-duplicated; `inertAnchors` correct; a listed serial is `placeholder` in the view, accepts a job with no date, other jobs keep their own dates, correction refused `PLACEHOLDER_SERIAL`; removing the value restores the anchor with its date; firm B unaffected; audit rows written. Dummy numbers: `2222`, `12345`, `012345`, `000012` are placeholders; `1234`, `23456`, `000123`, `ABC1` are not |
| Grandfathering (real backfill `--apply`, synthetic legacy jobs created in mode off) | Root losing 5 months keeps 2025-06-01 (`source backfill`, block with `monthsLost 5`); exactly 3 months lost is grandfathered, 2 months and "first date is longer" are not; replacement has no block of its own (it follows its root); backfill does not rewrite jobs; second apply idempotent; firm B's same serial independent. Mode on: view `lockedReason: grandfathered`, `canEditOnThisJob false`, new RMA gets the kept date (replacement: source `inherited`); exceptions list (unreviewed first, own firm only); review: employee 403, replacement 422 `NOT_GRANDFATHERED`, stale version 409, success keeps the date, bumps version, history `grandfather_reviewed`, parallel review one 200 one 409, allowed in shadow, 409 `ANCHOR_MODE_OFF` in off; correction on the replacement 422 `CORRECT_ROOT_SERIAL`, on the root clears `grandfathered`, source `staff_correction`, replacement follows, open job re-dated with a log line, exceptions no longer list it |
| Rate limit, tenancy | See above; object/NoSQL-style serials never 500 |

## Browser (mode on, firm admin, localhost:3300)

- Edit RMA, closed + open item: see WS-CR-003 above. Open only-job item shows an editable date with "This is the only job for this serial, so you can still fix the date."
- Edit RMA on the grandfathered root's job: date read-only, "Longer cover kept: first registered on 01 Jan 2025, cover kept from 01 Jun 2025. (job ...)" plus "Correct date". Edit RMA on the replacement shows the same note and "Correct date on original serial GFB-1001".
- New RMA modal: typing `nrm-5001` in lower case locks the date to the anchored value with the "First registered on ..." label; the In Warranty flag is left alone (only the date is set).
- Correction dialog: loads the current state, Save disabled until the reason is long enough, date input `max` = IST today (2026-10-11), `min` 2000-01-01. Correcting GFB-1001 from the on-site form dialog worked end to end (DB: 2025-01-01, grandfathered null, history `corrected`).
- On-site new ticket form: typing the grandfathered serial shows the anchor summary (purchase date, note, original unit, "Later replaced by", "Keep longer cover", "Correct date", "Seen before: 2 earlier records"). "Keep longer cover" marks it reviewed (DB version +1, `grandfather_reviewed`) and the panel changes to "Longer cover reviewed."
- Settings -> Serial Numbers tab (new): add `nrm-5001` (chip upper-cased), Save list shows toast "Placeholder list saved" and "1 anchor became inactive."; the API view then says `placeholder`; removing the chip and saving brings back `anchored 2026-02-05`.

## Bugs found in this round

**WS-BUG-005 | Minor | Owner: web engineer | `components/serial-anchor/serial-anchor-date.tsx:107-108`**
For a grandfathered job the locked note renders `<GrandfatheredNote>` (a `<p>`, `grandfathered-note.tsx:27`) inside `<p className="text-blue-200">`. React logs "In HTML, <p> cannot be a descendant of <p>. This will cause a hydration error" in the console (both RMA edit and create). The browsers render it, but the DOM is invalid and in a server-rendered context it would be a hydration error.
Steps: mode on; open Edit on an RMA whose serial is grandfathered; open the console.
Fix: make the wrapper at line 107 a `<div>` or render `GrandfatheredNote` with a `span`.
Evidence: console error text above; not seen for non-grandfathered serials.

### Observations (not bugs)
- The brief says replacements "never show" the grandfathered note. Per API_REFERENCE a replacement of a grandfathered root shows the root's `grandfathered` block (`lockedReason: inherited`) and the web shows the note on it; the replacement has no block of its own in the database and cannot be reviewed (422 `NOT_GRANDFATHERED`). Confirm that is intended.
- "Keep longer cover" is shown in the anchor summary (on-site form, serial history) and not in the RMA edit modal, which only offers "Correct date".
- In mode on, an anchor-store failure makes RMA create/edit return 500 (and saves nothing). That is the intended "anchor decides" behaviour.
- Shadow stores a typed `2026-02-30` as 2 Mar (legacy date parsing, identical to off) with `anchorCheck.invalidTyped`.

## Not tested
- Flutter in the simulator: only `flutter test` (628) and `flutter analyze`; the closed-item and grandfathered label/review paths are covered by widget tests (`test/serial_anchor_test.dart`), not driven by hand.
- Web serial-history modal and the "View History" lineage panel in RMA edit did not appear for the replacement serial in my walk (the on-site anchor summary did show the history); not investigated further.
- Real 375px layout; web WS-CR-004 (date limits in mode off); web on-site detail/ticket edit of a grandfathered ticket; reading failures (only write failures were forced) of the anchor store; the 60 s placeholder cache across two server processes; branch manager, expired sessions, slow network.

## Files added in this round (QA-owned)
`tests/ws-e2e/retest-e2e.mjs`, `grandfather-e2e.mjs`, `browser-seed.mjs`; `tests/ws-e2e/api-e2e.mjs` updated. Scratch helper `_qv.mjs` removed.

---

# Closed-job fixes (T-140)

Date: 2026-10-11. Branch `feature/serial-purchase-anchor`, nothing committed. `next dev -p 3300` on `ws_qa_test` (27018 replica set), fake object store, canvas stub. Scope: the closed-job fixes that ship at Gate 1 with anchoring OFF (RMA serial correction keeps item state; `PATCH /api/on-site/requests/{id}/closed-correction`; web dialog; firm exclusion) plus a regression run of the WS suites.

**Verdict: PASS WITH ISSUES.** No Blocker. Server behaviour of every new contract item is verified in off, shadow and on. Mode off is unchanged against the earlier results (same pass counts). One Major (the history line is saved but the web details modal does not show it) and three Minors.

## Commands and results

| What | Command | Result |
|---|---|---|
| Server tests | `npm test` | 11 files, 217 passed |
| Typecheck | `npx tsc --noEmit \| grep -c "error TS"` | 13 (baseline) |
| Flutter | `cd smart_care_flutter && flutter test` / `flutter analyze` | 629 passed; 1 pre-existing warning (`integration_test/batch2_retest_test.dart:9`) |
| Closed-job suite (new) | `source tests/ws-e2e/env.sh; node tests/ws-e2e/closedfix-e2e.mjs off\|shadow\|on` | off 69/70, shadow 69/70, on 70/74 (failures explained below: 1 real finding in off/shadow; 4 are test expectations in on that DATE_LOCKED outranks date validation) |
| Firm exclusion (new; server started with `SERIAL_ANCHOR_MODE=on`) | `SERIAL_ANCHOR_MODE=on node tests/ws-e2e/firmoff-e2e.mjs` | 22/22 |
| Regression | `node tests/ws-e2e/api-e2e.mjs on\|shadow\|off` | 76/76, 49/49, 39/39 (identical to T-127) |
| | `onsite-e2e.mjs on\|shadow\|off` | 14/14, 9/9, 9/9 (identical) |
| | `retest-e2e.mjs on\|shadow\|off` | 65/65, 59/59, 29/29 (identical) |
| | `grandfather-e2e.mjs` | 32/32 after a test change (see note) |
| Browser seed | `node tests/ws-e2e/browser-seed-closedfix.mjs [off]` | closed + open RMA item, closed + open on-site ticket |

Note on grandfather-e2e: it used to set both firms to an explicit `off` before the legacy jobs; the backfill now (by design, firm exclusion) leaves out firms whose own setting is `off`, so the first run applied nothing (`firmsOff: 2`). I changed the test to leave `serialAnchorMode` unset. Anyone running a backfill must know that a firm with an explicit "off" is skipped.

## Results by item

| Item | Off | Shadow | On |
|---|---|---|---|
| Closed RMA item serial correction keeps status closed, `closedAt`, charge, flag, one history line `Serial corrected from X to Y by <name>` (`informationUpdated`, `serialCorrection {from,to}`), earlier lines follow the new serial | PASS | PASS | PASS |
| Same without `previousSerialNumber` (single rename, rule 3) | PASS | PASS | PASS |
| 3 renames in one edit with `previousSerialNumber` (closed stays closed, open ones stay open, 3 lines); a swap of two serials follows the item | PASS | PASS | PASS |
| Unknown / non-string `previousSerialNumber` (number, object, array, 5000 chars, null) ignored, never a 500, no state lost | PASS | PASS | PASS |
| Open item rename keeps status and history | PASS | PASS | PASS |
| Ambiguous (two renames, no previousSerialNumber): nothing guessed, both start fresh, no correction line | PASS | PASS | PASS |
| Item-status route: new serial works, old serial 4xx, GET shows the new serial | PASS | PASS | PASS |
| Other firm cannot edit (404/403) | PASS | PASS | PASS |
| Mode on: closed rename keeps its stored date (form date ignored), charge and flag even when the form differs; the new serial is anchored with that date; the old anchor is released; renaming an open item onto an already anchored serial takes the anchored date (checked ad hoc) | n/a | n/a | PASS |
| Closed-correction: success (serial+date, trimmed), `changes`, one log entry (status closed, notes with old to new and reason, metadata `closedCorrection`, `updatedByUserId`), nothing else changes | PASS | PASS (also registers the new serial) | PASS (`locked: true`) |
| Roles: employee, engineer, firm B admin/employee 403/404, anonymous 401, unknown id 404, bad id 4xx | PASS | PASS | PASS |
| Validation: REASON_REQUIRED (none, 9, spaces, 301, non-string), FIELD_NOT_ALLOWED (status, customerDetails, `__proto__`/`constructor`), NOTHING_TO_CORRECT, SERIAL_INVALID (empty, 121, object, number), PURCHASE_DATE_INVALID (garbage, future, empty, number, null), NO_CHANGE (same serial, other case, same date), malformed bodies (`{bad`, `[]`, `null`, `"str"`, `5`) all 4xx, nothing written | PASS (except 2026-02-30, WS-BUG-007) | same | PASS |
| Open ticket and cancelled ticket: 409 NOT_CLOSED | PASS | PASS | PASS |
| Normal PATCH on a closed ticket still 400 "Completed requests cannot be edited." | PASS | PASS | PASS |
| Two parallel corrections: one 200, one 409 TICKET_CHANGED, log count matches | PASS | PASS | PASS |
| DATE_LOCKED (date-only change on an anchored serial, nothing changed); a new unanchored serial registers with the ticket's date; an already anchored new serial wins; bad date with a serial change refused | n/a | n/a | PASS |
| Placeholder serial change does not 500 | PASS | PASS | PASS |

On-mode "failures" in `closedfix-e2e.mjs on` (E3-date garbage, E3-date future, E3-same date, E3-feb30): on an anchored serial a date-only request returns 409 DATE_LOCKED before the date is judged. That is consistent with the contract and not a bug.

### Firm exclusion (env on, firm set to off with the script)

`scripts/set-firm-anchor-mode-off.ts`: dry run writes nothing, wrong `--confirm` refused (exit 2), bad id refused, unknown firm reported and skipped, `--apply` sets only the named firm. With `SERIAL_ANCHOR_MODE=on`: the off firm accepts RMA/on-site without a date, writes no anchor, no `anchorKey`, keeps typed dates, anchor view says mode off, correction 409 `ANCHOR_MODE_OFF`, serial-history/replacement-lineage carry no anchor, status-route rename and RMA edit create no anchor, closed-correction behaves as off. The other firm (unset) still enforces PURCHASE_DATE_REQUIRED and anchors. Backfill: a firm whose own setting is `off` is left out (`firmsOff`), `--exclude-firms` leaves out the named one (`firmsExcluded`, never listed by id), a bad id is refused. Also, `api-e2e` 7.4 queries replacement-lineage with `?serial=`, but the route reads `?serialNumber=`, so that check was passing without exercising anything (QA test fix pending; the new firmoff test uses the right parameter).

### Browser (mode off, firm admin, `http://localhost:3300`)

- RMA edit, closed item with charge 450 and out of warranty: serial changed to BR-CLOSED-1X in the Edit modal, saved. Details view shows the item chip **Closed**, Out of Warranty, charge Rs 450; DB confirms closed, closedAt, false, 450, correction line stored. The history does NOT show the correction text, see WS-BUG-006.
- On-site closed ticket (firm admin): "Correct serial / purchase date" button appears on the closed ticket only (not on the open ticket, which keeps Edit). Dialog: serial and date prefilled, reason counter `0/300 · at least 10 characters`, Save disabled until a change exists and the reason is 10+ chars; future date shows "Use a date between 1 Jan 2000 and today." and disables Save, date `max` is the IST day. Save shows "Ticket corrected" with the old to new serial; Done closes the dialog and the ticket behind reloads with the new serial; the lifecycle timeline gets a CLOSED entry "Closed ticket corrected by WS adminA: serial number X -> Y. Reason: ..." plus the raw metadata.
- Escape inside the dialog closes only the dialog (the details modal stays). Enter in the serial field submits the dialog's form only; the page behind did not submit or close.
- Stale second tab: after changing the ticket from "another tab" (API), saving from the stale dialog is accepted (last write wins, shown from the true old value, logged twice). TICKET_CHANGED cannot happen here because the server has no expected-version; it only occurs in a sub-second race (verified by the parallel API test). The TICKET_CHANGED text and the "Reload ticket" button, and all other code messages (NOT_CLOSED, REASON_REQUIRED, FIELD_NOT_ALLOWED, NOTHING_TO_CORRECT, SERIAL_INVALID, PURCHASE_DATE_INVALID, BODY_INVALID, DATE_LOCKED with its "Correct saved purchase date" button, PURCHASE_DATE_REQUIRED, unknown code falls back to the server text) were verified by stubbing the PATCH response in the page; they render as written in the component.

## Bugs

**WS-BUG-006 | Major | Owner: web engineer | `components/modals/service-details-modal.tsx:734` and `:757` (history row render)**
Steps: edit an RMA, correct the serial of an item, save, open the details (eye), expand the new "Information Updated" rows in Firm Status History.
Expected: "Serial corrected from BR-CLOSED-1 to BR-CLOSED-1X by WS adminA" (the brief's "history shows the line").
Actual: the text is stored (`statusUpdates[].details.changes`) but the row skips the `changes` key when it is a string (line 734) and only renders `changes` when it is an object (line 771). The row shows "Item: BR-CLOSED-1X" and "Serial Correction: [object Object]" (the generic `String(value)` fallback, line 757). The older line "Service request details were updated" also shows "Serial Renames: [object Object]" (pre-existing). So an office user cannot see what was corrected, by whom.
Fix: render a string `details.changes` as a line; render `serialCorrection` as "from to"; same for `serialRenames`. Evidence: browser walk above; DB `statusUpdates[3].details.changes`.

**WS-BUG-007 | Minor | Owner: backend engineer | `lib/utils/on-site-ticket.ts:106-113` (`cleanPurchaseDate`, used by `decideClosedCorrection`, `lib/services/onSiteRequest.service.ts:827-833`)**
Mode off and shadow: `PATCH .../closed-correction {purchaseDate:"2026-02-30"}` returns 200 and stores 2026-03-02 (JS `Date` rolls over); mode on correctly refuses. The contract lists PURCHASE_DATE_INVALID for this input and says the date is "validated like the ticket form", which has the same loose parse. The web dialog uses a date input so it cannot send this; an API or mobile client could silently shift a date. Evidence: `closedfix-e2e.mjs off` E3-feb30. Fix: require a real `YYYY-MM-DD` calendar date in the closed-correction path (the anchor path already does).

**WS-BUG-008 | Minor | Owner: backend engineer (message: web engineer) | `lib/services/onSiteRequest.service.ts:877-881`, `components/modals/closed-ticket-correction-dialog.tsx:27`**
A case-only serial correction (`abc-123` to `ABC-123`) is refused as 422 NO_CHANGE because the comparison uses the anchor key (case/space-insensitive); in modes off and shadow the serial is stored as typed, so the stored value could be fixed but cannot. The dialog then says "The values are the same as the ones already saved", which is false. Either allow a case/space-only change (store as typed, keep the anchor key) or give a specific message. Evidence: browser walk, `closedfix-e2e` info line.

**WS-BUG-009 | Minor | Owner: web engineer | `components/modals/on-site-details-modal.tsx` (lifecycle timeline)**
The new correction log entry shows its metadata as raw text: `Changes: {"field":"serialNumber","from":"BR-ONS-1Z","to":"BR-ONS-1B"}`, `Closed Correction: Yes`, `By Name`. Readable but unpolished; the notes line already says everything. Suggest hiding `metadata.closedCorrection/changes/byName` or formatting them.

### Observations (not bugs)
- Mode off, closed RMA item: a rename keeps charge/flag only because the form echoes the stored values (both clients do). If a form sends different values the form wins (today's behaviour; the on-mode test A6b is conditional for that reason). Confirm this is the intended meaning of "keeps charge and warranty flag" for Gate 1 (mode off).
- `next dev` console: `<button>` nested in `<button>` hydration warning in the history row (`service-details-modal.tsx:~690`, the edit pencil inside the row button); pre-existing code, not in this diff.
- Escape does not close the RMA details modal (existing behaviour).
- In mode on, a stale-tab save is accepted (no concurrency token); the log keeps both changes.
- Not applicable to Gate 1 but noted: the RMA edit form showed "Checking this serial number..." for a moment in mode off before settling; no request blocked.

## Not tested
- Flutter in the simulator (only `flutter test` 629 and `flutter analyze`); `previousSerialNumber` from the Flutter wizard is covered by unit tests only.
- Browser walk in shadow and on (server verified in all three). Web RMA edit of a closed item in mode on.
- 375px layout of the new dialog; branch manager role on closed-correction (API 403 tested for employee/engineer only; `branchManager` not seeded).
- Backfill report `jobs [{code, kind, status, open}]` and the new CSV columns were not re-verified by hand (the backfill ran only in the grandfather and exclusion tests, which do not assert on them).
- The "Reload ticket" button click path.

## Files (QA-owned)
`tests/ws-e2e/closedfix-e2e.mjs`, `firmoff-e2e.mjs`, `browser-seed-closedfix.mjs` (new); `grandfather-e2e.mjs` updated (unset firm mode).

---

# T-144 re-check (WS-BUG-006/007/008/009)

Date: 2026-10-11. Branch `feature/serial-purchase-anchor`, nothing committed. Same environment as T-140 (27018 replica set, `ws_qa_test`, fake object store, canvas stub). Nothing else ran vitest.

**Verdict: PASS. GO for Gate 1 (anchoring OFF plus the closed-job fixes).** All four bugs are fixed and verified. No Blocker, no Major. Two small observations below (not blocking).

## Commands and results

| What | Command | Result |
|---|---|---|
| Server tests | `npm test` | 11 files, 244 passed |
| Typecheck | `npx tsc --noEmit \| grep -c "error TS"` | 13 (baseline) |
| Flutter | `cd smart_care_flutter && flutter test` | 629 passed |
| Closed-job suite | `source tests/ws-e2e/env.sh; node tests/ws-e2e/closedfix-e2e.mjs off\|shadow\|on` | 82/82, 82/82, 87/87 |
| API | `api-e2e.mjs off\|shadow\|on` | 39/39, 49/49, 76/76 (7.4 now uses `?serialNumber=` and asserts 200) |
| On-site | `onsite-e2e.mjs off\|shadow\|on` | 9/9, 9/9, 14/14 |
| Retest | `retest-e2e.mjs off\|shadow\|on` | 29/29, 59/59, 65/65 |
| Grandfather | `node tests/ws-e2e/grandfather-e2e.mjs` | 32/32 |
| Firm exclusion (server started with `SERIAL_ANCHOR_MODE=on`) | `SERIAL_ANCHOR_MODE=on node tests/ws-e2e/firmoff-e2e.mjs` | 22/22 |

Test changes (QA-owned): `closedfix-e2e.mjs` now expects 400 PURCHASE_DATE_INVALID for garbage, future, pre-2000, `05/02/2026`, `2026-02-30`, `2025-02-29` (422 stays for empty/number/null), a case-only change gives 200 with one log entry (and a second identical one 422 NO_CHANGE; back to lower case 200), mode on leaves the anchor untouched on a case-only change, case-only plus a date on an anchored serial gives 409 DATE_LOCKED, and bad dates on a placeholder-serial ticket give 400 in all three modes. In mode on a date-only request on an anchored serial gets 409 DATE_LOCKED before the date is judged (my earlier expectation was wrong; fixed). `api-e2e.mjs` 7.4 fixed.

## Bug status

| Bug | Status | Evidence |
|---|---|---|
| WS-BUG-006 history row shows [object Object] | FIXED | Browser (mode off, firm admin): expanded row shows "Serial corrected from BR-CLOSED-1 to BR-CLOSED-1X by WS empA"; the older "Service request details were updated" row shows "Serial Renames: BR-CLOSED-1 -> BR-CLOSED-1X"; no `[object Object]` anywhere in the page text |
| WS-BUG-007 2026-02-30 rolls over | FIXED | 400 in off/shadow/on, nothing stored |
| WS-BUG-008 case-only serial refused | FIXED | API 200 in all modes; browser: dialog Save enabled for `BR-ONS-1` to `br-ons-1`, success panel "BR-ONS-1 to br-ons-1", DB/timeline updated |
| WS-BUG-009 raw metadata in on-site timeline | FIXED | Timeline entry reads "Closed ticket corrected by WS adminA: Serial BR-ONS-1 -> br-ons-1. Reason: ..."; no raw JSON |

Also checked in the browser: row expand/collapse with mouse click, Enter and Space (`aria-expanded` toggles); no nested-button/hydration warnings in the console when opening the details modal (the edit pencil is a real button inside the div role=button); only 200 API responses after login; the correction dialog at 375px: all fields, the reason counter and both buttons are visible and not clipped (the dashboard behind it overflows horizontally at that width, pre-existing and outside this change).

## Observations (not bugs, no action needed for Gate 1)
- API_REFERENCE says bad dates give 400 "in every mode". In mode on, a date-only request for an anchored serial is answered by 409 DATE_LOCKED first (the date is never judged). Harmless, but the doc line could say "unless the date is locked".
- Dashboard polls about 12 endpoints in bursts (seen in the network log), pre-existing.

## Not tested
- Browser walk in shadow or on; row pencil click not toggling the row (not clicked); Flutter in a simulator; branch manager role; the "Reload ticket" button path; real Chrome/Safari (only the built-in browser).
- The 375px check used the viewport emulation, which reported a layout width of 674 px, so the narrow-screen result is indicative, not exact.

## Cleanup
Servers (3300, fake store) stopped, `AGENTS.md` and `CLAUDE.md` from `next dev` deleted, viewport reset to desktop, scratch script removed. The browser pane stays logged in as the seeded test firm admin on localhost.
