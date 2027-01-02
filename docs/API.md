# SmartCare API index

**The authoritative endpoint reference is the root file [`API_REFERENCE.md`](../API_REFERENCE.md).** It is maintained and covers request/response shapes, errors and side effects. This file does not repeat it. It gives:

1. a map of the 161 route files in `app/api/` grouped by module and role, with the `API_REFERENCE.md` section (line number at `11ac843`) to read;
2. the routes that exist in code but are **not documented** in `API_REFERENCE.md`, plus stale entries found while comparing.

Module keys in the first column are the proposals from `docs/MODULES.md`. Roles and permission keys are taken from the `withAuth(...)` call in each `route.ts` (code wins over the reference when they disagree).

Conventions (all in `API_REFERENCE.md` section 1, lines 7-152): Bearer JWT or `token` cookie; JSON errors `{ error }`; `withAuth` re-reads role/status/permissions/firmId from the DB on every call; employee module permission keys from `lib/permissions.ts`.

Abbreviations: MA masterAdmin, FA firmAdmin, EMP employee, ENG engineer, BM branchManager, SC service-center, CU customer. `perm:` = employee permission key (any-of).

---

## 1. Platform and auth (all roles)

| Module | Route folder(s) | Roles | Reference |
|---|---|---|---|
| core-auth | `auth/login`, `auth/logout`, `auth/register`, `auth/send-otp`, `auth/login-otp/{send,verify}`, `auth/forgot-password/{lookup,send-otp,reset}` | public | Auth section 1 (l.12-107), `auth` (l.156-214) |
| core-auth (profile) | `profile/update`, `profile/phone-otp`, `profile/delete-account` | all signed-in (MA excluded from delete) | `profile` (l.598-611); delete-account **missing** |
| notifications | `notifications`, `notifications/[id]/read`, `notifications/read-all`, `notifications/unread-count` | all 7 roles | Notifications (l.128-152) |
| notifications (legacy) | `firm-admin/notifications` | FA | l.385 |
| file-uploads | `upload` (types `bills`, `onsite`) | MA, FA, EMP, CU, ENG, BM | `upload` (l.703) |
| firm details | `firms/[id]` (own firm only; MA any) | MA, FA, EMP, CU | `firms` (l.436) |
| subscription-billing (cron) | `cron/reset-monthly-counts` | `Bearer CRON_SECRET` | `cron` (l.216) |

## 2. Master admin (platform operator)

| Module | Route folder(s) | Roles | Reference |
|---|---|---|---|
| firm-management | `master-admin/firms`, `firms/[id]`, `admins` (+`[id]`, `[id]/password`, `[id]/status`), `service-centers`, `customers` (+`[id]`, `/password`, `/status`), `users` (search), `users/[id]/password` | MA | `master-admin` (l.446-493) |
| firm-management (sign-ups) | `master-admin/pending-registrations`, `pending-registrations/[userId]`, `approve-registration` | MA | l.456; pending-registrations described in section 1 (l.89) |
| subscription-billing | `master-admin/firms/[id]/subscription`, `master-admin/transactions`, `master-admin/notifications` (payment reminder), `firm-admin/transactions` (FA view) | MA (FA for its own transactions) | l.467-488, l.420 |
| tally-billing (admin side) | `master-admin/tally-collections`, `master-admin/firms/[id]/tally-connection` (GET state; POST `{ action, key?, collection? }`), single-firm `owner/settings/tally/connection` (same body) | MA; owner | l.482; `docs/TALLY_CONNECTOR.md` |
| tally-billing (connector) | `integrations/tally/status` (GET, POST), `integrations/tally/push` (POST) | connector token `Bearer tly_…`, no user session | `docs/TALLY_CONNECTOR.md` |
| public-inquiries | `master-admin/inquiries` | MA | l.472 |
| whatsapp-inbox | `master-admin/whatsapp/{conversations, conversations/[waId], directory, media/[mediaId], send-template, send-text, templates, webhook-health}`, `master-admin/settings/whatsapp`, `whatsapp/webhook` | MA; webhook is signature-authenticated | Only `whatsapp/webhook` (l.613-622) and `conversations` (l.622) are documented; see README "WhatsApp inbox" |

## 3. Firm office (firm admin and employees)

| Module | Route folder(s) | Roles / perm | Reference |
|---|---|---|---|
| service-requests | `employee/service-requests` (+`[id]`, `[id]/batch-status-update`, `[id]/items/[serialNumber]/status`, `[id]/payment`, `[id]/resend-notification`, `[id]/send-otp`, `[id]/bill-preview`, `[id]/items/[serialNumber]/undo-status`, `[id]/status/[statusUpdateId]`, `bulk-update-pdfs`), `firm-admin/service-requests/[id]` (DELETE), `firm-admin/service-requests/replacement-lineage`, `firm-admin/service-requests/installation-lineage`, `firm-admin/products-with-company`, `firm-admin/companies/[id]/common-details` | FA, EMP perm:`service-requests` | `employee` (l.243-343), l.417 |
| pre-service-requests | `firm-admin/pre-service-requests/[code]`; `customer/pre-service-requests` | FA, EMP perm:`service-requests`; CU | l.389, l.229-241 |
| contacts | `firm-admin/contacts` | FA, EMP perm:`contacts` or `service-requests`. One contact per phone number: POST/PUT with a number the firm already has answers 409 `CONTACT_PHONE_EXISTS`, `error` naming the contact and `existing` holding it (absent for an old service center row). The website counts one number written differently as the same; a Bearer client only the identical text | l.356 |
| products | `firm-admin/products`, `products/[id]` | FA, EMP perm:`products` (GET also `service-requests`) | l.392 |
| companies | `firm-admin/companies`, `companies/[id]` | FA, EMP perm:`companies` (GET also `service-requests`) | l.349 |
| employees | `firm-admin/employees` (+`[id]`, `/password`, `/status`) | FA | l.371 |
| engineers | `firm-admin/engineers` (GET also EMP perm:`on-site`), `engineers/[id]`, `engineers/[id]/status` | FA, BM | l.378 |
| stock | `stock` | FA, EMP perm:`stock` | `stock` (l.683) |
| replacement-stock | `firm-admin/replacement-stock`, `replacement-stock/[id]` | FA, EMP perm:`stock` (GET also `service-requests`) | l.398 |
| direct-stock-bills | `firm-admin/direct-stock-bills`, `direct-stock-bills/[id]` | FA, EMP perm:`stock` | l.364 |
| transport-challans | `firm-admin/transport-challans` (+`[id]`, `[id]/status`, `[id]/regenerate-pdf`, `receive`, `reverse-receive` (FA only), `stock`), `firm-admin/service-contacts` | FA, EMP perm:`transport-challans` (service-contacts also `service-requests`) | l.413, l.423-434 |
| daily-report, collections-report | `firm-admin/reports/daily`, `firm-admin/reports/collections` | FA only (the collections report is kept for older app versions only) | l.403-412 |
| deleted-logs | `firm-admin/deleted-logs`, `deleted-logs/[id]` | FA | l.361 (`[id]` **missing**) |
| tally-billing | `tally/billing-data` | FA, EMP perm:`tally-billing` | `tally` (l.692) |
| brand-warranty | `firm-admin/brand-warranty/brands` (GET; POST FA), `brands/[id]` (PATCH FA), `brands/[id]/logo` (POST, DELETE FA), `products` (GET, POST), `products/[id]` (PATCH; DELETE FA), `batches` (GET; POST, `preview: true` writes nothing), `batches/[id]` (GET serials; DELETE FA), `serials` (GET), `serials/[id]` (PATCH), `misses` (GET) | FA, EMP perm:`brand-warranty` | `docs/BRAND_WARRANTY.md` |
| brand-warranty (public) | `public/warranty/brands` (GET), `public/warranty/lookup?brand=&serial=` (GET) | none; 60 lookups per IP in 15 min | `docs/BRAND_WARRANTY.md` |
| brand-warranty (dashboards) | `warranty/lookup?brand=&serial=` (GET) | every role, no module or permission; 300 lookups per user in 15 min | `docs/BRAND_WARRANTY.md` |
| serial-anchors | `serial-anchors` (FA, EMP, ENG, BM perm:`service-requests`/`on-site`), `firm-admin/serial-anchors/{correct (FA), exceptions, grandfathered/review, placeholders (FA, MA)}` | as listed | l.716-806 |

## 4. On-site, branches and installation

| Module | Route folder(s) | Roles / perm | Reference |
|---|---|---|---|
| on-site | `on-site/requests` (+`options`, `duplicates`), `requests/[id]` (PATCH), `[id]/assign`, `[id]/status`, `[id]/check-in` (ENG), `[id]/otp`, `[id]/close`, `[id]/resend-notification`, `[id]/closed-correction` (FA), `on-site/serial-history` | FA, EMP, ENG, BM perm:`on-site` (per route) | `on-site` (l.495-596), l.788 |
| on-site-parts | `on-site/requests/[id]/warranty` (ENG), `warranty/override`, `part-requests` (ENG), `part-requests/[partId]/{quote, dispatch, received, cancel, stock-options}` | perm:`on-site` | l.582-596 (`stock-options` **missing**) |
| on-site-doa | `on-site/requests/[id]/doa` (ENG), `doa/stock-options`, `doa/[doaId]/{approve, reject, cancel}` | perm:`on-site` | **missing** |
| on-site-branches | `on-site/branches` (POST FA), `branches/[id]` (FA), `branches/options`, `on-site/requests/[id]/branch` | FA, EMP, BM perm:`on-site` | **missing** |
| branch-stock | `on-site/branch-stock/{parts, parts/[id], parts/[id]/adjust, units, units/[id], movements}` | FA, EMP, BM perm:`on-site` | **missing** |
| branch-transfers | `on-site/transfers` (+`[id]`, `[id]/receive`, `[id]/cancel`, `firm-stock`) | FA, EMP, BM perm:`on-site` (`firm-stock` FA, EMP) | **missing** |
| installation | `installation/requests` (+`[id]`, `[id]/{assign, bill, complete, items, payment, status}`) | FA, EMP, ENG perm:`installation` | **missing** |

## 5. External service centers, customers, public

| Module | Route folder(s) | Roles | Reference |
|---|---|---|---|
| service-center-portal | `service-center/requests`, `requests/[id]/items/[serialNumber]/{accept, status}`, `service-center/find-by-serial`, `service-center/challans` | SC | `service-center` (l.653-681); `challans` **missing** |
| customer-portal | `customer/service-requests`, `customer/pre-service-requests`, `public/service-requests` (CU, own RMAs) | CU | l.227-241, l.637 |
| public-tracking | `public/service-requests/[rma]` | public | l.644 |
| public-inquiries / sign-up | `public/inquiries`, `public/firms` | public | l.626-635 |

---

## 6. Routes in `app/api/` missing from `API_REFERENCE.md`

Found by normalising every `route.ts` path and every `/api/...` string in `API_REFERENCE.md`. 41 of the 161 route files are not mentioned at all:

| # | Route (folder under `app/api/`) | Methods | Roles (perm) |
|---|---|---|---|
| 1 | `firm-admin/deleted-logs/[id]` | GET | FA |
| 2 | `firm-admin/service-requests/installation-lineage` | GET | FA, EMP (`service-requests`) |
| 3 | `installation/requests` | GET, POST | GET FA/EMP/ENG, POST FA/EMP (`installation`) |
| 4 | `installation/requests/[id]` | GET, PATCH | GET ENG/FA/EMP, PATCH FA/EMP |
| 5 | `installation/requests/[id]/assign` | POST | FA, EMP |
| 6 | `installation/requests/[id]/bill` | POST | ENG, FA, EMP |
| 7 | `installation/requests/[id]/complete` | POST | ENG, FA, EMP |
| 8 | `installation/requests/[id]/items` | POST | ENG, FA, EMP |
| 9 | `installation/requests/[id]/payment` | POST | ENG, FA, EMP |
| 10 | `installation/requests/[id]/status` | POST | ENG, FA, EMP |
| 11 | `master-admin/settings/whatsapp` | GET, PUT | MA |
| 12 | `master-admin/whatsapp/conversations/[waId]` | GET, POST | MA |
| 13 | `master-admin/whatsapp/directory` | GET | MA |
| 14 | `master-admin/whatsapp/media/[mediaId]` | GET | MA |
| 15 | `master-admin/whatsapp/send-template` | POST | MA |
| 16 | `master-admin/whatsapp/send-text` | POST | MA |
| 17 | `master-admin/whatsapp/templates` | GET | MA |
| 18 | `master-admin/whatsapp/webhook-health` | POST | MA |
| 19 | `on-site/branch-stock/movements` | GET | FA, EMP, BM (`on-site`) |
| 20 | `on-site/branch-stock/parts` | GET, POST | FA, EMP, BM |
| 21 | `on-site/branch-stock/parts/[id]` | PATCH, DELETE | FA, EMP, BM |
| 22 | `on-site/branch-stock/parts/[id]/adjust` | POST | FA, EMP, BM |
| 23 | `on-site/branch-stock/units` | GET, POST | FA, EMP, BM |
| 24 | `on-site/branch-stock/units/[id]` | DELETE | FA, EMP, BM |
| 25 | `on-site/branches` | GET, POST | GET FA/EMP/BM, POST FA |
| 26 | `on-site/branches/options` | GET | FA, EMP, BM |
| 27 | `on-site/branches/[id]` | PATCH, DELETE | FA |
| 28 | `on-site/requests/[id]/branch` | POST | FA, EMP |
| 29 | `on-site/requests/[id]/doa` | POST | ENG |
| 30 | `on-site/requests/[id]/doa/stock-options` | GET | FA, EMP, BM |
| 31 | `on-site/requests/[id]/doa/[doaId]/approve` | POST | FA, EMP, BM |
| 32 | `on-site/requests/[id]/doa/[doaId]/cancel` | POST | ENG, FA, EMP, BM |
| 33 | `on-site/requests/[id]/doa/[doaId]/reject` | POST | FA, EMP, BM |
| 34 | `on-site/requests/[id]/part-requests/[partId]/stock-options` | GET | FA, EMP, BM |
| 35 | `on-site/transfers` | GET, POST | FA, EMP, BM |
| 36 | `on-site/transfers/firm-stock` | GET | FA, EMP |
| 37 | `on-site/transfers/[id]` | GET | FA, EMP, BM |
| 38 | `on-site/transfers/[id]/cancel` | POST | FA, EMP, BM |
| 39 | `on-site/transfers/[id]/receive` | POST | FA, EMP, BM |
| 40 | `profile/delete-account` | POST | FA, EMP, CU, SC, ENG, BM |
| 41 | `service-center/challans` | GET | SC |

### Stale or inaccurate entries in `API_REFERENCE.md`

- `POST /api/on-site/requests/{id}/escalate` (l.549-554) is documented but **no such route exists** in code; `/resend-notification` still lists `'escalated'` as an event (l.564).
- On-site role lists omit `branchManager` everywhere the code allows it (e.g. `PATCH /api/on-site/requests/{id}` l.525 says FA/EMP; code is FA/EMP/BM; part-request quote/dispatch l.590-591 likewise).
- Section "Roles" (l.47-57) lists 6 roles; `branchManager` (on-site service center manager, `lib/models/user.model.ts:10`) is missing.

Recommended owner for updating `API_REFERENCE.md`: backend-engineer (it is code-adjacent and changes with routes).

---
---

# LIC API changes (contract for R1-R3)

Status: 2026-12-10, architect (T-106). Design: `docs/ARCHITECTURE.md` Part 2. Tasks: `docs/PLAN.md`. **This section is the contract that backend, web and mobile build against.** If the code disagrees with it, fix the code or update this section in the same PR. After implementation, backend-engineer mirrors the final shapes into `API_REFERENCE.md`.

Conventions added by LIC (in addition to the ones above):
- **Errors** keep `{ error }` and add a stable `code` plus details (ARCHITECTURE P2.3.8): `FEATURE_DISABLED {module}`, `LIMIT_REACHED {resource, limit, usage}`, `ACCESS_READ_ONLY {readOnlyEndsOn}`, `ACCESS_BLOCKED`, `MODULE_DEPENDENCY {missing, dependants}`, `MODULE_NOT_ENABLED {keys}`, `EDITION_NOT_AVAILABLE` (404), `SETUP_REQUIRED` (503), `LICENSE_INVALID {reason}` (503; `reason` only for OW and FA, everyone else gets no reason), `PASSWORD_CHANGE_REQUIRED` (403), `VALIDATION` (400, `{ fields }`).
- **Single-firm enforcement (R2 as built):** in an SF build module and limit enforcement is always `on`; `ENTITLEMENTS_ENFORCEMENT` and `LIMITS_ENFORCEMENT` are ignored. Every rule below that says "follows `ENTITLEMENTS_ENFORCEMENT`" or "in shadow ... logged only" applies to SaaS only. In SF an entitlement check that cannot run fails **closed** (`503 LICENSE_INVALID`); in SaaS it fails open (ARCHITECTURE P2.3.1).
- **Single-firm gates (R2 as built):** before setup completes, every API except `/api/setup/*`, `/api/instance` and `/api/health` answers `503 SETUP_REQUIRED`, public routes included. With no valid license, every API except `/api/instance` and `/api/health` answers `503 LICENSE_INVALID`; the owner can still use `/api/license*` and `/api/auth/*` (sign-in, password reset), and `POST /api/license/recover` stays reachable. Requests on a host the license does not name are refused with `503 LICENSE_INVALID` (`reason: "WRONG_DOMAIN"` for OW/FA) once the warning window has passed (ARCHITECTURE P2.10.4).
- **Every authenticated response** carries header `X-SC-Entitlements-Version`. Its value is **exactly the same string as `entitlements.version`**. It is opaque: compare by string equality and never parse it. When it differs from the last seen value, clients refetch `GET /api/me/entitlements`.
- **Mobile requests** send `X-SC-Client: mobile/<appVersion>` (new app versions). Old versions don't send it and still work.
- **Editions:** "SaaS" = `SMARTCARE_EDITION=saas` build, "SF" = single-firm build. An endpoint called on the wrong edition returns `404 EDITION_NOT_AVAILABLE`.
- Role `owner` (SF only) is accepted wherever `firmAdmin` is. Abbreviation: OW.
- Dates are `YYYY-MM-DD` (business timezone `Asia/Kolkata`). Timestamps are ISO-8601 UTC.
- Limit values: integer ≥ 0, or `null` = unlimited.

Shared types (referenced below):

```ts
type ModuleKey = 'service-requests'|'customer-portal'|'public-tracking'|'on-site'|'engineers'|'branches'|'products'|'companies'|'stock'|'installation'|'service-centers'|'transport-challans'|'reports'|'tally-billing'|'contacts'|'deleted-logs'|'whatsapp-notifications'|'serial-anchors'|'mobile-app'|'employees'|'brand-warranty';
type LimitKey = 'employees'|'engineers'|'monthlyServiceRequests'|'products'|'storageGb'|'branches';
type AccessState = 'active'|'grace'|'readOnly'|'blocked';

interface Entitlements {
  edition: 'saas'|'single-firm';
  firmId: string;
  version: string;
  source: 'plan'|'legacy-default'|'license';
  plan?: { templateKey: string; name: string; overridden: boolean };      // SaaS, FA only
  modules: Record<ModuleKey, boolean>;
  limits: Record<LimitKey, number|null>;
  access: { state: AccessState; expiresOn?: string; graceEndsOn?: string; readOnlyEndsOn?: string };  // SaaS; SF always {state:'active'}
  setupNeeded: ModuleKey[];                                                 // SF: licensed but integration missing
  license?: { lid: string; seq: number; updatesUntil: string; whiteLabel: boolean; problem?: { code: 'WRONG_DOMAIN'|'REVOKED'|'SUPERSEDED'; lockoutOn?: string } };  // SF, OW/FA only; SUPERSEDED never has lockoutOn
  branding: { firmName: string; logoUrl: string|null; poweredBy: boolean };
  provider?: { name: string; email: string|null; phone: string|null };      // support contact; firm roles only; web shows it, mobile never does (ARCHITECTURE P2.2.5)
  enforcement: { modules: 'off'|'shadow'|'on'; limits: 'off'|'shadow'|'on' }; // server rollout modes; clients gate only on 'on' (modules: module/mobile-app gating; limits: limits and read-only/blocked). SF: always { modules: 'on', limits: 'on' }
  masterOverride: boolean;                                                  // Founder impersonation session: the server skips the lifecycle, so clients must not hold or disable writes
  usage?: { monthlyServiceRequests: { used: number; limit: number|null; period: string } }; // GET /api/me/entitlements only, firm roles; the other limits stay on GET /api/me/usage (FA only)
}
interface Usage { resource: LimitKey; limit: number|null; used: number; period?: string; percent: number|null }
```

## L1. Entitlements for the signed-in user (R1; all clients)

### `GET /api/me/entitlements`
- Auth: any signed-in role. For firm roles (FA, EMP, ENG, BM, OW) it returns the firm's effective entitlements. `plan` and `license` appear only for FA/OW. MA (SaaS) gets `{ edition, modules: all true, limits: all null, access: {state:'active'} }` with no `firmId`. CU and SC get `{ edition, branding }` only.
- `provider` is the support contact for the "Not included" and plan pages: name, email and phone, no prices. In SaaS it comes from the master-admin setting below. **As built (R2), SF reads the same `systemSettings.provider` document, which a lifetime install normally does not have, so `provider` is usually absent here in SF;** the license's provider contact is returned by `GET /api/license` (`provider`) and, during a license problem, by `GET /api/instance`. No contact is built into the app. It is optional, so clients read it defensively.
- **Mobile rule (decided 2026-12-11):** the app shows no expiry, grace or read-only dates and no `provider` contact. It shows only the neutral notices (PRD US-002, App Store 3.1.1). The `access.*On` dates are for web.
- Errors: 401 (token). Never 403 for module or lifecycle reasons, so a blocked or read-only firm can still read its state.
- Example 200 (Legacy Basic firm, employee):
```json
{
  "edition": "saas", "firmId": "65f0c2a9e4b0a1b2c3d4e5f6", "version": "3.1", "source": "plan",
  "modules": { "service-requests": true, "customer-portal": true, "public-tracking": true, "on-site": true, "engineers": true,
    "branches": true, "products": true, "companies": true, "stock": true, "installation": true, "service-centers": true,
    "transport-challans": true, "reports": true, "tally-billing": true, "contacts": true, "deleted-logs": true,
    "whatsapp-notifications": false, "serial-anchors": true, "mobile-app": true, "employees": true, "brand-warranty": false },
  "limits": { "employees": 2, "engineers": null, "monthlyServiceRequests": 100, "products": null, "storageGb": null, "branches": null },
  "access": { "state": "grace", "expiresOn": "2026-12-05", "graceEndsOn": "2026-12-10", "readOnlyEndsOn": "2027-01-09" },
  "setupNeeded": [],
  "branding": { "firmName": "Acme Electronics", "logoUrl": null, "poweredBy": true },
  "provider": { "name": "SmartCare Support", "email": "support@smarttcare.com", "phone": "+91 90000 00000" }
}
```

### Login responses (changed, additive)
*As built in T-116.*
- `POST /api/auth/login`, `POST /api/auth/login-otp/verify` (and the `select_user` follow-up) **may** include `entitlements: Entitlements` next to `user` and `token` for firm roles. It is optional, so clients fall back to `GET /api/me/entitlements`.
- Login refuses **only blocked firms** for lifecycle reasons: `403 ACCESS_BLOCKED`. Grace and read-only firms sign in normally. No user document is ever changed.
- Role-module refusals (`403 FEATURE_DISABLED` with module `employees` / `engineers` / `branches` for the matching role) and the mobile-app refusal (`403 FEATURE_DISABLED {module:'mobile-app'}` when the request has `X-SC-Client: mobile/*`) follow `ENTITLEMENTS_ENFORCEMENT` in SaaS. In `shadow` they are logged only; in `off` they are skipped. In SF they are always enforced. In SF, `masterAdmin` accounts get `401 Invalid credentials`.
- **SF, license problem:** sign-in runs only the setup gate, so it works while the license is missing, invalid or locked out. The **owner** is let through an `ACCESS_BLOCKED` firm so they can reach `/license` and paste a key; other roles get `403 ACCESS_BLOCKED`, and everything the owner calls after sign-in except `/api/license*` and `/api/auth/*` is still refused.
- A user with `mustChangePassword: true` signs in normally but then gets `403 PASSWORD_CHANGE_REQUIRED` from every API except `/api/profile/update`, `/api/auth/*`, `/api/instance` and `/api/health` until the password is changed.
- `user.isGracePeriod` (and the token claim) is `true` in **both** `grace` and `readOnly`.
- `user.gracePeriodEndDate` is now a **`"YYYY-MM-DD"` string**: `graceEndsOn` during grace and `readOnlyEndsOn` during read-only, otherwise `null`. **Changed format:** it used to be an ISO timestamp. Clients that parse it as a date-time must accept a plain date.

### `GET /api/me/usage`
- Auth: FA, OW. 200 `{ "usage": Usage[] }`. Counts are computed on request.
```json
{ "usage": [
  { "resource": "employees", "limit": 2, "used": 2, "percent": 100 },
  { "resource": "monthlyServiceRequests", "limit": 100, "used": 81, "period": "2026-12", "percent": 81 },
  { "resource": "storageGb", "limit": null, "used": 3.42, "percent": null }
] }
```

### `GET /api/meta/modules`
- Auth: any signed-in role (registry data, no firm data). Also used by the Founder screens and the license issuer.
```json
{ "registryVersion": 1,
  "modules": [ { "key": "transport-challans", "prdCode": "M12", "name": "Transport Challans",
                 "description": "Create, send, receive, reverse and print delivery challans to service centers",
                 "requires": ["service-centers", "stock"], "permissionKey": "transport-challans", "editions": ["saas","single-firm"] },
               { "key": "engineers", "prdCode": "M5", "name": "Engineers", "description": "…",
                 "requires": [ { "anyOf": ["on-site", "installation"] } ], "editions": ["saas","single-firm"] } ],
  "limits": [ { "key": "monthlyServiceRequests", "label": "New service requests per month", "unit": "requests", "period": "month" } ] }
```

### Changed: `GET /api/notifications` (and `unread-count`)
Alerts whose `kind` belongs to an off module are filtered out (data kept).

### Changed: employee permissions
`POST /api/firm-admin/employees`, `PUT /api/firm-admin/employees/[id]`: a `permissions` array containing a key whose module is off → `400 MODULE_NOT_ENABLED { keys: ["tally-billing"] }`. On update, stored keys of off modules are kept (ARCHITECTURE P2.4). `GET` returns the stored list unchanged, and clients hide off keys.

### Changed: creation endpoints with limits
Creating an employee, engineer, product, branch or service request, or uploading a file (`/api/upload`, PDFs) can return `403 LIMIT_REACHED`:
```json
{ "error": "Your organization has reached its limit of 2 employees. Ask your administrator to contact the provider.",
  "code": "LIMIT_REACHED", "resource": "employees", "limit": 2, "usage": 2 }
```

### Changed: firm-scoped endpoints
Any route of an off module → `403 FEATURE_DISABLED`. Any non-GET in read-only → `403 ACCESS_READ_ONLY`. Everything after the access end → `403 ACCESS_BLOCKED`.
```json
{ "error": "This feature is not available for your organization. Please contact your administrator.", "code": "FEATURE_DISABLED", "module": "transport-challans" }
```

### `GET /api/firm-admin/plan-history`
- Auth: FA (SaaS), OW/FA (SF). Query `?from&to&limit=50&cursor`. Returns the firm's own audit entries without `internalNote` or actor emails.
```json
{ "items": [ { "at": "2026-12-11T05:30:00Z", "action": "module.set", "item": "tally-billing", "before": true, "after": false, "by": "SmartCare", "note": "Moved to Pro plan" } ], "nextCursor": null }
```

## L2. Master admin: plans, overrides, lifecycle, audit (R1; SaaS only; MA)

*T-114 error shapes (as built):* validation failures on all L2 plan and entitlement endpoints return `400 { error, code: "VALIDATION", fields: { <field>: <message> } }`. Version conflicts return `409 { error, currentVersion }`.

### `GET /api/master-admin/plans`
200 `{ "plans": PlanTemplate[] }`. Each item has `firmCount` and `firmsWithOverrides`.
```json
{ "plans": [ { "id": "6750…", "key": "legacy-basic", "name": "Legacy (Basic)", "system": true, "archived": false, "version": 1,
  "modules": { "service-requests": true, "…": true }, "limits": { "monthlyServiceRequests": 100, "employees": 2, "engineers": null, "products": null, "storageGb": null, "branches": null },
  "lifecycle": { "graceDays": 5, "readOnlyDays": 30 }, "firmCount": 37, "firmsWithOverrides": 0 } ] }
```

### `POST /api/master-admin/plans`
Body `{ key, name, description?, modules, limits, lifecycle }`. `key` is `^[a-z0-9-]{2,32}$` and unique. 201 `{ plan }`. Errors: 400 VALIDATION, 409 key exists, 422 MODULE_DEPENDENCY.

### `PUT /api/master-admin/plans/[id]`
Body `{ name?, description?, modules?, limits?, lifecycle?, applyTo: "new-only" | "firms-on-template", note? }` (default `new-only`). With `firms-on-template`, the new values are written to every firm on this template **except items that firm has overridden**, with one audit entry per firm. 200 `{ plan, affectedFirms: number }`. System templates can be edited but not renamed or deleted. 422 MODULE_DEPENDENCY.
- `GET /api/master-admin/plans/[id]/impact?modules=<JSON>&limits=<JSON>` (dry run). Both query params are **URL-encoded JSON strings**, e.g. `modules=%7B%22tally-billing%22%3Afalse%7D`. → `{ firmCount, firmsAffected, firmsSkippedItems: [{ firmId, name, items }] }` for the confirmation dialog.

### `POST /api/master-admin/plans/[id]/archive` / `…/unarchive`
200 `{ plan }`. Archived templates stay attached to their firms and cannot be applied to new firms. System templates cannot be archived (409).

### `GET /api/master-admin/firms` (changed, additive per item)
Adds `plan: { templateKey, name }`, `modulesOn`, `modulesTotal: 20`, `overridden: boolean`, `access: { state, expiresOn, graceEndsOn, readOnlyEndsOn }`, `limitAlerts: number`.

### `GET /api/master-admin/firms/[id]/entitlements`
```json
{ "firmId": "65f0…", "plan": { "templateId": "6750…", "templateKey": "pro", "name": "Pro", "templateVersion": 3 },
  "modules": { "…": true }, "limits": { "…": 10 }, "lifecycle": { "graceDays": 5, "readOnlyDays": 30 },
  "overrides": { "modules": ["tally-billing"], "limits": ["employees"], "lifecycle": false },
  "templateValues": { "modules": { "tally-billing": false }, "limits": { "employees": 5 } },
  "usage": [ { "resource": "employees", "limit": 10, "used": 4, "percent": 40 } ],
  "access": { "state": "active", "expiresOn": "2027-03-31" },
  "version": 7 }
```

### `PUT /api/master-admin/firms/[id]/entitlements`
Partial override: body `{ modules?: Partial<Record<ModuleKey,boolean>>, limits?: Partial<Record<LimitKey,number|null>>, lifecycle?: { graceDays, readOnlyDays }, clearOverrides?: { modules?: ModuleKey[], limits?: LimitKey[], lifecycle?: boolean }, note?: string, internalNote?: string, expectedVersion?: number }`.
- Any item that differs from the template is marked overridden. `clearOverrides` resets items to the template values.
- `expectedVersion` mismatch → `409 { error, currentVersion }` (someone else changed the firm; reload and retry). 422 MODULE_DEPENDENCY:
```json
{ "error": "These modules depend on each other.", "code": "MODULE_DEPENDENCY",
  "missing": [ { "module": "transport-challans", "requires": ["service-centers"] } ],
  "dependants": [] }
```
- 200 → same shape as GET. Takes effect on that node immediately and on others within 30 s.

### `POST /api/master-admin/firms/[id]/entitlements/apply-template`
Body `{ templateKey: string, clearOverrides: boolean, note?: string }`. "Reset to Legacy" is `{ templateKey: "legacy-basic"|"legacy-advanced", clearOverrides: true }`. 200 → GET shape. An archived template → `422 { error }` **with no `code`**.

### `PUT /api/master-admin/firms/[id]/access` (renewal; replaces the user-status cascade)
Body `{ expiryDate: "YYYY-MM-DD" | null, note?: string, reactivateUserIds?: string[] }`.
- Sets `subscriptionExpiryDate`, stored as the end of that day in the business timezone (`BUSINESS_TIMEZONE`, default IST). `null` means no expiry. Also sets the display `subscriptionStatus`.
- **No user document is changed**, except the users listed in `reactivateUserIds`. Those must be a subset of `firms.legacyExpiryDeactivation.userIds`; anything else → 400.
- Sending `reactivateUserIds`, **even `[]`**, clears `legacyExpiryDeactivation`. Omitting it leaves the field unchanged.
- 200 `{ access: { state, expiresOn, graceEndsOn, readOnlyEndsOn }, reactivated: number }`.
- `GET /api/master-admin/firms/[id]/access` → `{ access, legacyExpiryDeactivation: { detectedAt, users: [{ id, name, role, email }] } | null }` for the renewal dialog.

### Changed: `POST /api/master-admin/transactions` and `PUT /api/master-admin/firms/[id]/subscription` for a service center
*Go-live fix.* Both used to answer 404 for a service center after (for a payment) the payment was already saved.
- `POST …/transactions` body `{ firmId, amount, paymentMode, bankTransactionId?, durationMonths }`. `paymentMode` is plain text, trimmed, 1 to 40 characters, stored as sent (as at 5b961a6, so apps already in the stores keep working). The web screen sends `cash`, `online`, `bank_transfer`; the mobile app also sends `upi`, `cheque`, `card`. Now checked before anything is written, `400 { error }` for: `amount` not a number above 0, `durationMonths` not a whole number from 1 to 120, a `paymentMode` that is not a string, is empty, longer than 40 or has control characters, or an invalid `firmId`; unknown firm `404`. The payment record, the new end date and the `expiry.set` audit entry (note `Payment <id>`) are written in **one database transaction**; a failure leaves no payment record (a receipt file may remain). Response unchanged: `{ success, message, receiptUrl }`. For a **service center** the end date is stored and audited, `subscriptionStatus` stays `active`, and no user is changed. An end date that is not a real date counts as none (the extension starts from today).
- `PUT …/subscription` for a **service center** saves only `subscriptionExpiryDate` (a date, or `null` to clear) and `accessibleTallyCollections`, together in one transaction (audited as `expiry.set` when a date is sent). `subscriptionTier` and `enableWhatsApp` are accepted and **ignored**: a service center has fixed entitlements (no plan), nothing reads them for it. The web form no longer shows them. No user is changed. Distributors: unchanged.
- `PUT …/firms/[id]/access` and the plan and entitlement routes still answer 404 for a service center.

### `GET` / `PUT /api/master-admin/service-centers/[id]/users` (switch service-center users back on)
*Added in the go-live fix.* Service centers never expire, but the old build set every user of a service center to `inactive` when someone signed in more than 5 days after its end date, and nothing in the new build could undo that (`PUT …/access` refuses service centers, and the migration records no list for them). Auth: MA (SaaS only; the single-firm edition has no such route). `[id]` must be a firm of type `service-center`, otherwise `404 { error }`.
- `GET` → `{ users: [{ id, name, role, email, phone }] }`: the users of that service center whose `status` is `inactive`, by name. No password data.
- `PUT` body `{ reactivateUserIds: string[] (1 to 500 ids), note?: string (max 500) }`, nothing else (`400 VALIDATION` on any other field, an empty list or a malformed id). Every id must be a user of that service center, else `400 VALIDATION { fields: { reactivateUserIds } }` and **nothing at all changes**. Only users whose status is `inactive` are changed (a `pending` or `rejected` user, or one already active, is left as it is). When none changes (`reactivated: 0`, for example a double click) no audit entry is written. No automatic selection: the caller names each user (DECISIONS D5).
- 200 `{ reactivated: number }`. The users and one `users.reactivate` audit entry (`firmId` = the service center, `before { status: "inactive", userIds }`, `after { status: "active", reactivated }`, `note`) commit in one transaction.
- Changes no plan, limit, expiry or `subscriptionStatus`. A stale `subscriptionStatus: "inactive"` on a service center blocks nothing in the new build (login and the guard look at the user's status; service-center entitlements ignore the firm's status).

### Changed: `PUT /api/master-admin/firms/[id]/subscription` (legacy adapter, kept for old Android builds)
*As built in T-116.* Body as today, `{ subscriptionTier?, subscriptionExpiryDate?, enableWhatsApp?, accessibleTallyCollections? }`, but **only the fields present are applied**. Omitted fields are never reset to false or empty.
- `subscriptionExpiryDate` is handled as in `/access`.
- `subscriptionTier` is **optional**. It switches between `legacy-basic` and `legacy-advanced` only when the firm is on a Legacy template, and is ignored otherwise.
- `enableWhatsApp` sets the M18 value. If it equals the firm's current M18 value, **no override is created** (and no audit entry).
- `accessibleTallyCollections` replaces the setting.
- Unknown firm → `404`. **Never** changes users. 200 as today.

### `GET /api/master-admin/settings/provider` / `PUT /api/master-admin/settings/provider`
Auth: MA (SaaS). Body for PUT: `{ name: string (1-80), email?: string|null, phone?: string|null }`. At least one of email or phone is required. 200 `{ provider: { name, email, phone }, updatedAt }`. The change is audited (`provider.set`) and reaches firms within the cache TTL. Also used to pre-fill the license issuer's `provider` field. In single-firm there is no endpoint (404): the value comes from the license.

### `GET /api/master-admin/audit`
Query `firmId?, actorId?, action?, from?, to?, licenseId?, limit=100, cursor?, format=json|csv`. **`actor` always has the shape `{ id, name, role }`.** System writes use `{ id: null, name: "system:migration", role: "system" }` (as built; the same shape applies to other system actors, with `name: "system:<source>"`). JSON 200 `{ items: AuditEntry[], nextCursor }`. CSV is `text/csv` with columns `at,firm,actor,action,item,before,after,note,internalNote`. Read-only: no POST/PUT/DELETE exists.
```json
{ "items": [ { "id": "6759…", "at": "2026-12-11T05:30:00Z", "actor": { "id": "64aa…", "name": "Raj", "role": "masterAdmin" },
  "firmId": "65f0…", "firmName": "Acme Electronics", "action": "limit.set", "item": "employees", "before": 5, "after": 10,
  "note": "Upgraded", "internalNote": "Paid via UPI 11 Dec", "source": "web" } ], "nextCursor": "6758…" }
```

### `GET /api/master-admin/limit-alerts`
Firms that hit 100% (or 80%) of a limit this period. Query `?unreadOnly=true`. 200 `{ items: [{ firmId, firmName, resource, threshold, period, at, read }] }`. `POST /api/master-admin/limit-alerts/read-all` → 200 `{ updated }`.

### Unchanged but noted
`POST /api/master-admin/transactions` still extends the expiry, now through the same code path as `/access`, with an audit entry and no user changes.

## L3. License issuer, directory, revocation (R2-R3; SaaS only)

### `GET /api/master-admin/licenses` / `POST /api/master-admin/licenses`
- GET 200 `{ items: [{ lid, firmLegalName, domains, hosting, status, currentSeq, issuedAt, updatesUntil, directoryCode }] }`.
- POST body (dry run with `?preview=true` returns the summary without signing):
```json
{ "firm": { "legalName": "Acme Electronics Pvt Ltd", "contactName": "Sunil Verma", "email": "it@acme.example", "phone": "+919800000000", "address": "12 MG Road, Pune" },
  "domains": ["service.acme.example"], "hosting": "self",
  "modules": ["service-requests","contacts","products","companies","stock","on-site","engineers","whatsapp-notifications","mobile-app","employees"],
  "limits": { "employees": 25, "engineers": 15, "monthlyServiceRequests": null, "products": null, "storageGb": 50, "branches": 0 },
  "updatesUntil": "2027-12-10", "whiteLabel": false, "revocationCheck": true, "warnDays": 7,
  "directory": { "enabled": true, "code": "ACME7Q" }, "notes": "Deal #12",
  "provider": { "name": "SmartCare Support", "email": "support@smarttcare.com", "phone": "+91 90000 00000" } }
```
- `revocationCheck` is optional and defaults to `true` for a new license (the copy asks this server about once a month whether the license was cancelled; if it cannot connect it keeps working). Send `false` for a fully offline copy; then cancelling the license will not reach that copy.
- 201 `{ lid, seq: 1, licenseText, summary }`. `licenseText` is the two-block file (ARCHITECTURE P2.10.1). `?preview=true` → 200 `{ summary }` (nothing signed or stored; works without a signing key). Errors: 400 VALIDATION (domains must be hostnames; `updatesUntil` ≥ today), 409 `DIRECTORY_CODE_TAKEN`, 422 MODULE_DEPENDENCY, 503 `SIGNING_KEY_MISSING` (no key, or the key does not match a trusted public key for `LICENSE_SIGNING_KID`; as built this is always the case until the T-186 key ceremony fills `PRODUCTION_PUBLIC_KEYS`).
- All L3 master-admin routes: `withAuth(['masterAdmin'])`, SaaS only (404 `EDITION_NOT_AVAILABLE` in SF). Every write is audited in the same transaction. Issue (not the `?preview=true` dry run) and re-issue ask for the master admin's own password again, like the recovery token: body field `password` (checked server-side, never stored or logged), 403 `PASSWORD_INCORRECT` (5 wrong tries per hour), 429 `RATE_LIMITED` (20 issues or re-issues per master admin per 24 h). Nothing is signed or stored before the check, and the `license.issue` / `license.reissue` audit entry carries `passwordConfirmed: true`. CHANGE: the web must add a password field to both forms.

### `GET /api/master-admin/licenses/[lid]`
200 `{ lid, firm, domains, hosting, status, directoryCode, versions: [{ seq, issuedAt, issuedBy, state, payload, note }] }`.
- `GET /api/master-admin/licenses/[lid]/download?seq=n` → `text/plain` license file.

### `POST /api/master-admin/licenses/[lid]/reissue`
Body: the same fields as POST (any subset; a field left out keeps the stored value, so the `revocationCheck: true` default of POST is NOT applied here) plus `reduce: boolean` and `password` (required, see L3). Anything that takes something away without `reduce: true` → 409 `REDUCTION_NOT_CONFIRMED { reduced: Reduction[] }`, where a reduction is `{ kind: "module", key }`, `{ kind: "limit", key, from, to }` (`null` = unlimited counts as highest) or `{ kind: "setting", key: "updatesUntil"|"whiteLabel"|"domain"|"revocationCheck"|"warnDays", from, to }` (an earlier `updatesUntil`, white-label switched off, a domain removed, revocation check switched on, fewer `warnDays`). 201 `{ lid, seq, licenseText, summary, reduced? }` (`reduced` present when a confirmed reduction was made; it is also written to the audit entry). Every earlier version becomes `superseded`. Other errors: 409 `LICENSE_REVOKED`, 409 `VERSION_CONFLICT` (someone re-issued at the same time; reload), 409 `DIRECTORY_CODE_TAKEN`, 404, 503 `SIGNING_KEY_MISSING`.
Note: the firm keeps every older key it was given. Going back to one is detected only if that key has `revocationCheck: true` (it is then answered `superseded`), and that only warns (ARCHITECTURE P2.13.3 (a)).

### `POST /api/master-admin/licenses/[lid]/revoke`
Body `{ note? }` (≤ 500 characters). 200 `{ status: "revoked" }`; revoking twice is a no-op. Only copies with `revocationCheck` notice it, and they then get the warning-then-lockout. A revoked license cannot be re-issued or get a recovery token.

### `POST /api/master-admin/licenses/[lid]/recovery-token`
Body `{ verifiedHow: string, password: string, domain? }` (`verifiedHow` is stored in the audit entry; `password` is the master admin's own password, checked again server-side, never stored or logged). 201 `{ token, expiresAt }`. 403 `PASSWORD_INCORRECT` (also limited: 5 wrong tries per hour), 429 `RATE_LIMITED` (3 tokens per license and 10 per master admin per 24 h). The token is a JWS of `typ: smartcare-recovery+jws`, valid for 48 h and single use. On redemption the install notifies the OLD owner contact on every channel that is set up: a WhatsApp TEMPLATE (logical name `recovery_notice`, default `smartcare_recovery_notice`, language `en`, body variables `{{1}}` date and time in UTC and `{{2}}` license id; the firm must have it approved on its WABA, free text would not be delivered) and e-mail. Each channel's outcome (`accepted` = the provider took it, not 'delivered'; `failed`; `not-configured`) is written to a `recovery.notify` audit entry. It also audits the redemption, and shows the owner a banner (`recoveryNotice` in `GET /api/license`); the owner's existing sessions end (`passwordChangedAt`), and an e-mail already used by another account is refused (409 `EMAIL_IN_USE`, the token is not consumed).
- Other errors: 400 `VALIDATION { fields: { verifiedHow | domain } }` (`verifiedHow` 3-500 characters; `domain` must be one of the current version's domains, default the first), 404, 409 `LICENSE_REVOKED`, 503 `SIGNING_KEY_MISSING`. The audit entry (`recovery.issue`) keeps the domain, nonce, expiry and `verifiedHow`, never the token or the password.
- **Founder decision (DECISIONS 2026-12-11):** recovery stays remote; the token works without anyone touching the firm's server. Whoever can act as a SaaS master admin can therefore take over a lifetime install's owner account (ARCHITECTURE P2.13.3 (b)).

### `GET /api/licenses/status?lid=&seq=&v=` (public, rate-limited; SaaS only)
200 `text/plain`, `Cache-Control: no-store`: a JWS (`typ: smartcare-revocation+jws`) of `{ lid, seq, status: "active"|"revoked"|"superseded"|"unknown", checkedAt }`. `revoked`: the license is revoked. `superseded`: `seq` is lower than the license's current `seq`. `unknown`: no such `lid` or `seq`. Errors: 400 `VALIDATION` (bad `lid` or `seq`), 429 after 60 calls per IP per hour (`Retry-After`), 503 `SIGNING_KEY_MISSING`; 404 `EDITION_NOT_AVAILABLE` in SF. Nothing about the caller is stored.
- The install accepts an answer only when the signature is valid, `lid` **and `seq`** equal its own, and `checkedAt` is within 24 h of its clock. `revoked` → `problem: REVOKED` (warning, then lockout after `warnDays`). `superseded` → `problem: SUPERSEDED` (a notice only, never a lockout). Anything else, or no answer, changes nothing.

### `GET /api/directory/[code]` (public, rate-limited; SaaS only; R3)
200 `{ "serverUrl": "https://service.acme.example", "firmName": "Acme Electronics" }` (`serverUrl` is `https://` plus the first domain of the current license; `firmName` the license's legal name). `Cache-Control: no-store`.
- 404 `{ error: "Unknown company code." }`: the same status and body for a code that never existed, one that is switched off (re-issued without a directory, changed to another code, or revoked) and one that is not shaped like a code (6 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ`; the lookup ignores case). In single-firm: 404 `EDITION_NOT_AVAILABLE`.
- 429 `{ error }` with `Retry-After` after 20 lookups per minute per client address (an IPv6 address counts by its /64; 300 shared when the address is unknown, as for `/api/instance`), or after 2,000 lookups per minute across all callers.
- Entries are written only by the issuer (issue, re-issue, revoke), in the same transaction as the license change, into the `directory` collection `{ _id: code, serverUrl, firmName, lid, active, updatedAt }`. A code that was switched off stays reserved: issuing or re-issuing with it again answers 409 `DIRECTORY_CODE_TAKEN`.

## L4. Single-firm install: instance, setup wizard, license, owner (R2; SF unless noted)

### `GET /api/instance` (public; both editions)
Used by the web login and branding, and by the mobile connect flow. No business data, no ids, no secrets.
```json
{ "edition": "single-firm", "firmName": "Acme Electronics", "logoUrl": "https://files.acme.example/smart-care/branding/logo-1767000000000.png",
  "poweredBy": true, "customerSignup": true, "publicUrl": "https://service.acme.example", "setupComplete": true,
  "contact": { "email": "office@acme.example", "phone": "9822222222", "address": "12 MG Road, Pune" },
  "instanceCert": "eyJhbGciOiJFZERTQSIsImtpZCI6InNjLWxpYy0yMDI2LTEiLCJ0eXAiOiJzbWFydGNhcmUtaW5zdGFuY2UrandzIn0.…",
  "apiVersion": 1, "appVersion": "2027.1.0" }
```
- `customerSignup`: the license has M2 (customer portal), so the sign-in page offers customer sign-up. SaaS: `true`.
- `contact` is the owner-set firm contact (branding PUT, wizard step 4); absent when none is set.
- `licenseProblem: { code }` is present only when the license has a problem (`MISSING`, `MALFORMED`, `BAD_SIGNATURE`, `UNKNOWN_KEY`, `WRONG_EDITION`, `WRONG_FIRM`, `OLDER_THAN_INSTALLED`, `WRONG_DOMAIN`, `REVOKED`, `SUPERSEDED`). `provider: { name, email, phone }` is added with it, with `providerVerified: boolean`: `true` when it comes from a verified license (or the install's own `systemSettings` provider), `false` when the key could not be verified (bad signature, damaged) and the contact was read from the stored text as plain, untrusted text. Show it as text only. `/api/me/entitlements` takes `provider` from the verified license when it has one, else from `systemSettings.provider`.
- `instanceCert` is `null` before a license is installed.
- SaaS returns the fixed platform brand from `brand()` (`firmName: "Smart Care"`, `logoUrl: "/logo.png"`), `poweredBy: false`, `customerSignup: true`, `setupComplete: true`, `publicUrl: "https://smarttcare.com"` and `instanceCert` from `SMARTCARE_INSTANCE_CERT` (`null` when unset or invalid).
- With no valid license (`MISSING` and the verification failures) there is no `provider`: there is no signed contact to show, and none is built into the app.
- Not behind the setup or license gates. `Cache-Control: no-store`. **Rate limit: 60 requests per minute per client IP** (`/api/health` is not limited) → 429 `{ error }` with `Retry-After`. When the client IP is unknown (`CLIENT_IP_HEADER` not set) all callers share one limit of 600 per minute. If the limiter itself fails the request is served. Any other failure → 503 `{ error: "The server could not answer. Try again." }`.

### `GET /api/health` (public; both)
200 `{ ok: true, version, featureLine, edition, db: "ok", storage: "ok", license: "ok"|"problem"|"n/a" }`, otherwise 503 with the same body (`db`/`storage` become `"down"`; a license problem makes `ok` false). `version` is `SMARTCARE_APP_VERSION` (e.g. `2027.1.3`) and `featureLine` is `SMARTCARE_FEATURE_LINE` or the first two parts of the version (`2027.1`); both `"unknown"` when the build does not say (ARCHITECTURE P2.13.4). It reveals no business data. Not behind the setup or license gates. Never rate limited (a probe must always get an answer); the DB and storage pings are cached for 5 seconds; `Cache-Control: no-store`. `license` is read from memory: `problem` covers no valid license and any license problem (wrong domain, revoked, superseded).

### Setup wizard (only while setup is incomplete; every call needs header `X-Setup-Code`)
| Method + path | Body | 200 response | Errors |
|---|---|---|---|
| `GET /api/setup/state` | none (no setup code needed) | `{ setupComplete: false, steps: { license: "done"\|"todo", domain, owner, firm, integrations, health }, appPublicUrl }` | 404 once complete |
| `POST /api/setup/license` | `{ licenseText }` | `{ lid, seq, firmLegalName, domains, modules, limits, updatesUntil, whiteLabel }` | 400 `LICENSE_INVALID { reason: "MALFORMED"\|"BAD_SIGNATURE"\|"UNKNOWN_KEY"\|"WRONG_EDITION" }`, 401 bad setup code |
| `POST /api/setup/domain` | `{ confirm: true }` | `{ appPublicUrl, licensed: true }` | 400 `LICENSE_INVALID { reason: "WRONG_DOMAIN", appPublicHost, licensedDomains }` |
| `POST /api/setup/owner` | `{ name, email, phone, password, mustChangePassword? }` (default false; true makes the owner choose a new password at first sign-in, for a hand-over) (password: at least 12 characters with letters and digits) | `{ ownerId }` | 400 VALIDATION (`fields.password`: "Password must be at least 12 characters." / "Password must contain both letters and digits."), 409 `OWNER_EXISTS`, 409 `EMAIL_IN_USE` |
| `PUT /api/setup/firm` | multipart: `name, address, phone, email, website?, logo?` | `{ firmId }` | 400 |
| `PUT /api/setup/integrations/whatsapp` | `{ phoneNumberId, accessToken, businessAccountId, appSecret, verifyToken, templateMap? }` or `{ skip: true }` | `{ configured: boolean }` | 400 |
| `PUT /api/setup/integrations/email` | `{ host, port, secure, user, password, from }` or `{ skip: true }` | `{ configured }` | 400 |
| `POST /api/setup/integrations/{whatsapp\|email\|storage}/test` | `{ to? }` | `{ ok: boolean, detail: string }` (an SMTP failure is always `detail: "Could not connect to the mail server"`) | 429 after 20 tests per hour |
| `GET /api/setup/health` | none | `{ checks: [{ name: "db"\|"replicaSet"\|"storage"\|"license"\|"clock"\|"whatsapp"\|"email", ok, detail }] }` | none |
| `POST /api/setup/complete` | none | `{ redirect: "/login" }` | 409 if license, owner or firm is missing |

After completion every `/api/setup/*` returns 404 (and in SaaS always). Before completion every other API returns `503 SETUP_REQUIRED` (except `/api/setup/*`, `/api/instance`, `/api/health`), **public routes included** (sign-in, sign-up, inquiries, tracking), and every page redirects to `/setup`. The API check reads `installState.setupCompletedAt` itself (it does not rely on the boot hook) and **fails closed**: if it cannot be read, the answer is `503 SETUP_REQUIRED`. The page redirect fails open (a DB error lets the page load), which is safe because the pages can do nothing without the API.

**Setup code.** Made at first boot (10 characters, shown as `XXXXX-XXXXX`; case and dash are ignored), valid 24 hours, kept only as a salted hash, never returned by any API. It is printed to the server log and written to `SETUP_CODE_FILE` (default `/data/setup-code.txt`); `npx tsx scripts/lic/print-setup-code.ts [--new]` shows it again (`--new` issues a replacement). Errors: `401 SETUP_CODE_INVALID`, `401 SETUP_CODE_EXPIRED` (a new code is then logged and written), `429` after 10 wrong codes from one address in 15 minutes or 50 in an hour for the whole server. Completing setup deletes the code.

**Other errors:** `409 SETUP_STEP_REQUIRED { step }` (domain before license), `409 OWNER_EXISTS`, `409 EMAIL_IN_USE`, `409 SETUP_INCOMPLETE { missing: ["license"|"owner"|"firm"] }` on complete, `400 VALIDATION { fields }`, `400 LICENSE_INVALID { reason }` (the license step also refuses `WRONG_DOMAIN` with `licensedDomains`, because the key is verified against `APP_PUBLIC_URL` when installed). With `SMARTCARE_LICENSE_FILE` set, the license step ignores `licenseText` and returns the file's license. Every wizard change is audited as `settings.update` by `system:setup` with no secret value.

### `GET /api/license` (OW, FA read-only view)
As built (R2). With a valid license:
```json
{ "status": "active", "lid": "LIC-2026-0007", "seq": 2, "kid": "sc-lic-2026-1", "issuedAt": "2026-12-10", "firmLegalName": "Acme Electronics Pvt Ltd",
  "domains": ["service.acme.example"], "modules": { "service-requests": true, "transport-challans": false, "…": false },
  "limits": [ { "resource": "employees", "limit": 25, "used": 9, "percent": 36 } ],
  "updatesUntil": "2027-12-10", "updatesActive": true, "whiteLabel": false, "appVersion": "2027.1.0", "version": "2027.1.0", "featureLine": "2027.1", "featureLineDate": "2027-01-15",
  "provider": { "name": "SmartCare Support", "email": "support@smarttcare.com", "phone": "+91 90000 00000" },
  "hosting": "self", "revocationCheck": false, "clock": null,
  "warnDays": 7, "problem": null, "hostProblemSince": null, "recoveryNotice": null, "tamperEvents": 0 }
```
- `problem` (or null): `{ code: "WRONG_DOMAIN"|"REVOKED"|"SUPERSEDED", since: ISO, phase: "warning"|"locked", lockoutOn: "YYYY-MM-DD"|null }`. `WRONG_DOMAIN` here is the boot-time `APP_PUBLIC_URL` mismatch; a request-host mismatch shows only as `hostProblemSince`.
- `clock` (or null): `{ suspect: true, reason: "BEHIND_LAST_SEEN"|"BEFORE_ISSUED" }` when the server clock is more than 24 h behind the last time it saw, or before the key's issue date. Informational: nothing locks. Each detection also writes one `tamper.detected` audit entry (kind `clock`, at most once a day); the web can show a banner from this field.
- `tamperEvents`: count of `tamper.detected` audit entries on the install.
- `version`, `featureLine` and `featureLineDate` (`null` when the build did not set it) describe the running build (US-017); `appVersion` is the same as `version`, kept for existing clients. `featureLine` is what `updatesUntil` covers (installable when `featureLineDate <= updatesUntil`); a patch build keeps its line, and the app never refuses to run because of it.
- With no valid license, only the **owner** can reach this route (FA gets 503 `LICENSE_INVALID`), and it returns `{ status: "unlicensed", lid: null, seq: null, kid: null, issuedAt: null, firmLegalName: null, domains: [], modules: {}, limits: [], updatesUntil: null, updatesActive: false, whiteLabel: false, appVersion, version, featureLine, featureLineDate, provider: null, problem: { code: "MISSING"|<LICENSE_INVALID reason>, since: null, phase: "locked", lockoutOn: null }, warnDays: null, hostProblemSince: null, recoveryNotice, tamperEvents }`.
`warnDays`: the license's warning window in days (`null` when there is no valid license); the banner computes the lock date from it. `hostProblemSince` (ISO or null): the first authenticated owner or firm-admin request from a host the license does not name (or a boot-time `APP_PUBLIC_URL` mismatch) starts the window; a forged Host from anyone else never sets it. The warning window runs from it, and it clears itself after 72 hours without any mismatching request once the boot check passes. `problem.code` can also be `SUPERSEDED` (a newer key exists for this license; install it): a notice with no lockout (`lockoutOn: null`), unlike `REVOKED`. `recoveryNotice` (`{ at, lid }` or null): the owner credentials were reset by a recovery token. The web shows a banner that **can be dismissed for the current browser session** (DECISIONS 2026-12-11; stored in `sessionStorage`, so it comes back in a new tab or a new browser session). The server returns `recoveryNotice` for 14 days after the redemption, then it is `null`.
- `hostProblemSince` detail: the stored start is written only by an authenticated OW/FA request (first writer wins, never moved later). Later mismatching requests update a last-seen time (at most every 10 minutes); the 72-hour quiet check runs at the next verification (boot or every 6 hours). Installing any new key also clears it. A wrong-host request is refused (503 `LICENSE_INVALID`, reason `WRONG_DOMAIN`) only after `hostProblemSince + warnDays`; the licensed host keeps working.

### `POST /api/license` (OW; paste new key, add-ons)
Body `{ licenseText }` (1-50,000 characters). 200 → the `GET /api/license` shape (modules apply within seconds, no restart). Errors: 400 `VALIDATION`, 400 `LICENSE_INVALID { reason: "MALFORMED"|"BAD_SIGNATURE"|"UNKNOWN_KEY"|"WRONG_EDITION"|"WRONG_FIRM"|"OLDER_THAN_INSTALLED"|"WRONG_DOMAIN", licensedDomains? }` (`licensedDomains` with `WRONG_DOMAIN`), 409 `LICENSE_FILE_MANAGED` (the server reads its license from `SMARTCARE_LICENSE_FILE`; replace the file instead). A refused key leaves the installed one in place. Installing a key raises `highestSeq` (never lowers it), clears any stored problem and is audited (`license.install`).
When the install is in license-problem state (no valid license, or a problem past its window), the owner can still sign in and call `/api/license` (GET, POST) and `/api/auth/*`; `/api/instance` and `/api/health` stay open to all. Every other API, including `/api/me/*` and the data export, answers 503 `LICENSE_INVALID` or 403 `ACCESS_BLOCKED`.

### `POST /api/license/recover` (public, rate-limited; SF only)
Body `{ token, newPassword, newEmail?, newPhone? }` (`token` ≤ 8,000 and `newPassword` ≤ 200 characters). 200 `{ ok: true }`.
- Reachable before sign-in and while the license has a problem (only the setup gate applies). SaaS: 404 `EDITION_NOT_AVAILABLE`. 10 requests per IP per hour → 429 with `Retry-After`.
- Errors: 400 `VALIDATION` (missing fields; `fields.newPassword` when it is not 12+ characters with letters and digits; `fields.newEmail` / `fields.newPhone` when malformed); 400 `{ code: "RECOVERY_INVALID", reason: "BAD_SIGNATURE"|"WRONG_LICENSE"|"WRONG_DOMAIN"|"EXPIRED"|"USED" }` (`WRONG_LICENSE` also when the install has no valid license at all: recovery needs an `active` license, which a wrong-domain, revoked or superseded one still is); 409 `EMAIL_IN_USE` (another account has `newEmail`); 409 `OWNER_MISSING`. Input errors never consume the token.
- On success: the owner's password (and email/phone if given) is set, `mustChangePassword` is cleared, `passwordChangedAt` is set (every older session token of the owner is then refused with 401), the nonce is used up, `recovery.redeem` and `recovery.notify` are audited, the old owner contact is notified (see `recovery-token` in L3), and `recoveryNotice` is set.

### Owner administration (OW)
| Method + path | Purpose | Body → response |
|---|---|---|
| `GET/POST /api/owner/admins`, `PUT /api/owner/admins/[id]`, `PUT /api/owner/admins/[id]/status`, `PUT /api/owner/admins/[id]/password` | firm-admin accounts | same shapes as `firm-admin/employees` (name, email, phone, password). Passwords set here must be at least 12 characters with letters and digits (400 `VALIDATION { fields.password }`); a created or reset admin gets `mustChangePassword: true`. Only `role: firmAdmin` accounts of the owner's firm can be targeted (404 otherwise); the owner account never can |
| `GET /api/owner/settings/integrations` | integration status | `{ whatsapp: { configured, source: "settings"\|"env", phoneNumberId, businessAccountId, tokenLast4, secrets: { accessToken, appSecret, verifyToken: "set"\|"not set" }, templateMap: { [logicalName]: { name, language } } }, email: { configured, source, host, port, secure, user, from, secrets: { password: "set"\|"not set" } }, storage: { ok, publicUrl } }` (secret values are never returned) |
| `PUT /api/owner/settings/integrations/{whatsapp\|email}` | partial update: a blank or missing secret keeps the stored one. WhatsApp: `{ phoneNumberId, businessAccountId, accessToken, appSecret, verifyToken, templateMap? }` (a first save needs `phoneNumberId` and `accessToken`; `templateMap` overrides only the logical names the code uses: `rma_generation, service_request_item_update, delivery, service_request_info_update_rma, service_closure_otp, onsite_request_created, onsite_engineer_assigned, onsite_request_closed, onsite_engineer_assignment_internal, uniq_replacement_stock_cycle, direct_stock_bill, recovery_notice`; `recovery_notice` defaults to `smartcare_recovery_notice` / `en`, body `{{1}}` UTC date and time, `{{2}}` license id). Email: `{ host, port, secure?, user?, password?, from }` | `{ configured }`. 400 `VALIDATION { fields }`; 409 `SETTINGS_KEY_MISSING` (no `SETTINGS_ENCRYPTION_KEY` on the server: nothing is stored); each change is audited (`settings.update`, no secret values) |
| `POST /api/owner/settings/integrations/{whatsapp\|email\|storage}/test` | body `{ to? }` (mobile number for WhatsApp, address for email; omitted = connection check only) | `{ ok, detail }`, always 200; `detail` never holds a secret. Every SMTP failure has the same `detail`, "Could not connect to the mail server", so the test cannot tell an open port from a closed one or a bad login from a bad host. Rate limited (20 per hour per owner, 429) |
| `GET /api/owner/settings/tally` | Tally collections of this install | `{ available: string[], collections: string[] \| "all" }` (`available` is empty while Tally is not connected) |
| `PUT /api/owner/settings/tally` | `{ collections: string[] \| "all" }` (names must be in `available`) | `{ collections }`; the literal `"all"` is stored as is and means no filter in Tally Billing |
| `PUT /api/owner/settings/branding` | multipart `firmName?, logo?, email?, phone?, address?` (the last three are the firm contact shown on the public pages; logo: PNG, JPG or WebP only, 2 MB max, type checked from the file's first bytes; **SVG is refused** (400 `VALIDATION { fields.logo: "Use a PNG, JPG or WebP image." }`); the same rule applies to the wizard's firm step) | `{ branding: { firmName, logoUrl, poweredBy, contact: { email, phone, address } } }` (`poweredBy` follows the license and cannot be set) |
| `POST /api/firm-admin/service-center-accounts` (OW, FA; SF) | SC login for an address-book partner | `{ serviceContactId, name, phone, email?, password }` → 201 `{ userId }` |
| `GET /api/firm-admin/inquiries`, `PUT /api/firm-admin/inquiries/[id]` (OW, FA; SF, M3) | firm's own inquiries inbox | same shapes as `master-admin/inquiries` |
| `/api/firm-admin/whatsapp/{conversations, conversations/[waId], directory, media/[mediaId], send-text, send-template, templates, webhook-health}` (OW, FA; SF, M18) | firm's own WhatsApp inbox, sending from the install's own number | same shapes as `master-admin/whatsapp/*`. As built there is no web UI for it yet |

**WhatsApp media** (`firm-admin/whatsapp/media/[mediaId]` in SF and `master-admin/whatsapp/media/[mediaId]` in SaaS): the sender's content type is never trusted. Only `image/jpeg`, `image/png`, `image/webp`, `image/gif`, `video/mp4`, `video/3gpp`, `audio/*` and `application/pdf` are sent inline with their own type; everything else is sent as `application/octet-stream` with `Content-Disposition: attachment`. Every media response has `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'` and `Cache-Control: private, max-age=3600`.

**Sign-in codes on a single-firm install** (`auth/send-otp`, `auth/forgot-password/send`, `auth/login-otp/send`, the phone-change code): WhatsApp when set up, then email (SMTP) when set up and the person has an address, otherwise `503 { code: "NO_AUTH_CHANNEL", error: "Ask your administrator..." }` and no code is stored. A code sent by email adds `channel: "email"` and `maskedEmail` to the success body (WhatsApp responses are unchanged). A successful password reset sets `mustChangePassword: false`. SaaS keeps WhatsApp only.

**Password rule for owner and firm admins (SF only):** at least 12 characters with letters and digits, on every path that sets their password: the wizard's owner step, `owner/admins` create and reset, `profile/update`, `auth/forgot-password/reset` (OTP reset) and the recovery token. A shorter password is 400 (`VALIDATION` with `fields.password` / `fields.newPassword` where the route has fields). All other roles, and every role in SaaS, keep the 6-character minimum.

### Data export (both editions; FA, OW; allowed in read-only)
- `POST /api/firm-admin/exports` → 202 `{ id, status: "queued" }`. Errors: 409 `EXPORT_RUNNING { id? }` (one export per firm at a time; a job with no heartbeat for 30 minutes is marked failed and no longer blocks), 429 `EXPORT_LIMIT` with `retryAfterSeconds` (at most **3 exports per firm per 24 hours**, `EXPORT_MAX_PER_DAY`), 503 `EXPORT_DISK_LOW` (less than 5 GB free in the staging folder; nothing is queued).
- Single-firm: the OWNER can use all four export routes even while the license is missing, invalid or locked out (PRD Q11); the firm admin and every other route stay blocked.
- `GET /api/firm-admin/exports` → `{ exports: ExportView[] }`, the firm's latest 10, newest first.
- `GET /api/firm-admin/exports/[id]` → `ExportView = { id, status: "queued"|"running"|"ready"|"failed"|"expired", createdAt, bytes?, downloadUrl?, expiresAt?, counts?: Record<string, number>, error? }`. `downloadUrl` (only when `ready`) is this app's own route, never a storage URL. 404 for another firm's export.
- `GET /api/firm-admin/exports/[id]/download` → the zip streamed through the app (`application/zip`, `Content-Disposition: attachment`, `Cache-Control: no-store`). 404 if not this firm's, not ready, or expired.
- Behaviour (as built, ARCHITECTURE P2.11.6): the zip is kept in a **private bucket** (`STORAGE_PRIVATE_BUCKET`, default `<bucket>-private`), never the public one. It expires after **7 days**; an hourly sweep deletes expired zips (started at boot in SF, on first use in SaaS), and a new ready export replaces the firm's previous zip. Stored files go in only while their total is under 2 GB (the rest are listed in `files.csv` with a reason); a finished zip over **3 GB** (`EXPORT_ZIP_MAX_BYTES`) fails with `error: "The export is too large to build in one go. Contact support."`. Passwords, password hashes, API keys, secrets, tokens and one-time codes (`otp*`, `*Otp*`, e.g. live closure OTPs) are removed from every collection at any depth. Only files stored under the firm's own id are included; in SaaS, older files without a firm id in their path are included when one of the firm's own records links to them, and `files.csv` marks them "older path, attributed by this firm's own record".
- SF: during a license lockout (no valid license, or a problem past its window) the export routes answer 503 `LICENSE_INVALID` like other business APIs.

### `POST /api/customer/pre-service-requests` (CU; single-firm change, R3)
Body `{ firmId?, servicedProducts: [...] }` -> 200 `{ message, preRmaCode, expiresIn }`. SaaS: `firmId` is required (400 `Missing required fields (firmId, servicedProducts).`), unchanged. Single-firm: `firmId` is optional; when absent (or `null` or `""`) the install's own firm is used; when present it must be the string id of that firm, else 400 `{ error: "Invalid firm." }` (a number, object or array is also a 400). The mobile pre-RMA screen need not show a firm picker.

### Mobile connect helper (OW, FA; both editions)
`GET /api/firm-admin/connect-qr` → `{ "qrText": "https://service.acme.example/connect?s=https%3A%2F%2Fservice.acme.example&c=ACME7Q", "directoryCode": "ACME7Q" }`. On SaaS it returns the smarttcare.com origin with no code (`directoryCode: null`, no `c` in `qrText`).
- Single-firm: the origin is that of `APP_PUBLIC_URL` (never the request's Host header); `directoryCode` is the code in the verified license, `null` when the license has none or is not valid (then `c` is left out). 503 `{ error, code: "PUBLIC_URL_MISSING" }` when `APP_PUBLIC_URL` is unset or not a web address, and 503 `{ error, code: "PUBLIC_URL_NOT_HTTPS" }` when it is not `https://` (the store app only connects securely; `http://localhost` is accepted outside production, for development). So the owner never gets a QR the app would refuse. The web page should show the `error` text. `Cache-Control: no-store`. Roles OW and FA; allowed in read-only access. Added to the route table in both editions.

## L5. Unchanged-route behaviour by edition (summary)

| Routes | SaaS | Single-firm |
|---|---|---|
| `master-admin/*` (all 30 route files), `firm-admin/transactions`, `cron/*` | as today, plus L2 | 404 `EDITION_NOT_AVAILABLE` |
| `auth/register` firm/SC paths, `public/inquiries` → Founder | as today | 404 / goes to the firm's own inquiries (M3) |
| `auth/register` customer path, `customer/*` | as today, filtered by firm M2 | needs M2 |
| `service-center/*` | filtered to firms with M11 | needs M11 |
| `whatsapp/webhook` | Founder WABA | firm WABA, verified with the install's own app secret. Single-firm: it answers 200 `{ status: "ignored" }` and stores nothing (a log line is written) until setup is complete and the license is active with M18 (whatsapp-notifications); SaaS is unchanged |
| Public routes (`auth/register`, `public/*`, `customer` sign-up, inquiries) | as today | setup gate, license gate and (all four pass their request headers: sign-up, inquiries, public firm list, public tracking) the wrong-host check run first: 503 `SETUP_REQUIRED` / `LICENSE_INVALID` with no reason |
| `auth/login`, `auth/login-otp/*`, `auth/forgot-password/*`, `auth/send-otp`, `license/recover` | as today | setup gate only, so they work while the license has a problem |
| `public/firms` | firms with M2, not blocked | the single firm |
| `public/service-requests/[rma]` | firm needs M3, not blocked | needs M3 |
| `setup/*`, `license*`, `owner/*`, `firm-admin/{inquiries,whatsapp,service-center-accounts}` | 404 | as L4 |
