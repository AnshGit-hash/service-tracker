# QA report: LIC Release 1 mobile (T-151)

Status: FINAL, 2026-12-11. Method: code reading of the store build (11ac843) against the R1 server behaviour proven by the HTTP suites, plus `flutter test` on the branch. No simulator or device run.

## Result
`flutter test`: **717 pass**, 0 fail (`cd smart_care_flutter && flutter test`).

## Current store build (11ac843) against the R1 server
| Path | Finding | Status |
|---|---|---|
| Login | Reads only `user` and `token`; the extra `entitlements` key and the `X-SC-Entitlements-Version` header are ignored. Legacy firms see no change (parity suite). | OK |
| `gracePeriodEndDate` | Stored as `String?` (`json[...]?.toString()`), shown through `formatDate` which uses `DateTime.tryParse`; `"2026-12-14"` parses and prints `14/12/2026`. If unparsable it prints the raw string. No crash. | OK |
| `isGracePeriod` | Now also true in read-only. Android shows the existing grace banner with the read-only end date; iOS hides business UI already (`hideBusinessSubscriptionUi`). Wording says "grace period" during read-only: cosmetic, accepted. | OK (note) |
| 403 bodies | `ApiClient` shows `data['error']` text. FEATURE_DISABLED, ACCESS_READ_ONLY, LIMIT_REACHED and ACCESS_BLOCKED all carry readable neutral `error` text. A 403 is not retryable and only the text "account is inactive" triggers forced sign-out, so none of them signs the user out. | OK |
| Blocked firm login | `403 ACCESS_BLOCKED` "Your organization's access has ended. Please contact support." is shown on the login screen. | OK |
| Offline queue replay | A non-retryable 4xx marks that one action `failed`, visible in the queue with retry/discard; later actions continue. Legacy firms never hit these refusals. An off module or a read-only firm gives a readable failed item, no crash, no data loss. | OK |
| Mobile-app module off | The old app sends a Bearer token, so it gets `403 FEATURE_DISABLED(mobile-app)` with the neutral text on every call (proven in `modules-switch.test.ts`). | OK |

## New build (branch)
- No plan, price, upgrade or expiry wording in `smart_care_flutter/lib` (grep for subscription, upgrade, plan, price, premium, expir, grace): only `core/store_policy.dart` (iOS flag), warranty/pricing words of on-site parts, and neutral notices in `core/entitlements.dart` ("Access ends soon", "Some features may become view-only soon. Please contact your administrator." with no dates).
- Dart key lists equal the registry (contract test).
- `kModuleNames` now equals the registry (BUG-007 fixed). Gating follows `enforcement` and `masterOverride` from the server.
- Not verified here: 60-second refresh after a change, tab hiding on a device, the 72-hour offline confirmation (landing now), iOS/Android parity screenshots.

## Seed
`node tests/mobile/lic-r1-seed.mjs --db <name>_test [--uri mongodb://127.0.0.1:27019/?replicaSet=rs0] [--out creds.json]` builds Legacy basic/advanced firms, grace/read-only/blocked firms, a "Limited Co" (5 modules off, limits at 80% and 100%), all roles, a customer and a service center. Local servers and `_test` databases only; random passwords written to the output file, not printed.

## Neutral cross-tenant 403 against the old store app (11ac843)
A customer or service center write to a blocked, read-only or module-off firm now answers `403 {"error":"This firm is not accepting this request right now."}` with no `code` (proved over HTTP in `final-behaviour.test.ts`). The old `ApiClient` builds the message from `data['error'] ?? data['message']` (`api_client.dart:288`), takes `code` as null when absent (`:305`), `friendlyError` returns `e.message` (anchor message needs a code, so none), `_checkInactive` only reacts to "inactive" text and `_checkUnauthorized` only to 401, so the user sees that sentence, stays signed in, and an offline-queued write becomes a visible failed item with retry/discard. Result: readable, OK.
A 503 `TEMPORARILY_BUSY` is `retryable`; the old client treats 502/503/504 as transient (generic "temporarily unavailable" or the server text) and the queue retries it.
## Held writes older than 72 h
Implemented on the branch (Send/Discard); covered by the Flutter unit tests only, not on a device.
## Verdict
GO for mobile. No device or simulator run was possible; behaviour is proven by code reading, the HTTP suites and `flutter test`.
