# SmartCare: architecture as it is (onboarding)

Status: describes `master` at `11ac843` (2026-12-10). Read-only survey; no code was changed.
Companion docs: `docs/API.md` (index into the root `API_REFERENCE.md`), `docs/MODULES.md` (feature module catalogue, gate points, switches, multi-firm behaviour, deployment values).

This file has two parts. **Part 1 (sections 1-13)** describes the system as it is and is unchanged. **Part 2 (sections P2.0-P2.20, at the end)** is the target design for initiative LIC (modular features, subscription plans, lifetime single-firm edition). Work breakdown: `docs/PLAN.md`. API contract for LIC: `docs/API.md`, section "LIC API changes".

---

## 1. Overview

SmartCare is a multi-firm service / RMA tracking platform for electronics distributors and their repair partners. One deployment (smarttcare.com) serves many firms. Every firm has its own staff, customers, products, stock and documents; a platform owner ("master admin") onboards firms, sells them a plan, and runs a shared WhatsApp Business number that sends notifications on every firm's behalf.

Two clients talk to one backend:

- **Web app + API**: one Next.js 16 project at the repo root. Pages are client-rendered React dashboards (one per role); the API is Next.js route handlers under `app/api/**`.
- **Mobile app**: Flutter app in `smart_care_flutter/`, published to the stores as "SmartCare" (`com.smarttcare.smartcare`). It calls the same `/api/**` routes with a Bearer token.

```mermaid
flowchart LR
  subgraph Clients
    W[Web browser<br/>Next.js client dashboards]
    M[Flutter app<br/>smart_care_flutter]
    P[Public visitors<br/>/home /track /register]
  end
  subgraph VPS["Founder VPS (behind Cloudflare)"]
    N[Next.js 16 server<br/>pages + app/api route handlers]
    DB[(MongoDB: main DB<br/>MONGODB_URI / MONGODB_DB)]
    TDB[(MongoDB: Tally DB<br/>MONGODB_TALLY_URI / _DB)]
    S3[(MinIO bucket 'smart-care'<br/>storage.smarttcare.com)]
  end
  META[Meta WhatsApp Cloud API<br/>graph.facebook.com]
  CM[ChatMitra API<br/>optional alt provider]
  CRON[External scheduler<br/>calls /api/cron/*]
  TALLY[Tally Connector on the Tally PC<br/>pushes sales bills over HTTPS,<br/>see TALLY_CONNECTOR.md]

  W -- cookie 'token' --> N
  M -- Bearer JWT --> N
  P --> N
  N --> DB
  N --> TDB
  N --> S3
  N -- templates / text --> META
  N -. provider=chatmitra .-> CM
  META -- webhook POST /api/whatsapp/webhook --> N
  CRON -- Bearer CRON_SECRET --> N
  TALLY --> TDB
  W -. PDF / photo links .-> S3
  M -. PDF / photo links .-> S3
```

## 2. Stack (as found)

| Layer | Choice | Notes |
|---|---|---|
| Web framework | Next.js 16.3.8 (App Router), React 19 | Pages are `"use client"` role dashboards. `next.config.mjs` sets `typescript.ignoreBuildErrors: true`, so type errors do not fail the build. No `middleware.ts`/`proxy.ts`. |
| Language | TypeScript (web/API), Dart 3.11 (mobile) | |
| UI | Tailwind CSS 3 + shadcn/ui (Radix) in `components/ui/`, lucide icons, recharts, sonner | `components.json` is the shadcn config. |
| API | Next.js route handlers (`app/api/**/route.ts`), wrapped by `withAuth` (`lib/handlers/api-handler.ts`) | 161 route files. |
| Database | MongoDB via the official `mongodb` driver (`lib/mongodb.ts`) | `mongoose` is in `package.json` but not imported anywhere. No schema layer: `lib/models/*.ts` are TypeScript interfaces only. Transactions (serial anchors, transfers) need a replica set. |
| Second database | Separate MongoDB "Tally" DB (`lib/tally-mongodb.ts`) | Searched by Tally Billing; filled by the Tally Connector through `/api/integrations/tally/**` (`docs/TALLY_CONNECTOR.md`). Older bills came from a one-off XML importer outside this repo. |
| Object storage | MinIO (S3 compatible), bucket `smart-care` | `lib/services/upload.service.ts` (photos, bills), `lib/pdf-utils.ts` (generated PDFs). Objects are publicly readable by URL. |
| Auth | JWT HS256 via `jose`, bcrypt password hashes | See section 5. |
| Messaging | WhatsApp Cloud API (Meta), optional ChatMitra relay | `lib/whatsapp-utils.ts`, `lib/services/whatsappInbox.service.ts`. No email sending exists anywhere. No push notifications (FCM/APNs); the mobile app polls. |
| Documents | jsPDF + jspdf-autotable + jsbarcode (server-side PDFs), `xlsx-js-style` (client-side Excel) | `lib/pdf-utils.ts`, `lib/export-*.ts`. `canvas` is a native dependency. |
| Tests | Vitest 4 (`tests/ws/**`), plain Node `.mjs` black-box scripts (`tests/security`, `tests/ws-e2e`, `tests/mobile`), Flutter `flutter test` + `integration_test` | Section 9. |
| Mobile | Flutter, `provider`, `http`, `flutter_secure_storage`, `mobile_scanner`, `camera`, `excel` | `smart_care_flutter/pubspec.yaml`. |
| Hosting | Founder VPS behind Cloudflare; MongoDB and MinIO on the same VPS (DECISIONS 2026-10-09) | README still describes Vercel/v0 (stale). No CI (`.github/` does not exist). |

## 3. Repository layout

```
/                         Next.js project root (package.json, next.config.mjs, tsconfig.json, vitest.config.mts, eslint.config.mjs,
                          tailwind.config.ts, postcss.config.mjs, components.json, .env.example, .gitguardian.yaml)
├─ app/
│  ├─ page.tsx            Role switch -> dashboard (same switch duplicated in app/dashboard/page.tsx)
│  ├─ dashboard/          Role switch -> dashboard
│  ├─ home/               Marketing landing page (components/homepage/*)
│  ├─ register/           Public sign-up (firm / service center / customer) + inquiry form
│  ├─ track/              Public RMA tracking by code
│  ├─ privacy, privacy-policy, terms, terms-of-service, support, data-deletion, delete-account/   Legal/store pages
│  └─ api/                All API route handlers (see docs/API.md)
├─ components/
│  ├─ dashboards/         7 role dashboards (master-admin, firm-admin, employee, engineer, branch, service-center, customer)
│  ├─ modals/             ~70 create/edit/detail dialogs
│  ├─ on-site/            On-site sub-panels (branch stock, transfers, service centers, grouped tickets)
│  ├─ serial-anchor/      Purchase-date anchor UI
│  ├─ homepage/           Marketing sections (pricing, brands, contact)
│  ├─ ui/                 shadcn primitives
│  └─ *.tsx               Shared views: stock-view, transport-challan-view, tally-billing-view, collections-report-view,
│                         whatsapp-inbox-view, pending-signups-view, login-form, auth-provider, legal-page
├─ hooks/                 use-serial-anchor, use-toast, use-mobile
├─ lib/
│  ├─ handlers/           api-handler.ts (withAuth), on-site-flow.ts
│  ├─ models/             TypeScript interfaces per collection
│  ├─ security/           firm-scope, caller, session-cookie, rate-limit, otp, validation, client-ip, selection-token, http
│  ├─ services/           Business logic, one file per domain (~45 files)
│  ├─ utils/              Pure helpers (on-site rules, phone, serial keys, RMA codes, service charges)
│  ├─ pdf-utils.ts        All server-generated PDFs
│  ├─ export-*.ts         Client-side Excel exports
│  ├─ whatsapp-utils.ts   WhatsApp sending (Meta / ChatMitra)
│  ├─ permissions.ts      Employee module permission keys
│  ├─ mongodb.ts, tally-mongodb.ts, auth.ts (legacy dup of auth.service), types.ts
├─ scripts/               Maintenance/backfill/check scripts + scripts/dev/start-test-replset.sh
├─ tests/                 ws (vitest), ws-e2e, security, mobile harnesses
├─ public/                logo.png, brand logos (zoel, hikvision, dahua, cp, prama), placeholders
├─ styles/                globals.css
├─ smart_care_flutter/    Flutter app (lib/, test/, integration_test/, android/, ios/, web/, windows/, legacy_reference/)
├─ docs/                  Agent-team docs (this file, API.md, MODULES.md, DECISIONS, TASKS, STATUS, reviews)
├─ API_REFERENCE.md       Authoritative endpoint reference (96 KB)
└─ migrate.js, _challan_analysis_out.txt   Old one-off leftovers at root (tracked)
```

Untracked local-only items on disk (not in git): `smartcare_mobile_design/` (design prototype), `SmartCare_Customer_Presentation.pptx`, `build/`, `.tmp/` (test replica set data), `.next/`.

## 4. Roles

Defined in `lib/models/user.model.ts:10` and enforced by `withAuth(handler, roles, permission?)`.

| Role | Who | firmId | Web dashboard | Flutter entry |
|---|---|---|---|---|
| `masterAdmin` | Platform owner (Founder). Manages all firms, plans, sign-ups, WhatsApp. Its password also unlocks any account ("master override" login, section 5). | null | `components/dashboards/master-admin-dashboard.tsx` | `dashboard/master_admin/master_admin_shell.dart` |
| `firmAdmin` | Owner/admin of one firm (`firms.type = 'distributor'`). Full access inside the firm. | firm | `firm-admin-dashboard.tsx` | `dashboard/firm/firm_shell.dart` (`employeeMode: false`) |
| `employee` | Firm office staff. Access narrowed per module by `users.permissions` (`lib/permissions.ts`). | firm | `employee-dashboard.tsx` | `firm_shell.dart` (`employeeMode: true`) |
| `engineer` | Field engineer for on-site and installation jobs. May belong to an on-site branch (`branchId`). Extra flag `permissions: ['on-site-create']` lets them open tickets. | firm | `engineer-dashboard.tsx` | `dashboard/engineer/engineer_home.dart` |
| `branchManager` | Manager of one on-site "service center" (branch, `onSiteBranches`). Sees that branch's tickets, engineers, stock, transfers. | firm (+ branchId) | `branch-dashboard.tsx` | `dashboard/branch/branch_shell.dart` |
| `service-center` | External repair partner (its own `firms` doc with `type: 'service-center'`). Receives items from any firm via transport challans; matched to firms' address-book rows by phone number. | its own "firm" | `service-center-dashboard.tsx` | `dashboard/service_center/service_center_home.dart` |
| `customer` | End customer. Self-registers; sees RMAs of every firm whose `contacts` row has their phone; creates pre-RMA codes for a chosen firm. | null | `customer-dashboard.tsx` | `dashboard/customer/customer_home.dart` |

Naming trap: "service center" means two different things. (1) role `service-center` = an external repair partner company that receives transport challans (multi-firm). (2) on-site "Service Centers" in the firm/employee on-site tab = `onSiteBranches` run by a `branchManager` (one firm's own branches). Keep these apart in any modularization.

## 5. Auth and session model

- **Login** (`app/api/auth/login`, `lib/services/login.service.ts`): identifier (email or phone) + password, bcrypt compare. A phone shared by several accounts returns a signed `select_user` choice (`lib/security/selection-token.ts`). OTP login over WhatsApp (`auth/login-otp/*`, `lib/services/loginOtp.service.ts`). Forgot-password over WhatsApp OTP (`auth/forgot-password/*`).
- **Token**: JWT HS256, 1 day (`login.service.ts:104-106`), secret `JWT_SECRET_KEY`. Payload = `DecodedToken` (`lib/models/user.model.ts:30`): id, role, firmId, firmName, branchId, permissions, `isGracePeriod`, `gracePeriodEndDate`, `masterOverride`, `impersonatedBy`.
- **Transport**: web gets an httpOnly `token` cookie (`lib/security/session-cookie.ts`, `sameSite: lax`) and also keeps token + user in `localStorage` (`components/auth-provider.tsx:40,72`) for UI state. Mobile stores the token in `flutter_secure_storage` and sends `Authorization: Bearer`.
- **Per-request check** (`lib/handlers/api-handler.ts`): Bearer first, cookie second; verify JWT; then **re-read role, status, permissions, firmId, branchId from `users`** on every call (so deactivation and permission changes take effect immediately); role allow-list; optional employee module permission (any-of). Line 100 is an empty placeholder: `// 6. (Future) Subscription logic will go here`.
- **Master override**: on login, if the password does not match the account but matches any active master admin's password, the login succeeds as that user with `masterOverride: true` and `impersonatedBy` (`login.service.ts:27-40, 141-160`), audited in `loginAuditLogs`. Sensitive profile actions refuse override sessions (`app/api/profile/*`).
- **Subscription expiry at login** (`login.service.ts:56-74`): if the firm's `subscriptionExpiryDate` is past, a 5-day grace flag is set; after grace, the firm is set `inactive` and **all its users are set `inactive`**, and login fails.
- **Sign-up**: `POST /api/auth/register`. Public firm / service-center sign-ups create a `pending` user + firm awaiting master-admin approval (DECISIONS 2026-10-09). A signed-in master admin calling the same route creates active accounts (`lib/security/caller.ts`). Customer sign-up needs a WhatsApp OTP (`auth/send-otp`).
- **Rate limits**: Mongo-backed counters in `rateLimits` with TTL (`lib/security/rate-limit.ts`); client IP from `CLIENT_IP_HEADER` (`lib/security/client-ip.ts`).

## 6. Multi-tenancy (how firm scoping works)

- Tenancy key is `firmId` (ObjectId) on almost every business document (contacts, products, companies, serviceRequests, transportChallans, replacementStock, directStockBills, onSiteRequests, onSiteBranches, branch*, installations, repairCycles, serialPurchaseAnchors, notifications, transactions, service_contacts, preServiceRequests).
- **Source of truth is the token's firmId, re-read from the DB by `withAuth`.** About 53 route files read `token.firmId` directly and pass it into services; services filter every query with `{ firmId: new ObjectId(firmId) }` (36 service files take a `firmId`). Request bodies' firmId is ignored for firm roles.
- `lib/security/firm-scope.ts` (`scopedFirmId`) is the explicit helper: firm admin always gets its own firm, master admin must name one (`FIRM_REQUIRED`). Today it is only used by the 3 serial-anchor admin routes (`firm-admin/serial-anchors/{placeholders,exceptions,grandfathered/review}`). Everything else is scoped ad hoc in each route/service.
- Branch scoping for on-site (`lib/utils/on-site-roles.ts`, `lib/services/onSiteBranch.service.ts`): branch managers and branch engineers see only their `branchId`.
- Deliberately cross-firm paths (see MODULES.md section B): master-admin routes, service-center role (phone join to `service_contacts`/`contacts`), customer role (phone join to `contacts`), public RMA tracking (RMA codes are globally unique, `lib/utils/rma-code.ts`), public firm list, WhatsApp inbox/webhook, global user uniqueness by email/phone at sign-up.
- Per-firm counters in `counters` are keyed `<kind>:<firmId>:<year>` (on-site `OS-YYYY-nnnn`, installation, transport challan, branch transfer `BT-YYYY-nnnn`); PDFs are stored under `<folder>/<firmId>/...`.
- Tests: `tests/ws/tenancy-concurrency.test.ts`, `tests/security/b_data.mjs`.

## 7. Data model

### Main DB collections (from code)

| Collection | Model file | Purpose / key relations |
|---|---|---|
| `users` | `user.model.ts` | All accounts, `role`, `status` (active/inactive/pending/rejected), `firmId`, `branchId`, `permissions[]`. |
| `firms` | `firm.model.ts` | Tenant. `type` distributor/service-center, `adminId`, `subscriptionTier` (basic/advanced), `subscriptionStatus`, `subscriptionExpiryDate`, `monthlyRequestCount`, `enableWhatsApp`, `accessibleTallyCollections[]`. Fields used in code but missing from the interface: `serialAnchorMode` (off/shadow/on/inherit), `anchorPlaceholderSerials[]`. |
| `contacts` | `contact.model.ts` | Firm's customers/dealers (and legacy `type: service_center` rows). Customer portal joins by phone. Production has a unique `{ firmId, phone }` index that no app code creates. |
| `service_contacts` | `serviceContact.model.ts` | Firm's address book of external service centers (transport challan targets). |
| `companies` | `company.model.ts` | Brands; `commonStatusDetails` per status. |
| `products` | `product.model.ts` | Product models per firm/company. |
| `serviceRequests` | `serviceRequest.model.ts` | RMA jobs: `rmaCode`, `contactId`, `servicedProducts[].items[]` with per-item status, `statusUpdates[]`, `pendingOtp`, payments, PDF URLs. |
| `deletedServiceRequests` | (inline) | Snapshot of deleted RMAs (deletion log). |
| `preServiceRequests` | `preServiceRequest.model.ts` | Customer-made pre-RMA codes for a chosen firm. |
| `transportChallans` | `transportChallan.model.ts` | Shipments of RMA items / stock to external service centers and their receipt. |
| `repairCycles` | `repairCycle.model.ts` | One open/closed cycle per subject sent out on a challan. |
| `replacementStock` | `replacementStock.model.ts` | Firm's replacement units (available/used/unrepaired). |
| `directStockBills` | `directStockBill.model.ts` | Direct sales of replacement stock with invoice PDF. |
| `onSiteRequests` | `onSiteRequest.model.ts` | On-site tickets: assignment, visits/photos, warranty, part requests, DOA requests, closure, payment. |
| `onSiteBranches` | `onSiteBranch.model.ts` | Firm's on-site service centers (branches), pincodes. |
| `branchParts`, `branchUnits`, `branchStockMovements`, `branchTransfers` | `branchStock.model.ts` | Branch spare parts, replacement units, movement ledger, transfers firm<->branch. |
| `installations` | `installation.model.ts` | Installation jobs (36-month warranty constant). |
| `serialPurchaseAnchors`, `serialAnchorBackfillRuns` | `serialPurchaseAnchor.model.ts` | Purchase-date anchor per serial; backfill audit. |
| `notifications` | `notification.model.ts` | Per-user in-app alerts (`kind`: rma/onsite/challan/inquiry/system/directStockBill). |
| `inquiries` | `inquiry.model.ts` | Public contact / registration requests, account-deletion requests. |
| `transactions` | `transaction.model.ts` | Subscription payments recorded by master admin (receipt PDF). |
| `whatsapp_messages`, `whatsapp_contacts`, `whatsapp_meta` | (in `whatsappInbox.service.ts:54-56`) | WhatsApp inbox log, contacts, webhook health. |
| `systemSettings` | (in `settings.service.ts`) | Global WhatsApp provider (meta/chatmitra). |
| `counters` | (inline) | Per-firm yearly sequences. |
| `registrationOtps`, `loginOtps`, `passwordResetOtps`, `phoneChangeOtps` | `registrationOtp.model.ts` / inline | OTP stores. |
| `rateLimits` | (in `rate-limit.ts`) | Rate-limit counters (TTL). |
| `loginAuditLogs` | (inline in `login.service.ts`) | Master-override login audit. |

Indexes are created lazily in code (`lib/services/branchIndexes.ts`, `serialAnchor.service.ts:104 ensureAnchorIndexes`, rate-limit TTL) and by `scripts/ensure-security-indexes.js`. There is no migration framework.

### Tally DB (`lib/tally-mongodb.ts`)

Separate connection (`MONGODB_TALLY_URI`, `MONGODB_TALLY_DB`). Each collection holds one Tally company's vouchers (fields like `party_name`, `voucher_number`, `items.serial_numbers`). The master admin lists all collection names (`/api/master-admin/tally-collections`) and assigns some to a firm (`firms.accessibleTallyCollections`); `/api/tally/billing-data` runs a `$unionWith` search across only those. The collections are filled by the Tally Connector (`docs/TALLY_CONNECTOR.md`): its token, state and runs are in `tallyConnections` and `tallySyncRuns` in the main database. `lib/services/tally-api.service.ts` (TallyPrime HTTP client, env `TALLY_API_URL`, `TALLY_COMPANY_NAME`) is not imported anywhere (dead code today).

## 8. External services and background work

| Service | Where | Notes |
|---|---|---|
| WhatsApp Cloud API (Meta) | `lib/whatsapp-utils.ts` (send), `lib/services/whatsappInbox.service.ts` (log, templates, webhook), `app/api/whatsapp/webhook` | One platform WABA number for all firms. Approved template names hard-coded in code (e.g. `rma_generation`, `service_request_item_update`, `delivery`, `service_request_info_update_rma`, `service_closure_otp`, `onsite_request_created`, `onsite_engineer_assigned`, `onsite_request_closed`, `direct_stock_bill`). Firm-level switch `firms.enableWhatsApp` gates customer notifications (not auth OTPs). |
| ChatMitra | `lib/whatsapp-utils.ts:39-61` | Alternative provider chosen globally in `systemSettings` via master-admin WhatsApp settings. |
| MinIO | `lib/services/upload.service.ts`, `lib/pdf-utils.ts` | Bucket `smart-care` (hard-coded). Public URLs. See MODULES.md C for hard-coded host and an inverted SSL flag. |
| PDF generation | `lib/pdf-utils.ts` | RMA slip, delivery challan, transport challan, subscription receipt, field service report (FSR), direct stock bill invoice. Footer "Powered by Smart Care". |
| Excel exports | `lib/export-service-requests.ts`, `lib/export-stock.ts`, `lib/export-transport-challans.ts`, `lib/export-workbook.ts` (browser-side); Flutter `core/rma_export.dart`, `core/challan_export.dart` | No server endpoint. |
| Cron | `app/api/cron/reset-monthly-counts` (GET, `Authorization: Bearer $CRON_SECRET`) | Resets `monthlyRequestCount` for all firms. Comment says Vercel Cron; production is a VPS and no scheduler config exists in the repo, so who calls it in production is unknown (open question). |
| Tally Connector | external program (Quote Manager repository), on the Tally PC | Reads TallyPrime and pushes to `/api/integrations/tally/status` and `/push` with a connector token; this app writes the sales bills to the Tally DB. `docs/TALLY_CONNECTOR.md`. |

## 9. Running and testing locally

### Web/API

1. Node 22 (`@types/node ^22`), `npm install` (lockfile `package-lock.json`; a stray `pnpm-lock.yaml` also exists). `canvas` and `bcrypt` are native.
2. `cp .env.example .env.local` and fill values. Required at import time (the module throws if missing): `MONGODB_URI`, `MONGODB_DB` (`lib/mongodb.ts`), `MONGODB_TALLY_URI`, `MONGODB_TALLY_DB` (only routes that import `lib/tally-mongodb.ts`), `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` (anything importing upload/pdf utils, i.e. most of RMA and on-site), `JWT_SECRET_KEY`.
3. `npm run dev` (port 3000). `npm run build && npm start` for production. `npm run lint` (eslint; about 768 pre-existing errors per TASKS T-004).
4. Never point a dev server at production MongoDB/MinIO.

### Tests

| Suite | Command | Needs |
|---|---|---|
| Vitest (`tests/ws/**/*.test.ts`) | `scripts/dev/start-test-replset.sh start` then `npm test` (or `npm run test:ws`) | Local single-node replica set on 27018 (`mongodb://127.0.0.1:27018/?replicaSet=rs0`). `vitest.config.mts` refuses non-local URIs and DB names not ending in `_test`; DB is wiped between tests. Covers serial anchors, on-site, replacement, tenancy, challans. |
| Security black-box (`tests/security/*.mjs`) | see header of `tests/security/run-all.sh`: mongod on 27099, `node tests/security/mocks.mjs &`, `. tests/security/env.sh && npx next dev -p 3100 &`, then `sh tests/security/run-all.sh` | Mocks for WhatsApp Graph (4010) and MinIO (4011). |
| WS e2e (`tests/ws-e2e/*.mjs`) | `. tests/ws-e2e/env.sh`, `node tests/ws-e2e/seed.mjs`, `npx next dev -p 3300`, run the `*-e2e.mjs` file | Replica set on 27018. |
| Mobile contract (`tests/mobile/*.mjs`) | `node tests/mobile/prepare.mjs` (seeds throwaway DB, writes jobs.json) then on-device tests | Used with Flutter integration tests. |
| Flutter unit/widget | `cd smart_care_flutter && flutter test` ; `flutter analyze` | ~30 test files in `test/`. |
| Flutter on-device | `flutter test integration_test/<file>` | Device/emulator; debug build can override API server on the login screen. |
| Ad-hoc checks | `npx tsx scripts/check-*.ts` | Local throwaway DB only. |

### Mobile

`cd smart_care_flutter && flutter pub get && flutter run`. Release builds always use `https://smarttcare.com` (`lib/core/api_client.dart:166`); only debug builds honour a server override (`lib/core/session.dart:79-85`, login screen "API server" field).

## 10. Conventions

- Route handler shape: `export const GET = withAuth(handler, [roles], 'permission-key' | [keys])`; handlers call `lib/services/*` and translate errors (`HttpError` in `lib/security/validation.ts`, `OnSiteFlowError` in `lib/services/on-site-flow-error.ts`).
- Firm scoping: always from `token.firmId`; new admin routes should use `scopedFirmId`.
- Input validation: hand-written helpers in `lib/security/validation.ts` (zod is installed but barely used).
- Notifications: in-app events in `lib/services/notification-events.ts` (never throw), WhatsApp in `lib/whatsapp-utils.ts` / inline in services; failures are logged, not fatal.
- PDFs are regenerated with new random object names (old links remain valid).
- Client fetches use relative `/api/...` with the cookie; Flutter mirrors permission keys by hand (`smart_care_flutter/lib/dashboard/firm/tabs/employees_tab.dart:40-51`).
- Commits/branches: feature branches + PRs into `master`; Founder deploys manually.
- Flutter: `provider` + `ChangeNotifier` data holders per shell (`FirmData`, `MasterAdminData`), bottom-nav `NavShell`, polling every 3 min (`widgets/polling_host.dart`), offline queue for writes (`core/offline_queue.dart`). iOS hides subscription UI (`core/store_policy.dart:7`, App Store 3.1.1). Note `smart_care_flutter/CURRENT_ARCHITECTURE.md` is outdated (describes a pre-provider single-file app).

## 11. Ownership map

| Owner agent | Directories / files |
|---|---|
| backend-engineer | `app/api/**`, `lib/**` (models, services, security, handlers, utils, pdf-utils, whatsapp-utils, mongodb, tally-mongodb, permissions.ts, types.ts) |
| frontend-engineer | `app/**` except `app/api/**` (pages: page.tsx, layout.tsx, dashboard, home, register, track, legal pages), `components/**`, `hooks/**`, `styles/**`, `public/**` |
| mobile-engineer | `smart_care_flutter/**` (including its `test/`, `integration_test/`, platform folders) |
| qa-engineer | `tests/**` (ws, ws-e2e, security, mobile), `vitest.config.mts` test env block (coordinate with devops) |
| devops-engineer | Root config (`package.json`, lockfiles, `next.config.mjs`, `tsconfig.json`, `eslint.config.mjs`, `tailwind.config.ts`, `postcss.config.mjs`, `components.json`, `.env.example`, `.gitignore`, `.gitguardian.yaml`, `vitest.config.mts`), `scripts/**`, `.github/**` (does not exist yet) |
| architect | `docs/ARCHITECTURE.md`, `docs/API.md`, `docs/MODULES.md` |

Things that do not fit cleanly:

- `lib/export-*.ts` and `lib/export-workbook.ts` run only in the browser (client-side Excel) but live in `lib/`. Proposed: backend-engineer owns, frontend-engineer is the only caller; changes need both.
- `lib/permissions.ts` and `lib/types.ts` are imported by both API and React components (shared contract). Backend owns; any change needs a matching frontend and Flutter change (Flutter duplicates the key list).
- `components/legal-page.tsx` holds `SUPPORT_EMAIL` (deployment/branding value).
- `hooks/use-toast.ts` duplicates `components/ui/use-toast.ts`; `lib/auth.ts` duplicates `lib/services/auth.service.ts`.
- `app/page.tsx` and `app/dashboard/page.tsx` contain the same role switch.
- `scripts/check-*.ts` and `scripts/backfill-*.ts` import `lib/services/*` directly (backend logic, devops location). Proposed: devops owns the folder, backend owns script content that touches data.
- `tests/mobile/*.mjs` seed data for Flutter on-device tests (qa owns, mobile consumes).
- `.gitignore` ignores `/app/api/upload/` although `app/api/upload/route.ts` is tracked (force-added); any new file there would be silently ignored.
- Root leftovers `migrate.js`, `_challan_analysis_out.txt` (tracked) and `smart_care_flutter/legacy_reference/` (old Flutter screens, tracked): no owner, candidates for removal by devops/mobile after Founder OK.
- `.claude/` (agent config) and `docs/**` are team process files, not product.

## 12. Environments and env vars

Single production environment (VPS) + local dev. No staging documented. Env names (from `.env.example` and code):

Core: `JWT_SECRET_KEY`, `CRON_SECRET`, `CLIENT_IP_HEADER`, `NODE_ENV`.
MongoDB: `MONGODB_URI`, `MONGODB_DB`, `MONGODB_TALLY_URI`, `MONGODB_TALLY_DB`.
MinIO: `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_USE_SSL`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_PUBLIC_URL`.
WhatsApp: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_API_VERSION`, `WHATSAPP_GRAPH_BASE_URL`, `WHATSAPP_REDACTED_TEMPLATES`.
ChatMitra: `CHATMITRA_AUTH_TOKEN`, `CHATMITRA_DIRECT_STOCK_BILL_TEMPLATE`, `CHATMITRA_ONSITE_ENGINEER_ASSIGNMENT_TEMPLATE`.
Tally (unused code): `TALLY_API_URL`, `TALLY_COMPANY_NAME`.
Feature: `SERIAL_ANCHOR_MODE` (off/shadow/on).
Tests: `WS_TEST_MONGODB_URI`, `WS_TEST_MONGODB_DB`, `WS_BASE`.

## 13. Key risks (as-is)

1. Build ignores TypeScript errors; lint has hundreds of errors; no CI. Regressions from a large modularization refactor would not be caught automatically outside the vitest suite.
2. Firm scoping is ad hoc in ~53 routes, not centralized; feature gating would have the same problem unless a central check is added in `withAuth`.
3. Production secrets rotation pending and MongoDB port exposed (DECISIONS 2026-10-09, TASKS T-006).
4. Hard-coded production host for uploads (`upload.service.ts:23`) and the mobile release API URL; a second installation cannot work without code changes (MODULES.md C).
5. Login-time subscription expiry deactivates all users of a firm (`login.service.ts:67-68`); a renewal must reactivate them (it does via `updateFirmSubscriptionDetails`, which also sets every user active, overriding individual deactivations).
6. Monthly RMA cap depends on an external cron that is not configured in the repo.

---
---

# Part 2 — LIC target design

Status: technical design for initiative LIC (T-106), 2026-12-10. Implements `docs/PRD.md` (Gate 1 approved) and every DECISIONS.md entry dated 2026-12-10. Part 1 above is the as-is baseline; line references (`file:N`) are at `11ac843`.
Contract: `docs/API.md` "LIC API changes". Tasks: `docs/PLAN.md` (R1 → R2 → R3).

**R2 as-built update (DOC-R2, 2026-12-11).** Sections P2.2.2-P2.2.3, P2.3.1, P2.3.3, P2.9-P2.11, P2.13.3, P2.15, P2.17-P2.19 now describe what `feature/lic-r2` actually does after the build and both fix rounds (`docs/REVIEW_LIC_R2.md` C1, C2, H1-H2, M1-M7, L1-L12) and the DECISIONS entries of 2026-12-11. Where the code and the original design differ, the code is described and the difference is called out. The honest statement of what the license protects is P2.13.3.

**R3 packaging as-built update (T-231, T-237, T-241 to T-245, 2026-12-12, after the third fix round).** P2.10.8, P2.13.1-P2.13.7 and the matching parts of P2.11.3, P2.18, P2.19 and P2.20 describe the upgrade command, release workflow and hosting options in the `feature/lic-r3` working tree.

## P2.0 Principles

1. **One codebase, two editions, chosen at build time.** `SMARTCARE_EDITION=saas|single-firm` is inlined into the bundle by `next build`. A single-firm package cannot be switched to SaaS by editing `.env` or the database (SaaS mode lets the database decide features, which would unlock everything).
2. **One registry** (`lib/modules/registry.ts`) defines modules, dependencies, limits, employee permission keys and which routes belong to which module. The server guard, master-admin screens, web tabs, license issuer and the Flutter key list all derive from it.
3. **One server decision point.** `withAuth` (`lib/handlers/api-handler.ts`) gains the module / limit / lifecycle / edition checks in its empty step 6 (`:100`). The 14 routes outside `withAuth` call one helper, `guardPublic`. Clients only hide things; the server refuses.
4. **Additive data only.** No existing field is renamed or removed. During R1 the old fields (`subscriptionTier`, `enableWhatsApp`, `monthlyRequestCount`, `subscriptionStatus`) are kept in sync, so rolling back means redeploying the previous build.
5. **Lazy Legacy default.** A firm document without the new fields resolves to the Legacy plan that matches its tier. The code is correct before, during and after the data migration.
6. **In a single-firm build the verified license is the only source of modules and limits.** The database is never read for them, so editing the DB cannot unlock anything.
7. **`users.status` is never changed by plan, expiry or renewal logic.** Access is computed per request from the firm's dates. Only people (firm admin, owner, Founder) change a user's status.

```mermaid
flowchart LR
  subgraph Build["One codebase"]
    REG[lib/modules/registry.ts<br/>modules, deps, limits, routes]
  end
  subgraph SaaS["SaaS build (smarttcare.com)"]
    MA[Master admin UI<br/>plans, overrides, audit,<br/>license issuer, directory]
    DBS[(firms.entitlements<br/>planTemplates<br/>entitlementAudit)]
    RES1[Entitlement resolver<br/>source = DB + plan template]
  end
  subgraph Life["Single-firm build (firm server or Founder-hosted)"]
    LIC[license file<br/>Ed25519-signed JWS]
    PUB[embedded public keys]
    RES2[Entitlement resolver<br/>source = verified license only]
    WIZ[Setup wizard, owner role]
  end
  G[withAuth guard + guardPublic<br/>module, role, limit, lifecycle, edition]
  W[Web dashboards<br/>hide tabs]
  F[Flutter app<br/>hide screens, connect via QR/code]
  REG --> RES1 & RES2 & G & W & F
  MA --> DBS --> RES1 --> G
  LIC --> RES2
  PUB --> RES2 --> G
  MA -. signs .-> LIC
  G --> W & F
  F -. instance cert check .-> Life
```

## P2.1 Module registry

### P2.1.1 Shape (single source of truth)

`lib/modules/registry.ts` (backend-owned, imported by API, services and React like `lib/permissions.ts` is today):

```ts
export type Edition = 'saas' | 'single-firm';
export type ModuleKey =
  | 'service-requests' | 'customer-portal' | 'public-tracking' | 'on-site' | 'engineers' | 'branches'
  | 'products' | 'companies' | 'stock' | 'installation' | 'service-centers' | 'transport-challans'
  | 'reports' | 'tally-billing' | 'contacts' | 'deleted-logs' | 'whatsapp-notifications'
  | 'serial-anchors' | 'mobile-app' | 'employees' | 'brand-warranty'; // 21 switchable modules
export type LimitKey = 'employees' | 'engineers' | 'monthlyServiceRequests' | 'products' | 'storageGb' | 'branches';
export type Requirement = ModuleKey | { anyOf: ModuleKey[] };

export interface ModuleDef {
  key: ModuleKey;
  prdCode: string;              // 'M1'..'M22' (PRD section 5.2), Founder-facing numbering
  name: string;                 // Founder-facing name (PRD wording)
  description: string;          // one line for the switch list
  areas: string[];              // technical areas from docs/MODULES.md (documentation + route table)
  requires: Requirement[];      // hard dependencies, validated on every save
  permissionKey?: string;       // employee permission key from lib/permissions.ts, if any
  adminOnly?: boolean;          // true = never grantable to employees (reports, deleted-logs, employees)
  loginRoles?: Role[];          // roles that cannot sign in when this module is off
  integration?: 'whatsapp' | 'tally-db';   // "Setup needed" when not configured (single-firm)
  editions: Edition[];          // all 20 are in both editions
}
export interface LimitDef { key: LimitKey; label: string; unit: string; period: 'none' | 'month'; counts: string }
export const MODULES: Record<ModuleKey, ModuleDef>;
export const LIMITS: Record<LimitKey, LimitDef>;
export const CORE_AREAS: string[];      // always on, both editions
export const PLATFORM_AREAS: string[];  // SaaS only (Founder/operator)
export const SINGLE_FIRM_AREAS: string[]; // single-firm only
export const REGISTRY_VERSION: number;  // bumped when keys are added
```

`lib/modules/routes.ts` maps every `app/api/**/route.ts` to a requirement (section P2.3.2). `lib/modules/access.ts` holds the pure functions shared by server and web (`isModuleOn`, `canUse`, `validateModuleSet`, `dependants`, `effectivePermissionKeys`). Flutter keeps a hand-written constants file `smart_care_flutter/lib/core/modules.dart`; a QA contract test fails if its key list differs from the registry (no code generation needed).

Unknown keys (in a stored firm document, a template or a license made by a newer issuer) are ignored. Keys missing from a firm document take the value from the firm's template, then the registry default for that template kind (P2.2.3).

### P2.1.2 Reconciliation: 36 technical areas → 21 switchable modules + core + platform

| Key | PRD | Founder name | Technical areas (`docs/MODULES.md` #) | Employee perm key | Logins gated | Requires (hard) |
|---|---|---|---|---|---|---|
| `service-requests` | M1 | Service Requests (RMA) | service-requests (4), data-exports for RMAs (26) | `service-requests` | none | `contacts`, `products` |
| `customer-portal` | M2 | Customer Portal | customer-portal (30), pre-service-requests (5) | (lookup uses `service-requests`) | none (customers are cross-firm; see P2.3.5) | `service-requests` |
| `public-tracking` | M3 | Public Tracking and Inquiry Pages | public-tracking (31); in single-firm also the firm's own inquiry form (35, firm part) | none | n/a | `service-requests` |
| `on-site` | M4 | On-Site Service | on-site (16), on-site-parts (17), on-site-doa (18) | `on-site` | none | `engineers`, `contacts`, `products` |
| `engineers` | M5 | Engineers | engineers (10) | (read via `on-site`) | `engineer` | anyOf(`on-site`, `installation`) |
| `branches` | M6 | Branches and Transfers | on-site-branches (19), branch-stock (20), branch-transfers (21) | `on-site` | `branchManager` | `on-site`, `stock` |
| `products` | M7 | Products | products (7) | `products` | none | `companies` |
| `companies` | M8 | Companies | companies (8) | `companies` | none | none |
| `stock` | M9 | Stock | stock (11), replacement-stock (12), direct-stock-bills (13), stock exports (26) | `stock` | none | `products`, `contacts` |
| `installation` | M10 | Installation | installation (22) | `installation` | none | `engineers`, `products`, `contacts` |
| `service-centers` | M11 | Service Centers | service-center-portal (15), service-center address book (`service_contacts`, part of 14) | (address book via `transport-challans`) | none (SC accounts are separate tenants; see P2.3.5) | `service-requests` |
| `transport-challans` | M12 | Transport Challans | transport-challans (14), challan exports (26) | `transport-challans` | none | `service-centers`, `stock` |
| `reports` | M14 | Collections and Reports | collections-report (24), daily-report (25) | none; `adminOnly: true` (as today) | none | `service-requests` |
| `tally-billing` | M15 | Tally Billing | tally-billing (23) | `tally-billing` | none | none (needs a Tally DB: integration `tally-db`) |
| `contacts` | M16 | Contacts | contacts (6) | `contacts` | none | none |
| `deleted-logs` | M17 | Deletion Log | deleted-logs (29) | none; `adminOnly: true` | none | `service-requests` |
| `whatsapp-notifications` | M18 | WhatsApp Notifications | whatsapp-notifications (28); in single-firm also the firm's own inbox (36) | none | none | none (integration `whatsapp`) |
| `serial-anchors` | M19 | Serial Purchase-Date Tracking | serial-anchors (27) | (uses `service-requests` / `on-site`) | none | `products`, anyOf(`service-requests`, `on-site`) |
| `mobile-app` | M20 | Mobile App Access | Bearer-token API use by firm roles (all Flutter firm screens) | none | firm roles on mobile | none |
| `employees` | M21 | Employees | employees (9) (the permission screen itself is core) | none; `adminOnly: true` | `employee` | none |
| `brand-warranty` | M22 | Brand Warranty | none of the 36 (added 2026-12, `docs/BRAND_WARRANTY.md`); `optIn: true`: off until switched on, also for Legacy firms | `brand-warranty` | none | none |

**Always-on core (both editions, not switchable):** `core-auth` (1), `core-notifications` (2), `core-uploads` (3), users and roles (permission screen, password resets, owner/firm-admin management), firm profile and settings, the firm's own plan/license view and plan history, full data export (Q11), audit log.

**Platform (SaaS build only, Founder/operator):** `subscription-billing` (32) including PRD **M13 "Billing and History"**, `platform-firm-management` (33), `platform-signups` (34), `public-site` (35, marketing + Founder inquiries inbox), `whatsapp-inbox` (36, the Founder's shared inbox), plus new: plan templates and overrides, license issuer and register, company-code directory, revocation status endpoint.

**Single-firm build only:** `owner` role, setup wizard, license page and key install, integrations settings (WhatsApp, email, storage test), recovery-token redemption, firm-level inquiries inbox (under M3), firm-level WhatsApp inbox (under M18).

**Not a module:** `data-exports` (26). Excel exports run in the browser/app over data already loaded. They follow the module whose data they export and cannot be enforced server-side (MODULES.md D5).

Reconciliation notes for product-manager (wording in PRD 5.2 should follow; Founder-facing names unchanged):
- **M13 "Billing and History" is not switchable.** In code, the firm-admin "Billing & History" tab (`firm-admin-dashboard.tsx:630/1039`) is the firm's *subscription payment history* (`transactions`). It is part of the SaaS plan view, always present in SaaS and absent in single-firm. RMA service-charge payments are part of M1. The master-admin list therefore shows "N of **20** modules on".
- **Dependencies added because records reference each other:** every RMA, on-site ticket, installation and direct bill stores a `contactId`/`productId`/`companyId` (`serviceRequest.model.ts:37-42,97`, `product.model.ts` requires `companyId`). So M1, M4 and M10 require M16 Contacts and M7 Products, and M7 requires M8 Companies. Without this, a firm could hold RMA and not be able to pick a customer.
- **Engineers:** PRD says M5 needs M4, but installation jobs are assigned to engineers too. Rule: M5 requires *any of* M4 or M10. M4 and M10 require M5, because assignment is their core flow. The "enable required" button turns on the pair.
- M14 Reports requires M1 (both reports read RMA data). M15 Tally has no module dependency (it reads a separate Tally DB). PRD listed M13 for both.
- M12 requires M11 and M9 as in the PRD. M1 comes through M11.

### P2.1.3 Dependency rules

- **Save time (authoritative).** `validateModuleSet(modules)` runs on every write path: a template save, a firm override, applying a template, license issue, and the R1 migration. A broken set is refused with `422 MODULE_DEPENDENCY` and `{ missing: [{module, requires}], dependants: [{module, requiredBy}] }`. The UI uses that body for "Enable required" and "Turn these off too" (US-003). The dependency table is served by `GET /api/meta/modules`.
- **Resolve time (defence).** If a stored set is inconsistent anyway (a DB edit, or a registry change that adds a dependency), the resolver turns the dependant off in the effective view and logs `entitlement.inconsistent` once a day per firm. Data is never changed.
- `anyOf` is satisfied when at least one listed module is on.
- **Registry changes that add a dependency** ship with a migration that also turns the new dependency on for every firm/template that has the dependant on (so no firm loses a feature).

### P2.1.4 Cross-module writes when the target module is off

Hard dependencies make most broken combinations impossible. The remaining couplings are optional sub-actions or automatic side effects:

1. **User-requested sub-action into an off module → refuse that sub-action.** The UI hides it and the API returns `403 FEATURE_DISABLED` naming the target module. The rest of the parent flow keeps working. A write the user asked for is never silently skipped.
2. **Automatic side effect of an off module → skip it silently.** This covers notifications, WhatsApp messages, anchor recording and lineage lookups.
3. **Bookkeeping on records created while the module was on → always completes.** Example: closing an on-site ticket whose DOA unit came from stock still restocks it. Data integrity beats the switch. Nothing is deleted when a module turns off.

| Coupling (code) | Parent | Target | Behaviour when target is off |
|---|---|---|---|
| RMA same-day replacement from stock (`serviceRequest.service.ts:9` `markReplacementStockAsUsed`) | M1 | M9 | Stock picker hidden. API refuses `replacementStockId` with FEATURE_DISABLED(stock). The status without a stock link keeps today's behaviour. |
| Pre-RMA code lookup at intake (`firm-admin/pre-service-requests/[code]`) | M1 | M2 | Lookup field hidden; route refused. |
| Installation lineage in RMA product form (`firm-admin/service-requests/installation-lineage`) | M1 | M10 | Returns empty list (rule 2). |
| Challan writes RMA item statuses (`transportChallan.service.ts:13`) | M12 | M1 | Impossible (hard dependency via M11). |
| On-site restock to replacement / branch stock on close (`onSiteRequest.service.ts:38-40`) | M4 | M9 / M6 | Rule 3 for units that came from stock. New DOA/parts-from-stock actions are refused (rule 1). |
| Branch stock options in parts dispatch / DOA (`…/stock-options`) | M4 | M6 | Branch options omitted; firm stock only (if M9). |
| DOA approval from firm replacement stock (`onSiteDoa.service.ts`) | M4 | M9 | DOA approve-from-stock refused (rule 1); DOA panel hidden when neither M9 nor M6 is on. |
| Serial anchors from RMA/on-site/direct bills/challans (`serialAnchor.service.ts`) | M1/M4/M9/M12 | M19 | `getAnchorMode(firmId)` returns `off` (existing off-path, `:178-190`). |
| WhatsApp from any flow (`serviceRequest`, `onSiteRequest`, `directStockBill`, `transportChallan` services) | any | M18 | Skipped (rule 2). Exception kept from today: RMA delivery OTP (`serviceRequest.service.ts:1127-1172`) is transactional and sends regardless (MODULES A inconsistency 9; unchanged so Legacy firms see no difference). |
| In-app notifications (`notification-events.ts`) | any | the event's module | Not produced (rule 2). Existing alerts of off modules are filtered from `GET /api/notifications`. |
| Contacts/products/companies pickers inside RMA/on-site/installation/stock forms | M1/M4/M9/M10 | M16/M7/M8 | Not reachable (hard dependencies). The employee any-of permission on list routes (`service-requests` accepted for contacts etc.) is unchanged. |
| Service-center activity notifications to the firm (`serviceCenter.service.ts:194,252`) | M11 | M11 of the sending firm | SC actions on items of a firm with M11 off are refused (P2.3.5). |

## P2.2 Entitlements model

### P2.2.1 Data (MongoDB, additive)

| Collection / field | Shape | Notes |
|---|---|---|
| `planTemplates` (new) | `{ _id, key (unique), name, description, system: bool, archived: bool, modules: {[ModuleKey]: bool}, limits: {[LimitKey]: number \| null}, lifecycle: { graceDays, readOnlyDays }, version: int, createdAt, updatedAt, updatedBy }` | `null` limit = unlimited, `0` = none allowed. Seeded: `legacy-basic`, `legacy-advanced` (system, undeletable, shown as "Legacy (Basic)" / "Legacy (Advanced)"), `basic`, `pro`, `enterprise` (drafts: all modules on, unlimited, until the Founder sets numbers from the usage report, Q3). Index `{ key: 1 }` unique. |
| `firms.plan` (new) | `{ templateId, templateKey, templateVersion, appliedAt, appliedBy }` | Which template the firm's values came from. |
| `firms.entitlements` (new) | `{ modules: {...}, limits: {...}, lifecycle: { graceDays, readOnlyDays }, overrides: { modules: ModuleKey[], limits: LimitKey[], lifecycle: bool }, version: int, updatedAt, updatedBy }` | **Materialized copy.** A template edit does not change it unless the Founder chooses "apply to firms" (US-005). Items listed in `overrides` are never changed by template edits. `version` increases on every change (cache + client refresh). |
| `firms.accessibleTallyCollections`, `firms.serialAnchorMode`, `firms.anchorPlaceholderSerials` | unchanged | Settings, not entitlements. A Tally tab with M15 on but no collections shows "No Tally data connected" instead of an error. |
| `firms.enableWhatsApp`, `firms.subscriptionTier`, `firms.monthlyRequestCount`, `firms.subscriptionStatus` | unchanged fields, now **mirrors** | R1 dual-writes them from the new model (WhatsApp = M18 state, tier = legacy template kind, count = current-period counter, status = display). Read only by old code after a rollback. Removed no earlier than R3 + 1 month. |
| `firms.legacyExpiryDeactivation` (new, migration-set) | `{ detectedAt, userIds: ObjectId[] }` | Firms whose users were mass-deactivated by the old login rule (P2.6.3). |
| `entitlementAudit` (new) | P2.7 | Append-only. |
| `usageCounters` (new) | `{ _id: "<firmId>:<resource>:<period>", firmId, resource, period: "YYYY-MM" \| "all", count, updatedAt }` | Monthly service requests (period key) and storage bytes (`all`). Index `{ firmId: 1, resource: 1 }`. |
| `fileObjects` (new) | `{ _id: objectKey, firmId, bytes, kind, createdAt }` | Storage accounting per object, so an overwritten PDF is counted once. |
| `limitLocks` (new) | `{ _id: "<firmId>:<resource>", owner, expireAt }` | Short mutex for count-based limits. TTL index on `expireAt`. |
| `usageAlerts` (new) | `{ _id: "<firmId>:<resource>:<period>:<80\|100>", firmId, resource, threshold, at }` | De-duplicates 80% / 100% alerts and the Founder's "first time at 100%" notice. |
| `users.role` | adds `'owner'` (single-firm only) | Partial unique index: at most one `owner`. |
| `licenses` (new, SaaS issuer) | P2.10.6 | Issued-licenses register. |
| `directory` (new, SaaS) | `{ _id: code, serverUrl, firmName, lid, active, updatedAt }` | Company-code lookup (P2.12). |
| `installState` (new, single-firm) | `{ _id: 'install', setupCodeHash, setupCodeExpiresAt, setupCompletedAt, licenseJws, instanceCertJws, highestSeq, problem: { code, since } \| null, lastSeenAt, revocation: { checkedAt, status } \| null, usedRecoveryNonces: string[], schemaVersion }` | Holds the license text. The license is trusted only because its signature is checked, never because it is stored here. |
| `installSettings` (new) | `{ _id: 'integrations', whatsapp: {...secrets encrypted}, email: {...}, templateMap: {...}, branding: {...} }` | Per-install integration settings (single-firm; optional on SaaS, where env stays the default). Secrets encrypted with `SETTINGS_ENCRYPTION_KEY` (AES-256-GCM). |
| `schemaMigrations` (new) | `{ _id: migrationId, appliedAt, appVersion }` | Boot-time migration runner (R3). |
| `dataExports` (new) | `{ _id, firmId, requestedBy, status, objectKey, bytes, createdAt, expiresAt }` | Full data export jobs (Q11). |

TypeScript interfaces: `lib/models/plan.model.ts`, `lib/models/entitlement.model.ts`, `lib/models/license.model.ts`; `firm.model.ts` gains the optional `plan`, `entitlements`, `legacyExpiryDeactivation` fields (and the already-used `serialAnchorMode`, `anchorPlaceholderSerials`).

### P2.2.2 Effective entitlement (what every check reads)

```ts
interface EffectiveEntitlements {
  edition: 'saas' | 'single-firm';
  firmId: string;
  version: string;                 // SaaS "<firm entitlements version>.<registry version>"; single-firm "<seq>.<registry version>" ("0.<registry version>" with no valid license)
  source: 'plan' | 'legacy-default' | 'license';
  plan?: { templateKey: string; name: string; overridden: boolean };   // SaaS, admin roles only
  modules: Record<ModuleKey, boolean>;                                  // after edition mask + dependency defence
  limits: Record<LimitKey, number | null>;
  access: { state: 'active' | 'grace' | 'readOnly' | 'blocked'; expiresOn?: string; graceEndsOn?: string; readOnlyEndsOn?: string };
  setupNeeded: ModuleKey[];        // single-firm: licensed but integration not configured
  license?: { lid: string; seq: number; updatesUntil: string; whiteLabel: boolean; problem?: { code: string; lockoutOn?: string } };
  provider?: { name: string; email: string | null; phone: string | null };   // support contact for 'Not included' / plan pages; web only
}
```

### P2.2.3 Resolution algorithm (`lib/entitlements/resolver.ts`)

```
resolve(firmId):
  if EDITION == 'single-firm':                  // as built: getSingleFirmEntitlements, never throws
      if firmId != installState.setup.firmId (fallback: oldest non-SC firm):
          audit 'tamper.detected (firm)'; return CLOSED      // review M2: the license is for the install's one firm
      firm = db.firms.findOne(firmId); if missing: return CLOSED
      lic = licenseState()                      // in-memory, verified at boot / on install (P2.10)
      if lic.kind != 'active': return CLOSED                    // guard answers 503 LICENSE_INVALID
      modules = { k: lic.modules.includes(k) for k in registry }    // unknown keys in license ignored
      limits  = lic.limits                                           // all six, null = unlimited
      access  = problemPhase(lic.problem) == 'locked' ? 'blocked' : 'active'   // no expiry in lifetime (US-008)
      if db firm.entitlements differs or is malformed: audit 'tamper.detected' (once/day), ignore it
      on ANY error: log '[entitlements] error where=resolver(single-firm)'; return CLOSED   // review C2
  CLOSED = { modules: all false, limits: all 0, access: { state: 'blocked' } }
  else:
      firm = cache.get(firmId) ?? db.firms.findOne(_id, projection{entitlements, plan, type,
                    subscriptionTier, subscriptionExpiryDate, enableWhatsApp})
      if firm.type == 'service-center': return SC_FREE (no modules, access active; DECISIONS: SC orgs free)
      ent = firm.entitlements ?? legacyDefault(firm)                // lazy Legacy
      template = templates.get(firm.plan?.templateId ?? legacyKeyFor(firm))
      modules = fill missing keys from template, then registry default
      limits  = same
      access  = lifecycle(firm.subscriptionExpiryDate, ent.lifecycle, now, BUSINESS_TIMEZONE)
  modules = editionMask(modules)                 // platform areas are not modules; nothing to mask today
  modules = dependencyDefence(modules)           // P2.1.3
  return EffectiveEntitlements

legacyDefault(firm):
  key = firm.subscriptionTier == 'advanced' ? 'legacy-advanced' : 'legacy-basic'
  modules = all true, except 'whatsapp-notifications' = (firm.enableWhatsApp === true)
  limits  = legacy-basic:    monthlyServiceRequests 100, employees 2, everything else null
            legacy-advanced: monthlyServiceRequests 200, everything else null
  lifecycle = { graceDays: 5, readOnlyDays: 30 }      // 30 per Founder decision Q4 (D3); 0 = old immediate block
```

Why Legacy-basic keeps `employees: 2`: the API enforces 2 today (`employee.service.ts:37`). "Zero behaviour change" means keeping it, even though PRD US-009 says "Unlimited where code does not enforce". This is a Founder decision (P2.20, D1). The web UI blocks at 1 today (`firm-admin-dashboard.tsx:526`); that is a UI bug, and the new UI reads the limit (2).

### P2.2.4 Caching and invalidation (target: change visible in under 60 s; check under 5 ms median)

- An in-process cache in `lib/entitlements/cache.ts`: `Map<firmId, { value, loadedAt }>`, TTL **30 s**, LRU cap 5,000 firms. Templates are cached with the same TTL.
- **Write path invalidates immediately on the node that wrote.** Every write increments `firms.entitlements.version`. In SaaS this covers the Founder's override, applying a template, a template applied to firms, and an expiry change. In single-firm it covers a license install. Other processes (if PM2 cluster mode is ever used) pick the change up within 30 s.
- **Clients learn about changes on their next API call.** `withAuth` adds the response header `X-SC-Entitlements-Version: <version>` to every authenticated response. Its value is exactly the same string as `EffectiveEntitlements.version` (opaque; compare by string equality, never parse). Web and Flutter keep the last version they saw. When it differs, they refetch `GET /api/me/entitlements`. Web also refetches on window focus and every 60 s while visible. Flutter refetches on launch, on foreground, and after any `FEATURE_DISABLED` error. Old clients ignore the header; the server still enforces.
- Access state (active/grace/read-only/blocked) is computed per request from the cached dates. A cached value can never leave a firm "active" after its date has passed.
- Cost per request: one map lookup plus the existing `users` read in `withAuth`. A cache miss adds one indexed `findOne` by `_id` (about 1 ms on the same VPS).

### P2.2.5 Provider contact (shown on "Not included" and "My plan" pages)

- What it is: the support contact firms are told to call for features or limits: name, email, phone. There are no prices. The Founder sets it once.
- **SaaS:** stored in `systemSettings` as `{ _id: 'provider', name, email, phone, updatedAt, updatedBy }`. The master admin edits it with `GET/PUT /api/master-admin/settings/provider` (audited as `provider.set`). It is the same for every firm.
- **Single-firm:** carried in the signed license as `provider: { name, email, phone }`. The issuer pre-fills it from the SaaS provider setting, and it can be edited per license (a reseller deal, for example). The owner cannot edit it. With `whiteLabel: true` the Founder may set the firm's own IT contact here. **As built (R2):** the license's `provider` is returned by `GET /api/license` and, during a license problem, by `GET /api/instance`. `GET /api/me/entitlements` still reads `systemSettings.provider` in both editions, which on a lifetime install is normally absent, so `provider` is omitted there. No contact is embedded in the build.
- **Returned in** `GET /api/me/entitlements` and the login `entitlements` as `provider` for every firm role. The web shows it. Mobile never shows it (PRD US-002 wording "contact your administrator").

## P2.3 Enforcement points

### P2.3.1 Server guard: extend `withAuth` (`lib/handlers/api-handler.ts`)

The signature stays compatible: `withAuth(handler, roles, requiredPermission?, options?)`. The new optional `options` is `{ module?: Requirement | null, readOnlySafe?: boolean, editions?: Edition[] }`. When `options.module` is absent, the requirement comes from the route table (P2.3.2) using `request.nextUrl.pathname` and `request.method`. **None of the 147 existing `withAuth` call sites has to change**, and none of the ~53 routes that scope by firm by hand needs refactoring. The guard takes the firm from the DB-re-read `users.firmId` (step 4b), which is the same source those routes use.

New order inside the wrapper (existing steps 1-4b unchanged):

```
5   role check (existing). Additions:
      - edition role mask: single-firm rejects 'masterAdmin' (401 "Account not available"); SaaS has no 'owner'
      - 'owner' passes wherever 'firmAdmin' is allowed (role expansion), plus owner-only routes
5a  req = options ?? routeTable.match(path, method)            // { module, readOnlySafe, editions }
    if !req.editions.includes(EDITION) -> 404 { code: EDITION_NOT_AVAILABLE }
5b  single-firm gate (lib/handlers/single-firm-gate.ts, shared with guardPublic; inert in SaaS; fails CLOSED):
    if install not set up                -> 503 SETUP_REQUIRED   (only /api/setup/*, /api/instance, /api/health pass)
    if no valid license (missing/invalid) -> 503 LICENSE_INVALID   (/api/instance, /api/health pass; the owner may still
                                                                    call /api/license* and /api/auth/*)
    if request host not licensed and past warnDays -> 503 LICENSE_INVALID reason WRONG_DOMAIN (P2.10.4)
    any error inside the gate            -> 503 LICENSE_INVALID
    a firm-bound role with no firmId     -> 503 LICENSE_INVALID
6   if role in FIRM_BOUND = {owner, firmAdmin, employee, engineer, branchManager}:
      ent = await getEntitlements(firmId); token.entitlements = ent
      if ent.access.state == 'blocked' && !token.masterOverride      -> 403 ACCESS_BLOCKED
      if role's loginRoles module is off (employee->employees, engineer->engineers, branchManager->branches)
                                                                    -> 403 FEATURE_DISABLED {module}
      if req.module && !isOn(ent, req.module)                       -> 403 FEATURE_DISABLED {module}
      if bearerAuth && !ent.modules['mobile-app']                   -> 403 FEATURE_DISABLED {module:'mobile-app'}
      if ent.access.state == 'readOnly' && method ∉ {GET,HEAD,OPTIONS} && !req.readOnlySafe && !token.masterOverride
                                                                    -> 403 ACCESS_READ_ONLY
6b  employee permission check (existing step 5b, moved after 6 so an off module reports FEATURE_DISABLED,
    not "no permission")
7-8 unwrap params, call handler; set header X-SC-Entitlements-Version on the response
```

- **Enforcement mode** `ENTITLEMENTS_ENFORCEMENT=off|shadow|on` (default `shadow`; unset or unknown = shadow). This mirrors the existing `SERIAL_ANCHOR_MODE`. In `shadow`, every would-be denial is logged (`[entitlements] would-deny code=... firm=... route=...`) and the request proceeds. R1 ships to production in `shadow` first (P2.8). It governs only the new module and feature gating (FEATURE_DISABLED, MODULE_NOT_ENABLED, mobile-app, edition, side-effect skips).
- **Limits and lifecycle mode** `LIMITS_ENFORCEMENT=on|shadow|off` (default `on`; unset or unknown = on). It governs the six limits and the lifecycle refusals (`ACCESS_READ_ONLY`, `ACCESS_BLOCKED`, in the guard and at login), which replace rules production enforces today (Basic employee cap 2, monthly 100/200, post-expiry lockout). They therefore stay on during the shadow week. `GET /api/me/entitlements` and the login block report both modes as `enforcement: { modules, limits }` and `masterOverride`; clients gate only when the matching value is `on` and the session is not an override.
- **Single-firm: both modes are always `on` (review C1).** `lib/entitlements/config.ts` returns `on` from `enforcementMode()` and `limitsEnforcementMode()`, and `false` from `checksDisabled()`, whenever the build is single-firm. The two env vars are ignored there (one `tamper.detected (env)` warning is logged if they say anything else). The edition is inlined at build time (P2.9.1), so this cannot be switched at runtime. Clients see `enforcement: { modules: 'on', limits: 'on' }`.
- **Fail open (SaaS only):** in SaaS an entitlement check that cannot run (database error, bad data) never fails the request: it is logged as `[entitlements] error where=...` and the request goes on unchecked. An invalid `BUSINESS_TIMEZONE` falls back to Asia/Kolkata (logged), an invalid stored expiry date means no expiry (logged once a day), and a limit lock that cannot be had is a retryable `503 TEMPORARILY_BUSY` with limits `on` and goes ahead unlocked otherwise.
- **Fail closed (single-firm, review C2):** on a lifetime install the database belongs to the firm, so an error must never unlock anything. The single-firm resolver never throws: malformed `firms.entitlements` data is reported as tamper and ignored, and any other error returns the closed result (nothing licensed, `access: blocked`). Because every consumer (`withAuth` step 6, `limitFor`, `firmModuleFlags`, `entitlementsOrNull`, `crossTenantAccess`, `guardPublic`) reads through that resolver, they all fail closed too. `withAuth` additionally answers `503 LICENSE_INVALID` when the firm document is missing, when a firm-bound user has no `firmId`, or when step 6 throws. The SETUP_REQUIRED check also fails closed (DECISIONS 2026-12-11). The only fail-open piece in single-firm is the page redirect in `proxy.ts` (P2.11.2), which guards pages, not data.
- **Path matching:** the route table matches the percent-decoded path with double and trailing slashes removed.
- `masterAdmin` (SaaS) is not firm-bound and is never gated by a firm's modules. A master-override session (`token.masterOverride`, minted at login, `login.service.ts:98`) is the impersonated user's session: modules still apply, so the Founder sees what the firm sees. Lifecycle blocks are skipped, as the current login code does (`:56`).
- "Bearer" means the token came from the `Authorization` header. The web app only uses the cookie (verified: no `Authorization` header is set anywhere in `components/`, `hooks/` or `app/` pages); Flutter only uses Bearer (`core/api_client.dart:205,328`).

### P2.3.2 Route table (`lib/modules/routes.ts`)

An ordered list of `{ pattern, methods?, module, readOnlySafe?, editions? }`. The first match wins. Examples (full mapping built from `docs/API.md` sections 1-5 and MODULES.md E1):

| Pattern | Module |
|---|---|
| `/api/employee/service-requests/**`, `/api/firm-admin/service-requests/**` (except the lineage routes below), `/api/firm-admin/products-with-company`, `/api/firm-admin/companies/*/common-details` | `service-requests` |
| `/api/firm-admin/service-requests/installation-lineage` | `{ anyOf: [installation, service-requests] }` (returns empty when installation is off) |
| `/api/firm-admin/pre-service-requests/**` | `customer-portal` |
| `/api/on-site/requests/**`, `/api/on-site/serial-history` | `on-site` |
| `/api/on-site/branches/**`, `/api/on-site/branch-stock/**`, `/api/on-site/transfers/**` (except `transfers/firm-stock`, which also needs `stock`), `/api/on-site/requests/*/branch` | `branches` |
| `/api/firm-admin/engineers/**` | `engineers` |
| `/api/installation/**` | `installation` |
| `/api/stock`, `/api/firm-admin/replacement-stock/**`, `/api/firm-admin/direct-stock-bills/**` | `stock` |
| `/api/firm-admin/transport-challans/**` | `transport-challans` |
| `/api/firm-admin/service-contacts/**` | `service-centers` |
| `/api/firm-admin/reports/**` | `reports` |
| `/api/tally/**` | `tally-billing` |
| `/api/integrations/tally/**` (connector token, not a user session) | `tally-billing` |
| `/api/firm-admin/contacts/**`, `/api/firm-admin/products/**`, `/api/firm-admin/companies/**` | `contacts`, `products`, `companies` |
| `/api/firm-admin/deleted-logs/**` | `deleted-logs` |
| `/api/serial-anchors/**`, `/api/firm-admin/serial-anchors/**` | `serial-anchors` |
| `/api/firm-admin/brand-warranty/**` | `brand-warranty` (also checked by the service in every rollout mode) |
| `/api/warranty/**` (*Check warranty* in every dashboard) | none (core) |
| `/api/firm-admin/employees/**` | `employees` |
| `/api/firm-admin/transactions`, `/api/master-admin/**`, `/api/cron/**` | `null`, editions `['saas']` |
| `/api/auth/**`, `/api/profile/**`, `/api/notifications/**`, `/api/upload`, `/api/firms/*`, `/api/me/**`, `/api/meta/**` | `null` (core) |
| `/api/customer/**`, `/api/service-center/**`, `/api/public/**` | `null` at route level; per-record checks (P2.3.5) |

- Where one folder serves several modules (MODULES.md D: `employee/service-requests` is also read by the challan and stock screens), the GET is mapped to `{ anyOf: [...] }` of those modules and the writes to the owning module.
- `readOnlySafe: true` covers the non-GET routes that only read or that must work in read-only: `notifications/*/read`, `notifications/read-all`, `profile/update` (password change only), `auth/logout`, search-style POSTs (`on-site/requests/duplicates`, `tally/billing-data` if POST), and `firm-admin/exports` (P2.11.6).
- **Coverage is enforced in CI, not at runtime.** `tests/lic/unit/route-coverage.test.ts` lists every `app/api/**/route.ts` and fails if any path is unmapped, or if any non-GET export is unclassified for read-only. At runtime an unmapped path is treated as core and logged (`[entitlements] unmapped route`), so a missed mapping cannot take production down.

### P2.3.3 Routes outside `withAuth` (14 files)

`lib/entitlements/guard-public.ts` exports `guardPublic({ firmId, module?, edition?, write?, headers?, gate? })`. Each handler calls it once the firm is known.

**Single-firm gates on public routes (as built, review L11).** `guardPublic` runs the same single-firm gate as `withAuth` step 5b before any module check, treating the caller as a customer. Before setup completes every public route answers `503 SETUP_REQUIRED` (customer sign-up, inquiries, tracking included). With no valid license, or on an unlicensed host past the warning window, they answer `503 LICENSE_INVALID` with no reason. Sign-in, OTP sign-in, forgot-password and `license/recover` use `gate: 'setup-only'`, so they stay reachable while the license is broken (the owner must be able to sign in and fix it). `auth/login` lets the owner through an `ACCESS_BLOCKED` firm in single-firm for the same reason; everything else the owner then calls is still gated. Not behind any gate: `/api/instance`, `/api/health`, `auth/logout`, and `whatsapp/webhook` (authenticated by Meta's HMAC; it only stores incoming messages, and reading them needs M18).

| Route | Check |
|---|---|
| `auth/login`, `auth/login-otp/verify` | after the user is found: firm `access.state == 'blocked'` → 403 ACCESS_BLOCKED (no user mutation). Login-role module off → FEATURE_DISABLED. When the request carries header `X-SC-Client: mobile` (new app) and M20 is off → FEATURE_DISABLED(mobile-app). Response gains `entitlements` (P2.2.2) for firm roles. |
| `auth/register` | firm/SC sign-up paths: editions `saas` only (404 in single-firm). Customer path: single-firm needs M2. |
| `auth/send-otp`, `auth/forgot-password/*`, `auth/login-otp/send`, `auth/logout` | core; channel per P2.11.5 |
| `public/service-requests/[rma]` | firm of the RMA needs M3 and `access.state != 'blocked'` (read-only still tracks, PRD US-008). Otherwise the same "not found" answer as an unknown code, so nothing leaks. |
| `public/firms` | SaaS: firms with M2 on and not blocked. Single-firm: the one firm (picker hidden by clients). |
| `public/inquiries` | SaaS: platform (Founder inbox). Single-firm: needs M3; delivered to the firm's owner/admins. |
| `whatsapp/webhook` | SaaS: platform. Single-firm: verified with the install's own app secret (`installSettings`, else env). As built it is not gated by M18 or by the setup/license gates: it stores incoming messages and statuses, and the firm inbox that reads them needs M18. |
| `cron/reset-monthly-counts` | becomes a no-op that returns `{ success: true, message: "Monthly counts are computed per period; nothing to reset." }` (P2.5.3). Kept so that an existing scheduler does not start failing. |

### P2.3.4 Services, side effects, cron, notifications, WhatsApp

- `lib/entitlements/firm-checks.ts` exports `isFirmModuleOn(firmId, key)` (cached) and `assertFirmModule(firmId, key)` (throws `FeatureDisabledError`, which `withAuth` turns into the 403 body).
- **In-app notifications:** each exported `notify*` in `lib/services/notification-events.ts` declares its module through a thin wrapper `forModule(key, fn)` and returns early when that module is off for the firm. `notifyInquiryReceived` and `notifyFirmFromPlatform` are platform events. `GET /api/notifications` filters out alerts whose `kind` maps to an off module (`rma`→M1, `onsite`→M4, `challan`→M12, `directStockBill`→M9). Nothing is deleted.
- **WhatsApp:** the existing per-firm checks are replaced by `canSendFirmWhatsApp(firmId, sourceModule)` = M18 on AND source module on AND `access.state ∈ {active, grace}`. The existing checks are `enableWhatsApp` at `serviceRequest.service.ts:536,760,800,855,1027,1068,1767,2146`, `getFirmWhatsAppState` at `onSiteRequest.service.ts:91-104`, and `directStockBill.service.ts:251`. M18 is the same switch as `enableWhatsApp`, which is kept mirrored. Auth OTPs stay platform-level (P2.11.5).
- **Serial anchors:** `getAnchorMode(firmId)` returns `'off'` when M19 is off and otherwise resolves as today.
- **Cron:** the only cron (`reset-monthly-counts`) becomes a no-op. Rule for future jobs: iterate firms with `forEachFirmWithModule(key, fn)` and skip firms that are not `active`/`grace`. Single-firm installs need no cron (counters use period keys; the revocation check is an in-process timer).
- **Limits** are enforced inside the creating services (P2.5), not in the route, so bulk paths and future routes cannot bypass them.

### P2.3.5 Cross-tenant roles (customer, service-center, public)

- **Customer (global account, SaaS):** `customer.service.ts:53-91` and `customer/service-requests` list only RMAs of firms with M2 on and not `blocked`. Pre-RMA creation is refused for such firms. Logins are never blocked by a firm's plan. M20 does not apply to customers in SaaS, because a customer is not tied to one firm. In single-firm builds, customers need M2 (and M20 on mobile).
- **Service-center (free tenant):** SC organisations have no plan, modules, limits or expiry (DECISIONS 2026-12-10). This is an intentional change: today an SC org whose expiry has passed is blocked at login. SC endpoints (`service-center/*`) filter items and challans to firms with M11 on and not `blocked`. Accept/status writes are refused for firms in `readOnly`.
- **Public:** see P2.3.3.

### P2.3.6 Web UI

- `components/entitlements/entitlements-provider.tsx` (new) loads `GET /api/me/entitlements` after login. The login response already carries them, so nothing flickers. It exposes `useEntitlements()` and `useCanUse(moduleKey)` = `canUse({ role, permissions }, ent, key)` from `lib/modules/access.ts`.
- `components/entitlements/surfaces.ts` (new, frontend-owned) maps each dashboard tab, sub-tab, header button and panel to a module key. This covers the 7 dashboards, `stock-view.tsx` sub-tabs, on-site sub-tabs, the parts/DOA panels and the RMA stock picker. Every `TabsTrigger`/`TabsContent` pair is filtered by it. Off modules are **hidden, not greyed** (US-002).
- `app/not-included/page.tsx` (new): a friendly "Not included in your plan" page with the provider's contact. Single-firm wording: "Not included in your license". Dashboards accept `?tab=` and route an off module there. API errors with `code: FEATURE_DISABLED` show the same message in a toast.
- Limit-aware buttons and KPI cards read `ent.limits` and `GET /api/me/usage`. The hard-coded `2/5/100/200` at `firm-admin-dashboard.tsx:526-528,618-619` and `employee-dashboard.tsx:462-464` are removed. Banners appear at 80% / 100% of a limit, during grace (daily, with the end date) and in read-only. In read-only all create/edit buttons are disabled and the reason is shown.
- A record that references an off module (for example an RMA with an old challan) still opens. The link to the off module renders as plain text (US-002).

### P2.3.7 Flutter

- `core/entitlements.dart` (new) is the model, cache and refresh logic. It is fetched with the login response and from `GET /api/me/entitlements`, cached per user with `SecureStore`/prefs (offline screens keep working), and refreshed on launch, foreground, a version-header change and `FEATURE_DISABLED`.
- `UserSession.hasModuleAccess(key)` (`core/api_client.dart:496`) keeps its meaning (employee permissions). The new `AppSession.canUse(moduleKey)` combines it with firm modules. `firm_shell.dart:45-67`, `more_screen.dart:44-95`, `branch_shell.dart`, `engineer_home.dart`, `customer_home.dart` and `service_center_home.dart` filter on it.
- Error handling: `FEATURE_DISABLED` → "This feature is not available for your organization. Please contact your administrator." (PRD US-002 wording, identical on iOS and Android). `ACCESS_READ_ONLY`/`ACCESS_BLOCKED` → neutral access notices. **Decided (2026-12-11): the mobile app never shows expiry, grace or read-only end dates** (PRD US-002, App Store 3.1.1). The `access.*On` dates in the payload are for web only, and the app also ignores `provider`. The new messages never contain the phrase "account is inactive", which `core/api_client.dart` treats as a forced sign-out.
- No screen on either store shows a plan, price, upgrade or expiry detail for firm users. The firm-admin Transactions tab (`firm_shell.dart:67`) and the expiry cards (`dashboard_tab.dart:80-98`) are removed on Android too (PRD US-002/US-020: identical across stores). Master-admin (Founder) expiry editing on Android stays, using the new endpoint. Module and plan editing is web-only.

### P2.3.8 Error contract (all additive: existing `{ error }` plus `code` and details)

| HTTP | `code` | `error` (server text, safe for any client and both stores) | Extra fields |
|---|---|---|---|
| 403 | `FEATURE_DISABLED` | "This feature is not available for your organization. Please contact your administrator." | `module` |
| 403 | `LIMIT_REACHED` | "Your organization has reached its limit of {limit} {resource}. Ask your administrator to contact the provider." | `limit`, `usage`, `resource` |
| 403 | `ACCESS_READ_ONLY` | "Your organization's access is read-only. You can view and export records. Please contact your administrator." | `readOnlyEndsOn` |
| 403 | `ACCESS_BLOCKED` | "Your organization's access has ended. Please contact support." | none |
| 422 | `MODULE_DEPENDENCY` | "These modules depend on each other." | `missing`, `dependants` |
| 400 | `MODULE_NOT_ENABLED` | "Permission for a module that is not enabled cannot be granted." | `keys` |
| 404 | `EDITION_NOT_AVAILABLE` | "Not found." | none |
| 503 | `SETUP_REQUIRED` | "This server has not been set up yet." | none |
| 503 | `LICENSE_INVALID` | "License problem. Please contact your administrator." | `reason` (owner/admin only) |

The web can show stronger wording for firm admins ("Not included in your plan. Contact your provider.") by mapping `code`. Server text stays neutral, because old app versions display server messages as they are.

## P2.4 Employee permissions × firm entitlements

- **Rule (US-010):** `canUse(user, module) = firmModuleOn(module) AND roleAllowed AND (role != 'employee' OR permissions === undefined OR permissions.includes(module.permissionKey))`. Modules flagged `adminOnly: true` in the registry (reports, deleted-logs, employees) have no `permissionKey` and are never grantable to employees, exactly as today (they are role-gated routes). `branches` uses permission key `on-site`, so an employee needs `on-site` plus M6 on.
- **Stored data is never rewritten.** `users.permissions` keeps any keys of modules that are off. They have no effect while the module is off and work again when it comes back on. `undefined` (legacy full access) stays `undefined`.
- **Granting:** create/update employee (`firm-admin/employees/**`, `employee.service.ts`) rejects keys of off modules with `400 MODULE_NOT_ENABLED`. On update the server stores `(requested ∩ onKeys) ∪ (previous ∩ offKeys)`, so hidden keys survive an edit made while they were invisible.
- **Picker:** web `create-employee-modal.tsx`/`edit-employee-modal.tsx` and Flutter `employees_tab.dart:40-51` show only keys whose module is on. Flutter's duplicated key list moves to `core/modules.dart` and is covered by the contract test.
- Engineer flag `on-site-create` is effective only while M4 is on.
- Branch managers and engineers are governed by role plus module (`loginRoles`). An engineer whose firm turns M5 off cannot sign in. If M4 is off but M10 is on, the engineer only sees installations.
- **Test matrix (US-010):** roles {firmAdmin, employee with explicit list, employee legacy, engineer} × module on/off × permission yes/no, for each of the 9 permission keys. Lives in `tests/lic/unit/access-matrix.test.ts` (pure function) and `tests/lic/e2e/permissions.test.ts` (HTTP).

## P2.5 Limits

### P2.5.1 Definitions (Q3: employees, engineers, monthly service requests, products, storage, branches)

| Limit key | Counts | Freed by | Enforced in |
|---|---|---|---|
| `employees` | `users` with `role: 'employee'` in the firm, any status except `rejected` (same as today's count at `employee.service.ts:36`) | deleting the account | `employee.service.ts createEmployee` |
| `engineers` | `users` with `role: 'engineer'` (firm and branch engineers) | deleting | `engineer.service.ts` create |
| `monthlyServiceRequests` | RMAs created in the current calendar month in `BUSINESS_TIMEZONE` (default `Asia/Kolkata`) | not freed by deletion (as today; prevents create-delete loops) | `serviceRequest.service.ts` create (replaces `:394-400`, `:515-518`) |
| `products` | `products` in the firm | deleting | `product.service.ts` create (replaces the commented check `:4,:43`) and any bulk path |
| `storageGb` | bytes recorded in `fileObjects` for the firm (uploads + generated PDFs) since rollout; legacy objects are counted by a best-effort backfill of firm-prefixed PDFs | deleting the referencing record does **not** free bytes in MVP (no object deletion exists today) | `upload.service.ts uploadFile`, `pdf-utils.ts uploadPdfToMinio` |
| `branches` | `onSiteBranches` in the firm | deleting | `onSiteBranch.service.ts` create |

End customers (role `customer`), service-center accounts, contacts, companies and service centers are never counted (Q14, Q3). The registry allows adding more limit keys later without a data migration.

New uploads are stored under `<type>/<firmId>/<file>` (today `<type>/<file>`, `upload.service.ts:35`). This makes accounting, export and SaaS→lifetime migration possible. Old URLs keep working.

### P2.5.2 Counting and concurrency (US-007: two users cannot both take the last slot)

- **Record-count limits** (`employees`, `engineers`, `products`, `branches`) use `withLimitSlot(firmId, key, adding, fn)` in `lib/entitlements/limits.ts`. The steps: if unlimited, run `fn`; otherwise acquire the `limitLocks` mutex `"<firmId>:<key>"` (`findOneAndUpdate` on an expired or missing lock, up to 2 s of retries, 10 s TTL), run `countDocuments`, refuse with `LIMIT_REACHED` when `count + adding > limit`, run `fn` (the insert), then release. The count is exact with no stored counter to drift. Creation is rare, so the cost of the lock is negligible. Bulk creation passes `adding = n`: all or nothing, no partial records.
- **Monthly service requests** use a period-keyed counter. `_id = "<firmId>:monthlyServiceRequests:<YYYY-MM>"`, `updateOne({ _id, count: { $lt: limit } }, { $inc: { count: 1 }, $setOnInsert: {...} }, { upsert: true })`. A duplicate-key error means the limit is reached. A limit of `0` refuses before the update. When unlimited, the counter still increments for usage display. If the RMA insert later fails, the reservation is undone (`$inc: -1`). The same value is mirrored to `firms.monthlyRequestCount` during R1.
- **Storage** checks `used + file.size <= limit` without a lock. Concurrent uploads can overshoot by at most the files in flight; this is accepted and documented.
- **At 80% and 100%** (first time per firm, resource and period), `usageAlerts` is written. The firm admin/owner gets an in-app alert (neutral wording on mobile). At 100% in SaaS the Founder is also notified: a new master-admin alerts list, because the master-admin web UI has no bell today.
- **Over limit** (Founder lowered a limit below usage): nothing is deleted. Only new creation is refused (US-006).
- `lib/services/subscription.service.ts` (`canAddResource`, never called) is deleted in favour of `limits.ts`. This is the only removal, and it is dead code.

### P2.5.3 Monthly reset without a job

The period key is computed from the clock (`YYYY-MM` in `BUSINESS_TIMEZONE`), so the count starts at 0 on the 1st with no reset job. This makes the missing scheduler (T-105, MODULES A6) irrelevant. At migration the current period's counter is seeded from the **actual** number of RMAs created this month (`serviceRequests.createdAt`), not from the possibly stale `monthlyRequestCount`. If production never ran the cron, some firms may be refused today because of a stale counter, and the new code would let them create RMAs again. That is a correction, listed in P2.8.4 for the Founder to confirm. Old period documents are kept as usage history.

## P2.6 Subscription lifecycle (SaaS only)

### P2.6.1 States (DECISIONS 2026-12-10: 5-day grace → 30-day read-only → blocked)

```
expiry date D (firms.subscriptionExpiryDate), day boundaries in BUSINESS_TIMEZONE
active    : no expiry date, or now <= end of day D
grace     : now <= end of day (D + graceDays)                          default 5
readOnly  : now <= end of day (D + graceDays + readOnlyDays)           default 30
blocked   : after that
```

`graceDays`/`readOnlyDays` come from `firms.entitlements.lifecycle` (copied from the template, overridable per firm). `lib/entitlements/lifecycle.ts` is a pure function and is unit-tested with fixed clocks, including the day boundaries and timezone. Computing the state on the server's clock in one timezone satisfies US-008.

| State | Sign-in | Reads / export / PDFs | Writes | Customers track | Web | Mobile |
|---|---|---|---|---|---|---|
| active | yes | yes | yes | yes (M3) | expiry shown on "My plan" | nothing |
| grace | yes | yes | yes | yes | daily banner for admins with end date | neutral notice with **no date**: "Your organization's access will end soon. Please contact your administrator." |
| readOnly | yes | yes | `403 ACCESS_READ_ONLY` | yes | read-only banner; create/edit disabled | neutral read-only notice |
| blocked | `403 ACCESS_BLOCKED` | no | no | no | login error | login error |

The token keeps `isGracePeriod`/`gracePeriodEndDate` (now set for grace and read-only) so old clients still show their banner.

### P2.6.2 What replaces the user-status mutations

- `login.service.ts:56-74`: the block that sets the firm `inactive` and runs `users.updateMany(... status: 'inactive')` is **removed**. Login computes `access.state` and refuses only when `blocked`. Nothing is written.
- `firm.service.ts:182-209` (`updateFirmSubscriptionDetails`): the `users.updateMany` at `:203-207` is **removed**. The function becomes an adapter (used by the old `PUT master-admin/firms/[id]/subscription`, still called by older Android master-admin builds). It sets the expiry. It maps `enableWhatsApp` to an M18 override and `accessibleTallyCollections` to the setting. It maps `subscriptionTier` to switching between `legacy-basic` and `legacy-advanced` **only if** the firm is on a Legacy template; otherwise the tier is ignored. It writes audit entries.
- The new `PUT /api/master-admin/firms/[id]/access` sets expiry and lifecycle overrides (API.md). Setting a future date returns the firm to `active` on its next request. No user documents are touched.
- `master-admin/transactions` (payment extends expiry, `route.ts:53,88-93`) keeps its behaviour and adds an audit entry.
- Out of scope, flagged: `firm.service.ts:342-361`. When the Founder toggles a *firm admin's* status, the change cascades to all users. That is a deliberate Founder "suspend firm" action, not expiry or renewal, so it is unchanged in R1. The recommended follow-up is a firm-level `suspended` flag (P2.19 risk 9).

### P2.6.3 Users already deactivated by the old rule

Today's data cannot tell users deactivated by expiry from users a firm admin deactivated on purpose (both are `status: 'inactive'`). The migration does **not** reactivate anyone. For firms whose expiry plus 5 days has passed and whose users were all set inactive, it records `firms.legacyExpiryDeactivation = { userIds }`. When the Founder renews such a firm, the renewal dialog lists those users with checkboxes (default: all ticked, deselect anyone disabled on purpose) and sends `reactivateUserIds`. That is an explicit, audited Founder action, not a side effect (TASKS T-108 note). From then on no expiry path changes `users.status`.

## P2.7 Audit log (US-011)

- Collection `entitlementAudit`: `{ _id, at (server time), actor: { id, name, role } (system writes: { id: null, name: 'system:migration', role: 'system' }), firmId | null, licenseId | null, action, item, before, after, note (visible to firm), internalNote (Founder only), requestIp, source: 'web' | 'mobile' | 'script' }`.
- Actions: `module.set`, `limit.set`, `lifecycle.set`, `template.apply`, `template.create`, `template.update`, `template.archive`, `template.propagate` (one entry per affected firm), `expiry.set`, `users.reactivate` (P2.6.3), `license.issue`, `license.reissue`, `license.revoke`, `license.install` (single-firm), `recovery.issue`, `recovery.redeem`, `tamper.detected`, `migration.legacy`, `provider.set`.
- **Append-only:** the API has no update or delete; the service layer only calls `insertOne`. Indexes `{ firmId: 1, at: -1 }`, `{ at: -1 }`, `{ 'actor.id': 1, at: -1 }`, `{ licenseId: 1 }`. Retained at least 2 years (no TTL).
- Readers: Founder `GET /api/master-admin/audit` (filters + CSV). Firm admin/owner `GET /api/firm-admin/plan-history` (own firm, no `internalNote`). Single-firm owner sees the license and tamper entries on the license page.
- Refused attempts (dependency break, permission for an off module) are not audit entries. They are logged to the server log (`[entitlements] refused ...`), per US-011.

## P2.8 Legacy rollout: zero behaviour change, how it is proven, rollback

### P2.8.1 Steps (R1)

1. **Before release:** `scripts/lic/usage-report.ts` (read-only) runs against a `mongodump`. For each firm it reports: tier, expiry, access state under old and new rules, which modules hold data, counts per limit, stored versus actual monthly RMA count, users inactive while the firm is expired. The Founder reviews it (PRD success metric 2).
2. **Deploy R1 with `ENTITLEMENTS_ENFORCEMENT=shadow`.** Because of the lazy Legacy default (P2.2.3), every firm already resolves to Legacy before any data is written.
3. **Run `scripts/lic/migrate-r1-legacy.ts --dry-run`, then for real.** It is idempotent. It seeds the templates; for each firm without `entitlements` it writes `plan` + materialized `entitlements` = Legacy for its tier (M18 = `enableWhatsApp`); it seeds the current-period RMA counters from actual counts; it records `legacyExpiryDeactivation`; and it writes one `migration.legacy` audit entry per firm. It never touches `users`.
4. **Watch shadow logs for 7 days.** The rule: zero `would-deny` lines for firms on Legacy, except the intended ones listed in P2.8.4.
5. **Set `ENTITLEMENTS_ENFORCEMENT=on`.**

### P2.8.2 How "no behaviour change" is tested (US-009)

- **Guard parity test** (`tests/lic/parity/guard-parity.test.ts`): for every route in the route table × every role allowed by its `withAuth` call × {legacy-basic, legacy-advanced} × {no expiry, future expiry, in grace}, the new guard's decision must equal the old one (allow, or the old employee-permission 403).
- **Existing suites unchanged:** `tests/ws/**` (vitest), `tests/security/*.mjs`, `tests/ws-e2e`, Flutter `flutter test` must pass **without edits**. They create firms without the new fields, so they exercise the lazy Legacy path.
- **UI parity:** a pure function `visibleTabs(role, permissions, entitlements)` (web) and Flutter widget tests of the shells. With Legacy entitlements both must produce exactly today's tab lists for every role and permission combination.
- **Data parity on a production copy:** `scripts/lic/usage-report.ts --compare` runs before and after the migration on the same dump and shows zero difference in visible modules per role and in counts.
- **Old mobile app** (current store build) against the R1 server: login, every tab and offline queue replay must work (QA_REPORT_MOBILE checklist).

### P2.8.3 Rollback

- **Per firm:** "Reset to Legacy" (`POST /api/master-admin/firms/[id]/entitlements/apply-template { templateKey: 'legacy-…', clearOverrides: true }`). One action, audited.
- **Whole release:** redeploy the previous build. All new data is additive and ignored by old code. The mirrored fields (`enableWhatsApp`, `subscriptionTier`, `monthlyRequestCount`) are current, so old code behaves as before R1. One caveat: old code would again deactivate users at login for firms past grace. Re-enable R1 rather than leaving the rollback running for long.
- **Instant kill switch without redeploy:** `ENTITLEMENTS_ENFORCEMENT=off`, then restart the process.

### P2.8.4 Intentional differences (each needs to be listed in the release note; D1-D3 need the Founder's OK)

1. The web "Add employee" button for Basic firms blocks at 2 (matching the API) instead of 1. This is a UI bug fix.
2. The monthly RMA count is now the real count for the calendar month. Firms blocked today only because a stale counter never reset will be unblocked (depends on T-105).
3. Expired firms get 30 days of read-only after the 5-day grace instead of an immediate block. This applies the Founder decision of 2026-12-10, through the Legacy template's `readOnlyDays: 30`. It can be set to 0 to keep the old rule.
4. Service-center organisations no longer expire (Founder decision: SC accounts are free).
5. Expiry is measured to the end of the expiry day in IST, not the exact time stored. This adds less than one day of leniency.
6. Android firm admins no longer see the subscription Transactions tab or plan/expiry cards (PRD US-002: identical stores). The web still shows them.
7. Firms with M15 on and no Tally collections see a "not connected" notice instead of an error tab.
8. Rejected employees are not counted toward the employee limit (the old Basic cap counted them). Slightly more permissive.

## P2.9 Editions and single-firm mode

### P2.9.1 Edition selection

- `lib/edition.ts` exports `EDITION` and `edition()`, both written as the literal `process.env.SMARTCARE_EDITION` so that `next.config.mjs` (`env: { SMARTCARE_EDITION: ... }`) inlines it at build time. Single-firm packages are built with `SMARTCARE_EDITION=single-firm` (`npm run build:single-firm`). In a production single-firm bundle the value is a constant: changing `.env` at runtime has no effect, and turning it into SaaS requires patching the compiled code (P2.13.3). Under `next dev` and in tests `edition()` follows the live environment on purpose, so a test can switch editions.
- Every edition read goes through that literal: `lib/edition.ts`, `proxy.ts`, `instrumentation.ts`, the entitlement config, the storage config (review M4 fixed: it used to read the edition at runtime) and `app/api/licenses/status`.
- **What CI proves about this (review M7, `scripts/check-edition-build.mjs`, run after `next build` for both editions in `.github/workflows/ci.yml`):**
  1. `required-server-files.json` records the expected `SMARTCARE_EDITION`.
  2. No compiled server or client file under `.next` (build cache and `.next/dev` excluded) still contains the text `process.env.SMARTCARE_EDITION`, i.e. no runtime read survived. The compiled `instrumentation` and `proxy`/`middleware` entries must exist and are part of that scan.
  3. The string `single-firm` is present in the server chunks.
  4. Neither the test-key marker `SMARTCARE_TEST_LICENSE_KEY_FINGERPRINT`, the test `kid` `sc-lic-test-1`, nor any base64 line of `tests/lic/fixtures/test-keys/test-public.pem` appears anywhere in `.next`.
  5. A self-test step plants each of those needles in turn and fails the job if the check does not catch it.

  Limits of that proof: it covers the build CI made, not automatically the image the Founder ships (the R3 release pipeline must run the same script on the exact artefact). It scans for `test-public.pem` only, not `other-public.pem` (the second committed test key pair). Unit tests assert that `PRODUCTION_PUBLIC_KEYS` is empty today and holds no `kid` containing "test"; once T-186 adds the real key, a check that compares key bodies against the committed test PEMs is the stronger guard.
- The SaaS build needs no license. Only the Founder deploys it, and it keeps today's behaviour with DB-driven entitlements. This avoids an outage risk on smarttcare.com from a missing or expired license.
- **Single-firm enforcement is always on (review C1).** `ENTITLEMENTS_ENFORCEMENT` and `LIMITS_ENFORCEMENT` are SaaS rollout switches only; a single-firm build ignores them (P2.3.1).

### P2.9.2 What changes in a single-firm build (implements PRD section 7)

| Multi-firm thing | Single-firm behaviour | Implementation |
|---|---|---|
| Master-admin firm management (Firms, Firm Admins, Service Centers, Customers tabs, subscription dialog, receipts, master-admin WhatsApp settings) | Absent. All `master-admin/*` routes 404 `EDITION_NOT_AVAILABLE`. The dashboard switch never renders `master-admin-dashboard.tsx`. | Route table `editions: ['saas']`. Edition role mask refuses `masterAdmin` logins. |
| Firm self sign-up, pending approvals, SC self sign-up | Off. `/register` shows only customer sign-up when M2 is licensed, otherwise redirects to sign-in. | `auth/register` firm/SC paths are SaaS-only. |
| Public firm list | Off. The firm is implicit. `public/firms` returns the one firm; clients hide the picker. | `guardPublic` |
| Service centers (M11) | The firm's own partners. The owner/firm admin creates SC logins from the service-center address book (`POST /api/firm-admin/service-center-accounts`). An SC account belongs to this install only (DECISIONS: separate accounts per server, free). The "serves many firms" behaviour collapses naturally because there is one firm. | New route. `serviceCenter.service.ts` phone match unchanged. |
| Customers | Belong to this install. Self sign-up only if M2 is licensed. | |
| WhatsApp inbox | Becomes the firm's own inbox for owner + firm admins when M18 is licensed and WhatsApp is configured, using the firm's own WABA. | `master-admin/whatsapp/*` logic is reused under `firm-admin/whatsapp/*` (single-firm only). Webhook uses `installSettings` secrets. |
| Public tracking and inquiries | Kept if M3 is licensed, with firm branding. Inquiries notify owner + firm admins (`notifyInquiryReceived` target switch). A firm-level "Inquiries" view. | |
| Subscription UI, expiry, grace, read-only, receipts, transactions, monthly reset | Fully off. `access.state` is always `active`. Limits come from the license and are shown read-only on the license page. | resolver (P2.2.3) |
| Pending sign-ups / Inquiries tabs | Pending sign-ups: off. Inquiries: moved into the firm dashboard (above). | |
| Account-deletion requests from firm roles (`accountDeletion.service.ts:63`) | Become inquiries for the owner. | |
| Platform notices / payment reminders (`notifyFirmFromPlatform`) | Off. | SaaS-only route. |
| Marketing homepage `/home`, pricing | `/home` redirects to sign-in, or to a branded tracking page if M3. | page-level edition check |
| Public tutorial `/tutorial` (files read from `TUTORIAL_DIR`, not part of the build) | 404 for the page and its files. No Tutorial button in the header or on the sign-in screen. | `isSingleFirm()` in `app/tutorial/*`, `components/homepage/header.tsx`; `brand.singleFirm` in `components/login-form.tsx` |
| Legal pages | Generic text with the firm (from settings) as operator and the firm's contact details. The firm is responsible for its own policy (noted in the install guide). | `components/legal-page.tsx` reads `/api/instance` |
| Reports across firms, firm filters, firm columns in exports | Removed (only one firm exists; columns hidden when `edition == single-firm`). | |
| Branding | Firm name and logo in the web header, login page, PDFs, Excel titles, WhatsApp template variables and the mobile login (via `/api/instance`). "Powered by SmartCare" stays (PDF footers `pdf-utils.ts:212,425,691`, web footer, mobile login) unless the license has `whiteLabel: true`. | `lib/branding.ts` `brand()` |
| Tally (M15) | The firm's own Tally DB (`MONGODB_TALLY_URI`). The owner chooses the visible collections in settings (all by default). The owner connects the Tally Connector under Administration > Tally (`docs/TALLY_CONNECTOR.md`). | |

### P2.9.3 Owner ("Master") role

- New role `owner` (display name "Master"), single-firm only, exactly one per install: partial unique index `single_owner` on `users.role` (`partialFilterExpression: { role: 'owner' }`), created at boot and in the wizard's owner step (review L7). It is created by the setup wizard and has `firmId` = the install's firm. The wizard's owner step takes `mustChangePassword` (default false; true for a Founder-hosted hand-over).
- **The license belongs to the install's one firm (review M2).** `installState.setup.firmId` (fallback: the oldest non-service-center firm) is the only firm that gets the licensed modules and limits. Any other `firms` document a firm inserts into its own DB gets nothing licensed and `access: blocked`, and a `tamper.detected (firm)` entry is written.
- **Can:** everything `firmAdmin` can (role expansion in `withAuth`). In addition: create, disable and reset passwords of firm admins and all other users. Assign roles and employee permissions (within licensed modules). Edit firm profile and branding. Set integrations (WhatsApp, email, storage test). View the license page (read-only: modules, limits with usage, domain, updates-until, license id, app version). Paste a new license key. Run a full data export. Generate the mobile-connect QR.
- **Cannot:** switch modules or change limits. No such API exists in a single-firm build: there is no `master-admin/*` route and no `PUT …/entitlements`. The resolver ignores the DB, so even a hand-crafted request or DB edit does nothing (US-014).
- **Master password (DECISIONS 2026-12-10):** in single-firm, `findMasterAdminByPassword` (`login.service.ts:27-43`) looks only for the active `owner` and only unlocks users of the same firm (every user on the install). The owner account itself cannot be opened by override. It keeps today's global rate limit (`:25`), the `loginAuditLogs` record and the `masterOverride` restrictions on profile actions. `masterAdmin` users found in a single-firm DB cannot sign in and produce a `tamper.detected` entry. **There is no Founder account or key on a lifetime install** (Q13). The one exception is remote owner recovery, kept by Founder decision on 2026-12-11 (P2.10.7, P2.13.3 (b)). Support works by the owner creating a temporary support user.
- **Password policy for owner and firm admins (single-firm, DECISIONS 2026-12-11): at least 12 characters with letters and digits** (`passwordPolicyError` in `owner.service.ts`). It is enforced on every path that sets such a password: the wizard's owner step, owner-created and owner-reset firm-admin passwords, `profile/update`, forgot-password by OTP (`resetPasswordWithOtp`, review M3), `updateAnyUserPassword` and recovery-token redemption. Other roles keep the existing 6-character minimum. The existing per-identifier rate limits apply. The package ships no default password; the wizard forces one to be created. An account created or reset by the owner gets `mustChangePassword: true` and can only call `profile/update`, `auth/*`, `instance` and `health` until it changes its password (`403 PASSWORD_CHANGE_REQUIRED`).
- Recovery when the owner loses access: a signed 48-hour recovery token issued remotely by the SaaS master admin (P2.10.7). **This is a deliberate, Founder-accepted exception to "no Founder access"** (DECISIONS 2026-12-11): see P2.13.3 (b).

## P2.10 License

### P2.10.1 Format

A license file (`smartcare-license.txt`) holds two compact JWS tokens signed with **Ed25519** (`alg: EdDSA`). As built, signing and verification use Node's built-in `crypto` (no `jose`). Verification is strict: each base64url segment must re-encode to itself, the header must be exactly `{ alg, kid, typ }`, `alg` is pinned to EdDSA, the `kid` must be trusted, the payload is parsed only after the signature verifies, and the zod payload schemas are `.strict()`. The instance certificate must match the license field by field.

```
-----BEGIN SMARTCARE LICENSE-----
<license JWS>
-----END SMARTCARE LICENSE-----
-----BEGIN SMARTCARE INSTANCE CERTIFICATE-----
<instance-cert JWS>
-----END SMARTCARE INSTANCE CERTIFICATE-----
```

Protected header: `{ "alg": "EdDSA", "kid": "sc-lic-2026-1", "typ": "<type>" }`. Each kind of signed object has its own `typ`, and verification checks it, so one kind cannot stand in for another. The kinds are: `smartcare-license+jws`, `smartcare-instance+jws`, `smartcare-recovery+jws`, `smartcare-revocation+jws`.

License payload:

```json
{
  "v": 1,
  "lid": "LIC-2026-0007",
  "seq": 2,
  "supersedes": 1,
  "edition": "single-firm",
  "issuedAt": "2026-12-10",
  "firm": { "legalName": "Acme Electronics Pvt Ltd", "contactName": "Sunil Verma", "email": "it@acme.example", "address": "12 MG Road, Pune" },
  "domains": ["service.acme.example"],
  "hosting": "self",
  "modules": ["service-requests", "contacts", "products", "companies", "stock", "on-site", "engineers", "whatsapp-notifications", "mobile-app", "employees"],
  "limits": { "employees": 25, "engineers": 15, "monthlyServiceRequests": null, "products": null, "storageGb": 50, "branches": 0 },
  "whiteLabel": false,
  "provider": { "name": "SmartCare Support", "email": "support@smarttcare.com", "phone": "+91 90000 00000" },
  "updatesUntil": "2027-12-10",
  "revocationCheck": true,
  "warnDays": 7,
  "directoryCode": "ACME7Q"
}
```

The instance-cert payload is a public subset that is safe to serve to anyone: `{ "v":1, "lid", "seq", "edition", "domains", "firmName", "whiteLabel", "issuedAt" }`. The Founder's SaaS gets its own instance certificate (`lid: "SAAS"`, `domains: ["smarttcare.com"]`), served from env `SMARTCARE_INSTANCE_CERT`. The key holds no secrets (PRD US-012). Changing any character breaks the signature.

### P2.10.2 Keys

- The **private key** (Ed25519, PKCS#8 PEM) lives only on the Founder's SaaS server, in env `LICENSE_SIGNING_KEY` (or a file with mode 600 named by `LICENSE_SIGNING_KEY_FILE`). It is never stored in MongoDB and never in a package. A copy of the offline backup is kept by the Founder (password manager plus a printed or USB copy). `scripts/lic/sign-license.ts` signs from a JSON file on the Founder's laptop, for when the SaaS server is down or for an offline-only Founder workflow.
- The **public keys** are embedded in the build at `lib/license/trusted-keys.ts` as a `kid → SPKI PEM` map. Two slots let the key be rotated: current and next. A key rotation ships a build that trusts both; licenses are re-issued over time.
- **As built, `PRODUCTION_PUBLIC_KEYS` is empty** until the T-186 key ceremony. No real license can verify and the issuer refuses to sign (`SIGNING_KEY_MISSING`: the signing key must match a trusted public key for `LICENSE_SIGNING_KID`, or the only trusted `kid`). This is the safe default and a release blocker for the first real license.
- **Test key (DECISIONS 2026-12-11, replaces `SMARTCARE_TRUST_TEST_KEY`):** test key material lives only in `tests/lic/fixtures/test-keys/` (two committed test key pairs: `test-*` and `other-*`). Tests register the public key with `registerTestPublicKey`, which throws unless `NODE_ENV === 'test'`. Next inlines `NODE_ENV=production` into builds, and nothing in `lib/**` or `app/**` imports the fixtures, so a firm that sets `NODE_ENV=test` or the old variable on its server still trusts no test key. The runtime variable no longer exists. CI checks are in P2.9.1.
- `scripts/lic/gen-keypair.ts` is run once by the Founder with devops help (T-186). The procedure is documented in the runbook.

### P2.10.3 Verification (single-firm build)

- **At boot** (`instrumentation.ts` `register()`, Node runtime) and **every 6 hours** (in-process timer, retried every minute while the DB cannot be read). The license is loaded from `installState.licenseJws` or, when `SMARTCARE_LICENSE_FILE` is set, **only** from that file. Checks, in order: file shape and strict schema (MALFORMED), trusted `kid` (UNKNOWN_KEY), signature of license and certificate and certificate-matches-license (BAD_SIGNATURE), `edition == 'single-firm'` (WRONG_EDITION), `lid` equals `installState.lid` (WRONG_FIRM), `seq >= installState.highestSeq` (OLDER_THAN_INSTALLED), host of `APP_PUBLIC_URL` licensed (WRONG_DOMAIN, P2.10.4). The result is kept in memory (`licenseState()`, held on `globalThis` so instrumentation and every route bundle share it). The resolver reads only that memory object. The DB copy is just text that is re-verified every time it is loaded. Until the first verification finishes the state is `pending`, which grants nothing.
- **Rollback floor (review M1).** After every successful verification `installState.highestSeq` is raised with `$max` (never lowered), in file mode too, so a `SMARTCARE_LICENSE_FILE` install has a floor as well. A later load of a lower `seq` is OLDER_THAN_INSTALLED and the install becomes unlicensed. The floor lives in the firm's own DB, so it stops accidents and casual swaps, not a firm that edits it (P2.13.3 (a)).
- **No fallback to an older key (DECISIONS 2026-12-11).** Only one license text is ever loaded (the stored one, or the file). If it is damaged, the install becomes unlicensed until the owner pastes a good key; it never falls back to an older stored key, because that would let a firm damage the newest key to get an older, more generous one back.
- **On paste** (`POST /api/license`, owner) the same checks run. `lid` must equal the installed `lid` (a key for another firm is refused) and `seq` must be at least `highestSeq` (add-ons only move forward, US-016). The write is conditional on `highestSeq` not being above the new `seq`, so two concurrent pastes cannot lower it. On success the license is stored, `highestSeq` is raised, `problem` is cleared, the cache is invalidated and the in-memory state is refreshed at once (modules appear within seconds, no restart, no data change), and `license.install` is audited. In file mode paste is refused with `409 LICENSE_FILE_MANAGED`.
- **Clock sanity:** `installState.lastSeenAt` only moves forward (`$max`) and is not advanced while the clock looks wrong. If `now < lastSeenAt − 24 h`, or `now < issuedAt − 1 day`, the state is flagged `clock.suspect`. As built this (1) logs `[license] tamper.detected (clock)` on every verification, (2) is returned as `clock: { suspect, reason }` in `GET /api/license`, and (3) fails the `clock` line of the wizard's health step. It also writes a `tamper.detected` audit entry and the web shows the owner a warning. It never locks the app: lifetime has no expiry, so the clock matters only for recovery-token expiry, the warning countdowns and the revocation answer's 24 h window (P2.13.3 (d)).

### P2.10.4 Domain binding

- **Boot:** the host of `APP_PUBLIC_URL` must be in `license.domains` (loopback is not accepted here). A mismatch makes the license `active` with `problem = WRONG_DOMAIN`. The window start (`installState.problem.since`, with the license `seq`) is persisted and kept across restarts while the same problem persists. After `warnDays` the resolver returns `access: blocked` for every request.
- **Per request** (`lib/handlers/host-binding.ts`, part of the single-firm gate): the host (`Host`, or the first value of the header named by `TRUSTED_HOST_HEADER` behind a proxy) must be in `license.domains` or be `localhost`/`127.0.0.1`/`::1` (health checks, SSH-tunnel administration). A mismatching request is served normally during a warning window of `warnDays` (default 7), then answered `503 LICENSE_INVALID` (reason `WRONG_DOMAIN` for owner/firm admin). Only requests that arrive on an unlicensed host are refused; the licensed host keeps working. Always open on any host: `/api/instance`, `/api/health`, `/api/setup/*`; for the owner also `/api/license*` and `/api/auth/*`.
- **Where the per-request window starts (review L1).**
  - If the boot check already found WRONG_DOMAIN, the boot `since` is used.
  - Otherwise the persistent start (`installState.problem = { code: 'WRONG_DOMAIN', since, seq }`) is written by **the first authenticated owner or firm-admin request on a wrong host**, first writer wins (an atomic conditional update; a later request never moves `since`). There is no "seen twice" or minimum-interval rule. The in-memory state picks it up as `hostProblemSince`.
  - A forged `Host` from a customer, employee or unauthenticated caller only runs an in-memory window for that host (up to 50 hosts tracked; it restarts with the process) and never persists. Public routes run the host check only when they pass their request headers to `guardPublic` (sign-up, inquiries, the public firm list and public tracking do).
  - `hostProblemSince` and `warnDays` are returned by `GET /api/license`, and the owner sees a banner with the start date and lock date.
  - **Clearing (DECISIONS 2026-12-11; in the working tree, not yet committed at the time of writing):** every later wrong-host request updates `problem.lastMismatchAt` (at most one write per 10 minutes). At the next verification (boot or the 6-hourly re-check), if the boot check passes and there has been no mismatching request for **72 hours**, the stored window is dropped and cleared. Installing a new key (any `seq`) also clears it. So one admin visit via the LAN IP no longer leaves a window running for ever; it disappears within about 72 + 6 hours.
- **Honest scope.** Someone who controls the server and its proxy can make every request look like it came to the licensed host (rewrite `Host`, or set `TRUSTED_HOST_HEADER` to a header they control) and set `APP_PUBLIC_URL` to the licensed domain. The binding does not stop that, and with such a proxy the **web** app can be served publicly under another domain (links in messages would still point at the licensed domain). What does hold: the **mobile app connects only to a server whose instance certificate lists the host it is actually talking to** (P2.12), so the store app refuses a copy on another domain. The domain binding is therefore a deterrent and a clear signal of misuse, not a technical lock (P2.13.3).

### P2.10.5 License states and behaviour (US-015)

| Case | Detected | Fresh install (wizard) | Installed copy |
|---|---|---|---|
| Missing key | boot | wizard step 1 asks for the key | `unlicensed`: License problem page now (no valid entitlements exist); owner can sign in and paste a key |
| Malformed / bad signature / unknown `kid` / wrong `typ` / wrong edition (tampered) | boot, paste | refused with reason code | Paste refused, old key stays. At boot: `unlicensed` with that reason (no fallback to an older key, DECISIONS 2026-12-11); owner re-pastes a good key |
| Key for a different firm (`lid` mismatch) | paste, boot | n/a | refused (WRONG_FIRM), old key stays |
| Lower `seq` than `highestSeq` (rollback attempt) | paste, boot | refused | refused (OLDER_THAN_INSTALLED). At boot (e.g. an older file in `SMARTCARE_LICENSE_FILE`): `unlicensed` |
| Wrong domain at boot (`APP_PUBLIC_URL`) | boot | refused (steps 1-2 show the domain mismatch) | `problem = { code: WRONG_DOMAIN, since }`: banner for owner/admins for `warnDays` (default 7), then `access: blocked` for business screens and APIs |
| Wrong request host | request | n/a | requests on that host only: served for `warnDays`, then `503 LICENSE_INVALID` (P2.10.4). The licensed host keeps working |
| Revoked (only if the key has `revocationCheck` and the Founder's server answered about this exact `lid` and `seq`) | monthly check | n/a | `problem = REVOKED`: same warning-then-lockout as a boot wrong domain; unreachable server or bad answer = nothing happens (Q6) |
| Superseded by a newer `seq` (same conditions) | monthly check | n/a | `problem = SUPERSEDED`: a notice for owner/admins ("a newer key exists; install it"), **never a lockout** (DECISIONS 2026-12-11; working tree, not yet committed) |
| `updatesUntil` passed | license page | n/a | informational note only; software keeps running (US-018); the upgrade tool refuses feature releases (P2.13.4) |
| Clock rolled far back | boot, every 6 h | n/a | log line `tamper.detected (clock)`, `clock` field in `GET /api/license`, wizard health check fails; no audit entry and no web banner yet; no lockout |
| Unknown module names in key | verify | ignored | ignored (US-015) |
| DB edited: `firms.entitlements` (including malformed values), expiry | resolver | n/a | no effect; `tamper.detected` audited once a day (PRD NFR) |
| DB edited: a second `firms` document with its own admins | resolver | n/a | that firm gets nothing licensed and is blocked; `tamper.detected (firm)` (review M2) |
| DB edited: a `masterAdmin` user | login, `withAuth` | n/a | cannot sign in (401) and `tamper_detected` is logged |
| Env edited: `ENTITLEMENTS_ENFORCEMENT` / `LIMITS_ENFORCEMENT` | every call | n/a | ignored, enforcement stays on; one `tamper.detected (env)` log line (review C1) |
| Infrastructure error or malformed data in the entitlement path | every call | n/a | fails closed: 503 `LICENSE_INVALID` / blocked (review C2) |

**While the license is broken** (`unlicensed`, or a problem past its window): the owner can still sign in (`auth/login` lets the owner through `ACCESS_BLOCKED`) and can call `/api/license*` (view, paste a key) and `/api/auth/*`. `/api/instance` and `/api/health` stay open to everyone. Every other API answers 503 `LICENSE_INVALID` (with `reason` for owner and firm admins only) or 403 `ACCESS_BLOCKED`. As built that includes `/api/me/*` and the data export, so the owner cannot run an export during a lockout (see the DOC-R2 report: Founder/PM question). Recovery-token redemption also needs a license in `active` state (a wrong-domain or revoked license still counts as active; a missing or invalid one does not).

The License problem page (`app/license-problem/page.tsx`) shows one plain-language reason, the reason code, the provider contact and, for the owner, a "Paste new key" form. Before sign-in the provider contact comes from `GET /api/instance` and is only present when a genuine license has a problem (WRONG_DOMAIN, REVOKED) (DECISIONS 2026-12-11). With no valid license there is no signed contact to show; as built there is no contact embedded in the build either, so the page says "Contact details were not included with this license. Please contact the company that sold you this software." No data is touched or deleted in any case. `installState.problem` lives in the firm's DB: editing or deleting it (and restarting) restarts or extends a warning window. That is accepted and listed in P2.13.3.

### P2.10.6 Issuer (SaaS master admin only, US-012/016)

- The UI is a new master-admin "Licenses" tab (SaaS build only). The form collects: firm legal name, contact, email, address, domains, hosting (self / Founder), modules (with the same dependency validation as plans), limits, updates-until, white-label, revocation check (on by default), warn days, directory code (auto, editable), notes. A summary screen lists exactly what the key unlocks. Confirm signs and stores it.
- `licenses` collection: `{ _id: lid, firm, domains, hosting, directoryCode, status: 'active' | 'revoked', currentSeq, versions: [{ seq, payload, licenseJws, instanceCertJws, issuedAt, issuedBy, note, state: 'current' | 'superseded' }], createdAt, revokedAt? }`. `lid` is `LIC-<year>-<nnnn>` from a counter. Re-issue creates `seq+1` and marks every earlier version `superseded`. `currentSeq` is updated optimistically, so two concurrent re-issues cannot both win (`409 VERSION_CONFLICT`). A revoked license cannot be re-issued.
- **Reductions (US-016, review L3).** A re-issue that takes anything away needs `reduce: true`, else `409 REDUCTION_NOT_CONFIRMED { reduced }`. "Takes away" means: a module removed; a limit lowered (`null` = unlimited counts as the highest); an earlier `updatesUntil`; `whiteLabel` switched off; a domain removed; `revocationCheck` switched on; a lower `warnDays`. The confirmed reduction is written into the audit entry, in the same transaction as the change. The web dialog lists each reduction and needs a tick ("I understand this version takes these away and I have checked with the firm"). As built it does **not** yet say that the firm still holds its older key and that going back to it is detected only with `revocationCheck` (review M1 frontend item; P2.13.3 (a)).
- Every issuer action is `withAuth(['masterAdmin'])` and is audited in the same transaction as the change. The signing key is read only from env or file, checked against the trusted public key for its `kid`, never logged or returned, and every signed key is re-verified with the install-side code before it is returned.
- Download as a file or copy the text. Every issue, re-issue, revoke and recovery token is audited (P2.7).
- The issuer code lives under `lib/license/issuer.ts` and is imported only by SaaS-only routes. It still ships in single-firm bundles (one codebase), but without the private key it cannot sign anything.

### P2.10.7 Recovery token (Q10: signed, 48 h, Founder-issued after verifying the owner)

**Founder decision (DECISIONS 2026-12-11): recovery stays remote.** The review (H1) recommended binding redemption to a code only someone with access to the firm's server can read. The Founder chose to keep remote recovery, so the Founder can recover an owner without anyone on the firm's side touching the server, and accepted the residual risk in P2.13.3 (b). What was added instead is the hardening below.

- **Issue (SaaS, `POST /api/master-admin/licenses/[lid]/recovery-token`).** Master admin only. The body names how the owner was verified (`verifiedHow`, 3-500 characters, kept in the audit entry) and **re-enters the master admin's own password**, checked against the DB (wrong passwords: 5 per hour per admin, then 429). Rate limits: **3 tokens per license and 10 per master admin per 24 hours**. A revoked license gets no token. The `domain` must be one of the current version's domains (default: the first). Audited as `recovery.issue` with the nonce and expiry, never the token or the password. There is no alert outside the audit log on SaaS.
- **Token.** Payload `{ lid, domain, purpose: 'owner-recovery', iat, exp, nonce }`, `typ: smartcare-recovery+jws`, `exp - iat <= 48 h` enforced at verification.
- **Redeem (install, `POST /api/license/recover { token, newPassword, newEmail?, newPhone? }`, public).** Reachable before sign-in and while the license has a problem (setup gate only), single-firm only, 10 per IP per hour. Checks: the new password meets the owner policy (12+ characters, letters and digits); signature and `typ`; the install has an `active` license (else `WRONG_LICENSE`); `lid` equals the installed one; `domain` is licensed and equals the request host; not expired; nonce not used. A `newEmail` already used by another account is refused with `409 EMAIL_IN_USE` (review L2). Input errors never consume the token. The nonce is claimed atomically inside a transaction (two redemptions at once cannot both succeed). It then sets the owner's password (and email/phone if given), clears `mustChangePassword`, sets **`passwordChangedAt`**, and audits `recovery.redeem`.
- **Session revocation.** `withAuth` rejects any token issued before the user's `passwordChangedAt`, so every session the old owner had ends at once. As built only recovery sets `passwordChangedAt`.
- **Owner notification (H1 fix 2; template change DECISIONS 2026-12-11, working tree, not yet committed).** After the commit the install tries **both** channels for the **old** owner contact, independently:
  - WhatsApp: an approved template, logical name **`recovery_notice`** in `installSettings.templateMap` (default name `smartcare_recovery_notice`, language `en`, body variables `{{1}}` date and time in UTC, `{{2}}` license id). A free-form WhatsApp text is not delivered outside Meta's 24-hour window, so the firm must get this template approved on its own WABA (install guide). Until it is approved this channel fails.
  - Email: the same facts as plain text, "if you did not ask for this, contact your provider", when SMTP is set up and the old owner had an email. It is the fallback in practice.
  - Each channel's outcome (`accepted` = the provider took it, not "delivered"; `failed`; `not-configured`) is written to a `recovery.notify` audit entry. Best effort: a failed channel never undoes the recovery. The install also records `installState.recoveryNotice = { at, lid, channels }`.
- **Banner.** `GET /api/license` returns `recoveryNotice: { at, lid }`. The web shows the owner a banner that can be dismissed for the current browser session (it uses `sessionStorage`, so it comes back in a new tab or after the browser is closed) (DECISIONS 2026-12-11). As built `recoveryNotice` is never cleared on the server, so the banner keeps coming back each new session until a later recovery replaces it.
- The token cannot read data, cannot create a second owner (it targets the one `owner` account) and works only once. It does give whoever holds it control of the owner account, and the owner password is also the install's master password (P2.9.3). The owner is told after the fact but cannot block it.

### P2.10.8 Optional revocation check (Q6)

The check runs only when `license.revocationCheck` is true. **It is on by default for new licenses** (DECISIONS 2026-12-12; `issueInputSchema` in `lib/license/issuer.ts`), because without it a cancellation never reaches the copy. The Founder can switch it off per license, for example for a copy that is always offline. Licenses issued earlier and re-issues keep their stored value: a re-issue that leaves the field out changes nothing, and one that switches the check on counts as a reduction and needs `reduce: true`. Every 30 days (checked on the 6-hourly timer), the install calls `GET <REVOCATION_URL>?lid=…&seq=…&v=<appVersion>` (default `https://smarttcare.com/api/licenses/status`) with a 10 s timeout. The response is a JWS (`typ: smartcare-revocation+jws`) `{ lid, seq, status: 'active'|'revoked'|'superseded'|'unknown', checkedAt }`. It is accepted only if the signature is valid, the `lid` matches, **the `seq` equals the installed `seq`** (review M1) and `checkedAt` is within 24 h of local time. The accepted answer is stored in `installState.revocation`.
- The SaaS endpoint answers `revoked` for a revoked license, **`superseded` for any `seq` below `currentSeq`** (review M1), `active` for the current one and `unknown` for anything it does not know. It is SaaS-only, validates `lid` and `seq`, and allows 60 calls per IP per hour.
- On the install, `revoked` starts the REVOKED warning-then-lockout flow. It also limits upgrades to fixes for the installed version (P2.13.4). **`superseded` becomes `problem = SUPERSEDED`, a notice that never locks** (DECISIONS 2026-12-11; working tree, not yet committed): a firm that has simply not pasted its renewal yet must not be locked out. So a firm that went back to an older key is shown a warning, but only if that older key has `revocationCheck: true` and the install can reach the Founder's server, and it is never stopped. The status endpoint keeps no record of who asked, so the Founder does not learn about it either.
- Network errors, timeouts, a blocked URL or a bad answer change nothing (Q6: the check never locks on its own failure). No business data is sent.

## P2.11 Making a second install possible

### P2.11.1 Configurable hosts and storage (fixes MODULES.md C1, TASKS T-104)

| Problem | Fix |
|---|---|
| `upload.service.ts:23` hard-codes `https://storage.smarttcare.com/smart-care` | `lib/storage/config.ts` builds the public base from `STORAGE_PUBLIC_URL` (fallback `MINIO_PUBLIC_URL`; fallback to the legacy constant only in the SaaS build) and `STORAGE_BUCKET` (default `smart-care`). One MinIO client is shared by `upload.service.ts` and `pdf-utils.ts` (today they are duplicated at `upload.service.ts:14-20`, `pdf-utils.ts:24-30`). |
| On-site photo/payment-proof URL checks compare against that constant (`onSiteRequest.service.ts:494,729,1278,1455`, `onSiteDoa.service.ts:65`, `onSiteParts.service.ts:82`) | `isOwnStorageUrl(url)` accepts the configured base, plus `STORAGE_LEGACY_PUBLIC_URLS` (comma list) so old SaaS records still validate |
| `MINIO_USE_SSL === 'false'` turns SSL **on** (`upload.service.ts:17`, `pdf-utils.ts:27`) | New `STORAGE_USE_SSL` with normal semantics (`true` = SSL). If unset, the legacy `MINIO_USE_SSL` is read with the **old inverted meaning** and a deprecation warning is logged, so production keeps working with no env change on deploy day. `.env.example` documents `STORAGE_USE_SSL`. |
| Bucket missing on a fresh install | `ensureBucket()` at boot (single-firm) or on first upload. Public-read policy for the object prefixes, as today. |
| Public app URL hard-coded in text and links | `APP_PUBLIC_URL` (required in single-firm) is used for tracking links, webhook help text (`whatsappInbox.service.ts:631`), QR codes and emails |
| `MONGODB_TALLY_URI` / MinIO keys throw at import, so unrelated routes fail | Tally connection made lazy: only tally routes need it, and they return "Setup needed" when it is unset. MinIO keys are still required. |
| No way to create the first master admin (SaaS staging/dev) | `scripts/create-master-admin.ts` (SaaS build only; prompts for name/email/password). Single-firm uses the wizard instead. |

### P2.11.2 First-run setup wizard (single-firm, US-013)

- **APIs (the gate that matters).** While `installState.setupCompletedAt` is unset, every API except `/api/setup/*`, `/api/instance` and `/api/health` answers `503 SETUP_REQUIRED`: the `withAuth` routes and, through `guardPublic`, the public ones (sign-up, inquiries, tracking, sign-in). The check's default implementation is the real `isSetupComplete()` (imported lazily by the gate itself), so it **does not depend on `instrumentation.ts`** having run. "Complete" is cached for good once seen; "not complete" is re-read after a few seconds. Any error while checking counts as "not complete" (**fails closed**, DECISIONS 2026-12-11). Tests can replace the check through a `globalThis` hook; production code never does.
- **Pages.** `proxy.ts` (Next 16's renamed middleware, Node runtime) redirects every page except `/setup` to `/setup` while setup is incomplete. It reads the edition literal (inlined) and **fails open** on a DB error, so a finished install's sign-in pages are not hidden by a DB blip. Pages can do nothing without the API, which fails closed.
- **Setup code:** on first boot (`instrumentation.ts` → `ensureSetupCode`) the server generates a random 10-character code (about 50 bits, shown as `XXXXX-XXXXX`), stores a salted SHA-256 with a 24 h expiry, prints it to the container log and writes it to `SETUP_CODE_FILE` (default `/data/setup-code.txt`, mode 600). `scripts/lic/print-setup-code.ts [--new]` shows or replaces it. Every `/api/setup/*` call except `GET /api/setup/state` needs it (header `X-Setup-Code`, compared in constant time). Wrong codes: 10 per IP per 15 minutes and 50 per hour for the whole server; a correct code skips the counters, so flooding cannot lock the installer out. An expired code is replaced and the new one logged. This stops a stranger who finds the new server from claiming it before the owner does.
- Steps (each one has its own API, see API.md): (1) license paste and offline verify (also refuses a key whose domains do not include the `APP_PUBLIC_URL` host); (2) confirm domain (`APP_PUBLIC_URL` versus the license domains); (3) create the owner (name, email, phone, password of 12+ characters with letters and digits, optional `mustChangePassword`); (4) firm profile and logo, which creates the single `firms` document (`type: 'distributor'`) and records it as `installState.setup.firmId`; (5) integrations: WhatsApp, email (SMTP) and storage, each with "Test connection"; non-essential ones can be skipped, and the related module shows "Setup needed"; (6) health check (DB, replica set, storage, license, clock; WhatsApp and email never block); (7) complete. The owner and firm slots are claimed atomically on `installState`, so two concurrent wizards cannot create two owners. Completion is a conditional update in a transaction: it deletes the setup code and sets `setupCompletedAt`; afterwards every `/api/setup/*` answers 404. The wizard **cannot run again** through the app (US-013). Owner recovery uses the recovery token. Every wizard change is audited as `system:setup`.
- **Founder-hosted:** the Founder runs the wizard with `mustChangePassword: true` in step 3, then hands over the owner login. The flag is enforced at login and in `withAuth` (`403 PASSWORD_CHANGE_REQUIRED` for everything except changing the password, signing out, instance and health).

### P2.11.3 Per-install WhatsApp (DECISIONS: the firm's own number; the Founder's number is a paid option)

- Credentials are resolved in this order: `installSettings.whatsapp` (single-firm; entered in the wizard or settings, secrets encrypted) → env (`WHATSAPP_*`, SaaS today). `lib/whatsapp-utils.ts` and `whatsappInbox.service.ts` read through `getWhatsAppConfig()`.
- **Templates are configurable.** `installSettings.templateMap` maps each logical template (`rma_generation`, `service_request_item_update`, `delivery`, `service_request_info_update_rma`, `service_closure_otp`, `onsite_request_created`, `onsite_engineer_assigned`, `onsite_request_closed`, `onsite_engineer_assignment_internal`, `direct_stock_bill`, auth OTP templates, and `recovery_notice` (being added, P2.10.7)) to `{ name, language }`. The defaults are today's names. The install guide lists each template's body and variables so the firm can get identical templates approved on its own WABA. (`uniq_replacement_stock_cycle` is **not** a template. It is the name of a MongoDB index, `lib/services/repairCycle.service.ts:59`, and is never sent. The default map in `lib/integrations/whatsapp-config.ts` still lists it by mistake; T-238 removes it. Firms must not create it in Meta.) "Test connection" sends a test template to the owner's phone.
- **Founder's number as a paid option:** MVP offers it **only for Founder-hosted** copies (the Founder's credentials stay on the Founder's infrastructure). Self-hosted copies using the Founder's number would need a relay on smarttcare.com (`POST /api/relay/whatsapp`, per-license key, template allowlist, quota), so the token is never handed out. That is listed as Later (P2.20, D6).
- **Integration safety (as built, R2 review fixes):**
  - **Secrets** (`installSettings`) are AES-256-GCM encrypted under `SETTINGS_ENCRYPTION_KEY` with a fresh IV per value. A missing or wrong key reads as "not configured", never a 500; saving without the key is `409 SETTINGS_KEY_MISSING`. APIs and audit entries show only "set / not set" and the access token's last 4 characters.
  - **SMTP "Test connection"** returns one generic failure text, "Could not connect to the mail server", for every failure, so it cannot be used to tell an open port from a closed one or a bad login from a bad host (review L8). Logs carry only the error code. Tests are limited to 20 per hour per owner. On a Founder-hosted copy a mail server on a private, loopback or metadata address is refused (P2.13.6). Not done: refusing non-mail ports, and response timing can still differ.
  - **Logo upload** accepts PNG, JPG and WebP only, checked from the file's first bytes, 2 MB max. **SVG is refused** (it can carry script; review L4).
  - **WhatsApp media** (`lib/whatsapp-media.ts`, used by the SaaS master-admin route and the single-firm firm inbox): the sender's content type is never trusted. Only `image/jpeg|png|webp|gif`, `video/mp4|3gpp`, `audio/*` and `application/pdf` are served inline; everything else is `application/octet-stream` with `Content-Disposition: attachment`. Every response has `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox; default-src 'none'`. The web inbox's "Open" link downloads document kinds (review H2; the SaaS part also shipped as a separate hotfix, DECISIONS 2026-12-11).

### P2.11.4 Storage options for a lifetime install

The bundled MinIO container is the default ("local storage" in the PRD: same code path, data on the firm's disk). Any S3-compatible service can be configured through `STORAGE_*` env instead. The wizard's storage step only tests the connection, because storage settings must exist before the app boots.

### P2.11.5 Email / OTP channels

Today OTP login, forgot-password and customer sign-up depend on WhatsApp only (`auth/send-otp:43`, `loginOtp.service.ts:42`, `passwordReset.service.ts:166`, `phoneChange.service.ts:43`). The target is `lib/auth-channels.ts` `sendAuthCode(user, purpose)`: WhatsApp if configured → **email (SMTP via `nodemailer`)** if configured and the user has an email → otherwise unavailable. When no channel is available, the UI shows "Ask your administrator to reset your password", and admins/owner reset passwords as today. SaaS behaviour is unchanged (WhatsApp). SMTP settings live in `installSettings.email`; the firm uses its own provider at no cost to the Founder.

### P2.11.6 Full data export (Q11, both editions)

`POST /api/firm-admin/exports` (owner / firm admin, allowed in read-only) starts a background job. It writes a zip with `firm.json`, one JSON-lines file per firm-scoped collection (22 collections, every query filtered by the `firmId` that `withAuth` re-read from the DB), a CSV for each main list, a `files.csv` of every stored file the data links to (and the files themselves while their total stays under 2 GB), and a `manifest.json` with counts. The same code powers the Founder's SaaS→lifetime export (P2.14). As built:

- **Private bucket (review M5).** The zip is stored as `exports/<firmId>/<id>-<random>.zip` in a separate bucket, `STORAGE_PRIVATE_BUCKET` (default `<STORAGE_BUCKET>-private`), created with no policy, so no anonymous-read rule on the public bucket can expose it. It is never handed out as a storage URL: `GET /api/firm-admin/exports/[id]/download` streams it through the app after a firm check. Zips made before this change (no `bucket` recorded) are read from and deleted in the public bucket.
- **Expiry.** Links expire after 7 days. An hourly sweep deletes expired zips for every firm and marks them `expired`. In single-firm it is started at boot by `instrumentation.ts`; in SaaS it starts lazily the first time anything touches exports (instrumentation does nothing in SaaS). Expired zips are also removed whenever a firm's exports are viewed or a new one starts. A new zip replaces the firm's previous ready zip, so a firm holds at most one.
- **Limits (review M6).** One export runs per firm at a time (partial unique index; a job with no heartbeat for 30 minutes is marked failed; the heartbeat runs per collection and per file). At most **3 exports per firm per 24 hours** (`EXPORT_MAX_PER_DAY`), else `429 EXPORT_LIMIT`. A finished zip over **3 GB** (`EXPORT_ZIP_MAX_BYTES`) fails the export. Not done: a free-disk check before staging in `os.tmpdir()`.
- **No secrets (review L5).** In every collection and `firm.json`, at any depth, keys matching password, passwordHash, apiKey, anything starting with `otp`, containing `Otp`, `secret` or `token` (case-insensitive) are removed, so password hashes, live closure OTPs (`pendingOtp`) and stored tokens never reach the zip. A stray `%` in a stored string no longer breaks the export.
- **Whose files.** A file is included only when its object name is `<folder>/<firmId>/...` for the exporting firm (with `..` and empty segments refused). **Legacy attribution (SaaS only, review L10):** older SaaS objects without a firm id in the path (for example `slips/<rma>.pdf`) are included when one of the exporting firm's own records links to them, and are marked in `files.csv` as "older path, attributed by this firm's own record". Anything with another 24-hex id in its path, or under `exports/`, is refused. A firm admin who types another firm's legacy URL into one of their own records could pull that file into their export; those legacy PDFs are already publicly readable at guessable paths (REVIEW_BATCH1 B2, deferred), so this adds no new exposure.

## P2.12 Mobile: same store app, connect to your company (US-020)

- **Default:** nothing entered means the SaaS backend (`https://smarttcare.com`, `core/api_client.dart:166`). Old app versions keep working against SaaS unchanged.
- **Connect screen** (`auth/connect_screen.dart`, new) opens from the "Using a company server?" link on the login screen and has three routes:
  1. **QR** (main route): the owner/firm admin web page shows a QR for `https://<firm-domain>/connect?s=<server-origin>&c=<directoryCode>`. The in-app scanner (`mobile_scanner`, already used) reads `s`. A phone camera opens `/connect` on the firm's own server, which says "Open the SmartCare app and scan this code from the sign-in screen".
  2. **Company code**: `GET https://smarttcare.com/api/directory/<code>` returns `{ serverUrl, firmName }`. The directory is run by the Founder on the SaaS server and holds entries for Founder-hosted copies and for self-hosted firms that opt in (Q7).
  3. **Web address** typed by hand (self-hosted, Q7).
- **Verification before the login form:** the app calls `GET <server>/api/instance` and verifies the instance certificate. Checks: Ed25519 signature against the public keys embedded in the app; `typ`; `https` only (an invalid TLS certificate stops the connection with a clear message); the server host is in `domains`. It then shows the firm name and logo. A server without a valid certificate cannot be connected, which also means the store app cannot be pointed at a pirated copy on another domain. Package: `cryptography` (pure Dart Ed25519); the mobile engineer confirms the current version.
- **Persistence:** `{ serverUrl, lid, firmName, logoUrl, certJws, verifiedAt }` in prefs. The certificate is re-verified offline on each launch. This replaces the release-build lock (`core/session.dart:95`, `api_client.dart:35-38,71-77`): release builds accept only a verified connected server, while debug keeps the existing override. "Switch company" (login screen and profile) signs out, wipes the offline queue and cached files (`logout(wipeQueue: true)`) and clears the server.
- **Track link** (`core/whatsapp.dart:35`): built from the connected server's `publicUrl` returned by `/api/instance`, not hard-coded.
- **Entitlements:** P2.3.7. The cached list lets offline screens work.
- **No purchase, plan, price or expiry UI on either store** (App Store 3.1.1). The login sends `X-SC-Client: mobile/<version>` so the server can refuse early when M20 is off.
- **Roles:** `owner` uses the firm-admin shell on mobile. Owner-only administration (integrations, license) is web-only in MVP.

## P2.13 Packaging and updates

**As built for T-231, T-237, T-241, T-242 and T-245 (2026-12-12, after the third fix round; working tree, not yet committed).** P2.13.1 to P2.13.7 describe what `docker/smartcare`, `docker/docker-compose.yml`, `docker/Caddyfile`, `Dockerfile` and `.github/workflows/release.yml` do today. The upgrade logic has been tested against a fake Docker (`docker/tests/upgrade-stub.sh`) and has CI steps for real Docker that have not run yet. It has not run on a real server. What is still open is in P2.13.7.

### P2.13.1 Package

- **Docker image** `smartcare/app:<version>-single-firm`, built multi-stage from `next build` with `output: 'standalone'` and `SMARTCARE_EDITION=single-firm`. It contains only `.next/standalone`, `.next/static`, `public` and three compiled tools in `/app/bin` (`print-setup-code.mjs`, `import-firm.mjs`, `license-coverage.mjs`): no TypeScript sources, no `.git`, no tests, no source maps. The base is a Debian-slim Node 22 image pinned by digest (Next 16 needs Node ≥ 20.9) with the native libraries `canvas` needs (cairo, pango, jpeg, gif, rsvg). Alpine is avoided because of `canvas`.
- **Image labels.** The upgrade command reads these from the image; none of them is signed (P2.13.3 (j)).

  | Label | Example | Used for |
  |---|---|---|
  | `featureLine` | `2027.1` | **decides coverage** (P2.13.4) |
  | `featureLineDate` | `2027-01-15` | **decides coverage**; from `docker/feature-lines.txt`, never typed in |
  | `securityPatch` | `true` / `false` | **decides coverage**; means "a patch on an existing line": the release workflow sets it to `true` whenever the third part of the version is above 0 |
  | `edition` | `single-firm` | gate: any other value is refused, whatever the license says |
  | `version` | `2027.1.3` | shown to the user, and the fallback for working out the *installed* line when its `featureLine` label is missing |
  | `buildDate`, `gitSha`, `org.opencontainers.image.*` | | information only |

- **`docker-compose.yml`** (devops): `app`, `mongo` (single-node replica set `rs0`, needed by the transactions in serial anchors and transfers, with a keyfile and auth), `minio` (the service name; the software is Silo, P2.13.5), `minio-init` (one-shot: buckets, policies, the app's storage user), `caddy` (automatic HTTPS from Let's Encrypt for `SMARTCARE_DOMAIN`), `mc` (backup and restore tool, never started by `up`), and named volumes for the data. Only Caddy publishes ports. The app signs in to storage as a user limited to the two buckets, never as the storage root account. The minimum server is 2 vCPU, 4 GB RAM and 40 GB disk, x86-64 with AVX.
- **`smartcare` CLI** (shell script next to the compose file). `install` generates every secret (`JWT_SECRET_KEY`, `SETTINGS_ENCRYPTION_KEY`, `CRON_SECRET`, Mongo and storage credentials) into `.env` with mode 600, loads the bundled images, starts the stack and prints the URL plus setup code. The other commands are `status`, `logs`, `start`, `backup [--keep N]`, `restore <backup> [--with-support] [--project <name>] [--skip-safety-backup]`, `upgrade --package <folder> | --image <tarball|image> [--dry-run]`, `upgrade --recover [--yes]`, `import` and `setup-code [--new]`.
- **Release package** `smartcare-<version>.tar.gz` plus `.sha256`, built by `release.yml`:
  - the CLI and the release files (P2.13.2), `VERSION`, the five customer guides, and `licenses/` (AGPL-3.0, SSPL-1.0 and Apache-2.0 texts);
  - `images/`: `app.tar`, one tar per third-party image, `bundle.env` (P2.13.5);
  - `SHA256SUMS` for every file. It is inside the package, so it catches damage, not tampering. The firm should compare the package's own SHA-256 with one sent through a different channel.
- **Release workflow.** A tag `v<major>.<minor>.<patch>` is a strict release; a manual run is a trial in which the guards only warn. Guards: the line is listed once in `docker/feature-lines.txt`; `PRODUCTION_PUBLIC_KEYS` is not empty (T-186); the commit is on `master`, all its CI checks are finished and the four named jobs (web tests, both builds, Docker image) succeeded (CI now also runs on pushes to `master`); no test-key material anywhere in `/app` or `/data`; no `DRAFT` or `<FOUNDER` text and no dead links in the guides; every third-party image pinned by digest; the package needs no image that it does not contain, and `./smartcare install` works from the finished package with every other image removed. The result is a **workflow artifact kept for 14 days and nothing else**: no registry push, no GitHub Release. Handing a package to a firm is a separate, Founder-approved step.
- **Distribution:** a time-limited link to the package on the Founder's storage. That adds no new service. A private registry is optional later.
- **Founder-hosted copies:** P2.13.6.

### P2.13.2 Upgrades (US-017) and boot migrations

- `lib/migrations/` holds ordered, idempotent, **additive-only** migrations, recorded in `schemaMigrations`. They run at boot from `instrumentation.ts` under a Mongo lock, before the app serves traffic. A failed migration means the app does not start and the CLI rolls back.
  **As built (T-211):** `lib/migrations/{types,runner,index,0001-baseline}.ts`; single-firm only (SaaS never runs them at boot). Applied ids go to `schemaMigrations` `{ _id: id, description, appliedAt, appVersion, durationMs }` after `up` returns, so a crash re-runs the step (hence idempotent). The lock is one `migrationLock` document (`_id: "boot"`) with a **60 s lease renewed by a timer every 20 s while a step runs** (review M6). A step of any length keeps its lock, and a step that loses it is not recorded and stops the run. After a crash the heartbeat dies with the process, so the restarted app waits at most 60 s. A stable per-host owner id was rejected: two containers can share a host name, and trusting it could run a step twice. A second instance waits (up to 20 min) and then finds nothing pending. If MongoDB is not reachable yet at boot (the usual case after a host reboot) the runner retries with backoff for up to 2 minutes, then exits with "database not reachable" and no restore advice (review M1). The restore advice is printed only when a step actually started. With nothing pending boot takes no lock. A failure logs `[migrations] STARTUP STOPPED: ...` and exits with code 1 before the license monitor starts. Records written by a newer build are logged and ignored (additive migrations keep this build working). Version metadata is `lib/version.ts` (`SMARTCARE_APP_VERSION`, `SMARTCARE_FEATURE_LINE`, `SMARTCARE_FEATURE_LINE_DATE`), reported by `/api/health` and `/api/license`.

**Two kinds of files.** A new release is unpacked into **its own folder**, never over the install folder, and passed to `./smartcare upgrade --package <folder>`. The command refuses a package folder that is the install folder.

| In the install folder | Items | On upgrade |
|---|---|---|
| **Shared** (belongs to this server) | `.env`, `secrets/` (Mongo keyfile), `backups/`, `caddy-global.d/` (certificate email, trusted proxies), and the Docker volumes | never replaced. `.env` is only edited: image name and version, third-party image names, and the storage user when it is missing |
| **Release files** (belong to the version) | `docker-compose.yml`, `Caddyfile`, `minio-init.sh`, `mongo-entrypoint.sh`, `mongo-init-app-user.sh`, `mongo-health.js`, `THIRD_PARTY.md`, `VERSION`, and the `smartcare` CLI | replaced by the new release, each one atomically. Checksums taken at install (`.support.sha256`) let the next upgrade name any file the firm edited; the edited copies are in the backup |
| **Working files** | `.upgrade-state`, `.restore-unfinished`, `.smartcare.lock/` | exist only while a command runs, or after one failed or was cut off |
| **Logs** | `upgrade-<UTC time>.log` | one per upgrade, kept until someone deletes it |

A firm's own proxy settings therefore belong in `caddy-global.d/`, not in the `Caddyfile`. The guides and `licenses/` of the new release stay in the new release's folder.

**Order of `smartcare upgrade`, as built**
1. Take the lock. Refuse if an earlier upgrade (`.upgrade-state`) or restore (`.restore-unfinished`) did not finish.
2. Check the package folder, and check the new compose file against this server's `.env` (`docker compose config`). A missing setting stops here.
3. Start the database and storage if they are down. An app that is unhealthy or cannot start is only a warning: such an install can be upgraded.
4. Give the installed image a second name, `smartcare/app-rollback:<id>`.
5. Load the new images. Each `images/*.tar` must be listed in `SHA256SUMS` and match it (only a warning when the package has no `SHA256SUMS`, or when a tarball given with `--image` has no `.sha256` next to it). Check the edition and the CPU type.
6. **Refuse a lower version** (P2.13.4).
7. **License coverage** (P2.13.4). A refusal ends here.
8. Check the free disk space (twice the size of the last backup; only a warning when there is no earlier backup). `--dry-run` ends here. Otherwise ask for confirmation.
9. Open the log file. State `stopped`: **close the site** (stop Caddy and the app). Nothing can be saved while it is closed, so a rollback loses no work.
10. **Back up** as a separate process. State `backed-up`.
11. State `swapped`: install the release files, then update `.env`.
12. Start database and storage, wait for `minio-init`, start **the app alone** and wait for it to be healthy (`SMARTCARE_UPGRADE_WAIT`, default 600 s; the migrations run now).
13. **Commit point**, with the site still closed: check that the running container really uses the new image, record the release-file checksums, install the new CLI, remove the state file.
14. **Open the site** (start Caddy).

**One commit point.** A failure up to and including step 13 rolls back. After it, nothing ever restores old data: if Caddy cannot be opened, the CLI says that the new version is installed and healthy and to run `./smartcare start`. So a rollback can never overwrite work that was saved on the new version.

"Nothing was changed" after a refusal, a cancel or a dry run means the data, `.env`, release files, containers and the images they use. The new images stay loaded on the server but take no name the install uses: third-party names carry version and digest (P2.13.5), and if a rebuilt package took the installed app image's name, the CLI gives that name back.

**Log file.** From step 9 the CLI's own messages also go to `upgrade-<UTC time>.log` in the install folder (readable by the owner only; its path is printed). If the terminal is gone, all output of the rollback goes there, so a closed SSH session does not stop it. `--recover` writes `upgrade-recover-<UTC time>.log`. Old logs are not cleaned up.

**State file and recovery.** `.upgrade-state` records the step, the backup folder, and the old, rollback and new image names. Any error, Ctrl-C, SIGTERM or lost SSH session from step 9 to the commit point runs the recovery by itself. After a power cut or `kill -9` the file is still there: `status` warns, `start`, `backup`, `import` and `upgrade` refuse, and the operator runs **`./smartcare upgrade --recover`**.

| State | What recovery does | Extra rules of `--recover` |
|---|---|---|
| `stopped`, `backed-up` | nothing was replaced yet: start the old site again and remove the state file | none: no question and no check whether the site is open, because no data can be lost. Works without a finished backup |
| `swapped`, `rolling-back` | put back the `.env` and release files saved in the backup, select the old app image, run `smartcare restore <backup>` as its own process, which opens the site at the end | **refuses while Caddy is running** (people may have saved data since the backup); stops with instructions when the backup folder is missing; shows the backup's time and asks the operator to type `recover` (`--yes` skips the question) |
| unreadable | nothing | explains what to check, and keeps the file |

- The restore's exit code decides the message: 0 means rolled back. 2 means that data and version are back but Caddy could not be opened; the state file is removed and the CLI says to run `start`. Anything else means that the rollback **also** failed; the state file stays and the command to retry is printed.
- "Nothing was lost" is printed only when the site was closed at the moment recovery began.

**Restore order, as built**
1. Take the lock. Check that the backup is complete, its checksums, the free disk space (at least the backup's size, on the install folder's disk) and that the backup has this install's secrets. Then ask for confirmation. In a rollback, or with `--skip-safety-backup`, too little space is **only a warning**, so the check can never block a way back.
2. Start database and storage.
3. **Close the site** (stop Caddy and the app).
4. **Safety backup** of the current data, for a manual restore only. If it fails, the site is opened again on the untouched install. It is skipped in a rollback (the live data is the failed migration's), in a new folder (nothing to save), with `--skip-safety-backup` (for a database that cannot be read), and while an earlier restore is unfinished (the first safety backup holds the real data; another would copy half-restored data).
5. With `--with-support`: put back the backup's `.env`, release files and `caddy-global.d/`.
6. Write the marker **`.restore-unfinished`**.
7. For each of the two databases: `mongorestore --drop`. Only when that succeeded, remove the collections that are not in the backup's list (the ones a failed migration created).
8. Files (both buckets), then the app's `/data`.
9. Start the app alone and wait for it to be healthy. Commit point: with `--with-support` put the saved CLI back, then remove the marker and any `.upgrade-state`.
10. Open the site.

*Why the databases are not dropped first* (an earlier proposal in this document, replaced after code review): if the restore then failed, the firm could be left with no data at all on the server. `mongorestore --drop` replaces one collection at a time, and the leftovers go last, when the data is already back.

*The collection list* is `collections-<db>.json`, a JSON array written with the backup. Names are only ever compared as plain strings inside `mongosh`, so spaces, commas or other scripts in a name (Tally companies) are safe. The clean-up is **skipped, and never stops a restore,** when the list is missing, empty or unusable, or names a collection that the restore did not bring back.

While `.restore-unfinished` exists the data may be half restored: `start`, `backup`, `import` and `upgrade` refuse, `status` warns, and the way out is to run the restore again.

**Exit code 2** from `start` and `restore` means that everything is healthy except Caddy, so the site is not open. Fix the cause (often a port in use) and run `start`. `upgrade` gives the same advice after its commit point, but exits with 1.

**Lock.** `.smartcare.lock/` allows one `backup`, `restore`, `upgrade`, `start` or `import` at a time per folder. It holds the owner's process number and start time, so a lock left by a power cut, or a process number that was reused, blocks nothing. `install` does not take it.

**Backup content** (`backups/<UTC time>/`, mode 0700): one archive and one collection list per database, both storage buckets, the app's `/data`, `.env` (as `env`), the Mongo keyfile, `caddy-global.d/`, **`support/` (the release files and CLI of that moment)**, `manifest.txt` and `SHA256SUMS`. It holds every secret of the install, so it must be kept private. It is written to `<time>.partial` and renamed at the end. A plain `restore` brings back data only and warns when the backup was made with another app image. `--with-support` also brings back the old release: `.env`, release files and CLI.

**Backup kinds and `--keep`.** `manifest.txt` records `kind=normal`, `upgrade` (made by `upgrade`) or `safety` (made by a manual restore); no kind means normal. `backup --keep N` keeps the newest N **normal** backups, and always the newest `upgrade` and the newest `safety` backup. Older ones of those two kinds are removed as well. It prunes only after an ordinary backup, never during an upgrade or a restore or while one is unfinished.

**Project name.** `COMPOSE_PROJECT_NAME` is written to `.env` by `install` (`--project`, default `smartcare`) and passed to every Compose call with `-p`, so neither a new compose file nor a shell variable can detach an install from its volumes. `install`, and a `restore` into a new folder, refuse a name that another folder on the server uses or whose volumes already exist. A practice restore beside the live copy therefore needs `restore --project <name>` and its own `HTTP_PORT`/`HTTPS_PORT`. Never copy an install folder to make a second copy: it would carry the name and all secrets with it.

**Limits to know**
- The wait ends early when the app container has restarted 3 times or logs `[migrations] STARTUP STOPPED`. Only log lines written since this start count, because a container keeps its old log across a stop and start. Otherwise it runs to the limit, and a migration that needs longer is cut off and rolled back. For a large database set `SMARTCARE_UPGRADE_WAIT` higher.
- Plan downtime for the whole run: the site is closed during the backup as well. The disk checks look at the install folder's disk only, not at a separate disk for the Docker volumes.
- The wait reads `GET /api/health` (`{ ok, version, edition, db, storage, license }`, where `db` and `storage` must be `ok`). It does not try a sign-in or a business action. The license page shows the running version.

### P2.13.3 What the package does and does not protect (honest)

**In one line:** the license is a contractual and deterrence control, not DRM. It stops a firm from getting more than it paid for by changing settings, its `.env` or its business data, and it makes misuse visible. It does not stop a firm that is willing to edit internal license records in its own database, or to change the program itself. The sale contract (license terms) is the final protection, as the PRD's NFR says.

The threat model is a firm that owns its server, database, `.env`, proxy and clock (self-hosted). On a Founder-hosted copy the firm has none of these, and almost everything below falls away.

**What it does protect** (checked in code and tests, R2 as built)
- No source code, comments or tests are delivered; the server code is minified.
- Modules and limits come only from a license signed with the Founder's Ed25519 private key. A key cannot be forged or altered without that key: changing any character breaks the signature.
- The edition and the enforcement switches are fixed when the package is built. Editing `.env` (`SMARTCARE_EDITION`, `ENTITLEMENTS_ENFORCEMENT`, `LIMITS_ENFORCEMENT`, `NODE_ENV`, the old `SMARTCARE_TRUST_TEST_KEY`) changes nothing.
- Editing business data in the database does not unlock anything: firm entitlement flags, limits, expiry dates, malformed values, a second firm document, a `masterAdmin` user. Each is ignored and logged as `tamper.detected`.
- If anything in the license path breaks (bad data, DB error), the install locks rather than opens (fails closed).
- The store mobile app connects only to a server whose signed instance certificate names the host the app is talking to, so the app does not work with a copy on another domain.
- Every license action on the Founder's side (issue, re-issue, reduction, revoke, recovery token) is audited.

**What it does NOT protect**

(a) **Going back to an older key.** A firm that edits two things in its own database (it lowers `installState.highestSeq` and puts an older key's text back, or lowers `highestSeq` and points `SMARTCARE_LICENSE_FILE` at the older file) gets the older key's modules and limits back. This matters when the Founder has re-issued with a reduction (for example after a partial refund). The only signal is the optional revocation check: if that older key has `revocationCheck: true` and the server can reach smarttcare.com, the Founder's server answers "superseded". By design (DECISIONS 2026-12-11) that shows a warning on the install and **never locks it**, and the Founder's server does not record the call. Reductions are therefore protected by the contract, not by the software.

(b) **Remote recovery is a takeover path (Founder-accepted risk, DECISIONS 2026-12-11).** Anyone who can act as a SaaS master admin on smarttcare.com can issue a recovery token for any lifetime install and use it to set a new owner password, email and phone. That includes someone who has broken into the master-admin account or the SaaS database, which is reachable from the internet today (DECISIONS 2026-10-09, 2026-12-11). The owner password is also the install's master password, so this gives access to every account and all data on that install. Password re-entry, rate limits (3 per license and 10 per admin per day) and the audit log slow it down and record it. The old owner is told afterwards (WhatsApp template and/or email, plus a banner), but cannot prevent it or undo it. This is the one exception to "the Founder has no access to a lifetime install" (PRD Q10, Q13, Q16).

(c) **Some guarantees are proven only by CI.** That the edition is truly fixed at build time (no runtime read left in any compiled file, including the boot hook and the page redirect) and that no test key is in the build can only be proven on a real build. `scripts/check-edition-build.mjs` proves it on the builds CI makes. The Dockerfile runs it inside every image build, and the release workflow also scans all of `/app` and `/data` in the image that ships for any committed test key. Neither says anything about an image built some other way.

(d) **The clock is the firm's.** Lifetime licenses do not expire, so the clock matters only for warning windows (wrong domain, revoked), recovery-token expiry and the revocation answer. The install notices when the clock goes more than 24 hours behind the last time it saw, or before the key's issue date. It then writes an audit entry and shows the owner a warning, and never locks. A firm that sets its clock back by less than 24 hours at a time is not noticed and can keep a warning window from ever ending. A clock more than 24 hours off makes the revocation answer unusable, which is the same as having no revocation check.

(e) **A firm with full server access can change the program.** The compiled JavaScript can be read and patched: remove the checks, or swap the embedded public key for its own and sign its own licenses. Obfuscation would only raise the effort a little and is not planned for MVP.

Also not protected (smaller, listed for completeness):
- (f) **Limits are checked when records are created through the app.** Records inserted directly into the database (extra employees, engineers, products) or a lowered monthly counter are not refused afterwards; the license page then shows usage above the limit.
- (g) **The domain binding can be bypassed for the web app** by a proxy that presents every request as coming to the licensed host (P2.10.4). The mobile app still refuses such a copy.
- (h) **Warning windows live in the firm's database.** Deleting or editing `installState.problem` and restarting restarts the wrong-domain or revoked countdown.
- (i) **The revocation check is optional and can be blocked.** It runs only for keys with `revocationCheck: true`, which is the default for new licenses since 2026-12-12; earlier licenses and re-issues keep their stored value (P2.10.8). A revocation reaches a connected copy within about 30 days. Blocking smarttcare.com, or any failed or unreadable answer, means nothing happens (PRD Q6: it never locks on its own failure).

(j) **The updates period is an agreement, not a lock.** `smartcare upgrade` takes `updatesUntil` and the license problem code (for example `REVOKED`) from the verified license and compares them with labels on the new image. A lower version is refused by a separate check. The license cannot be forged, but **the labels are not signed**, the check is a shell script on the firm's server, and the app never refuses to run because of its version. The owner of the server can therefore install a release that the license does not cover: set `SMARTCARE_IMAGE` in `.env`, edit the script, or rebuild the image with another label. This is accepted, for these reasons:
- The real control is who the Founder gives a package to. A firm without AMC, or with a revoked license, does not receive the newer package.
- The check is there so that an honest firm does not install something it has not paid for by accident, and gets a clear message about renewing.
- A harder lock would not hold against someone who controls the server (see (e)), and it would add a new way to refuse firms that are entitled to a fix. Wrongly refusing a security fix is worse than a firm skipping the check.
- A bypass unlocks no modules or limits. Those still come only from the signed license.

### P2.13.4 Updates-until and AMC (DECISIONS: 12 months included, then AMC; security fixes always; software keeps running)

- Each release belongs to a **feature line** (the first two parts of its version) with one date, listed in `docker/feature-lines.txt`. Version `2027.1.3` is the third patch of line `2027.1`. A patch keeps its line's date. The Founder adds a line and its date before its first release; the release workflow refuses a line that is missing or listed twice.
- **The coverage rule** is one function, `coverage_decision` in `docker/smartcare`. The first match wins:

  | # | New image | License | Result |
  |---|---|---|---|
  | 1 | same `featureLine` **and** same `featureLineDate` as the installed build | any state, also missing or damaged | **covered**. The firm already has this line, and a fix for a broken license or setup step must always be installable |
  | 2a | `securityPatch=true` on the installed line (the date may differ) | any state | **covered** |
  | 2b | `securityPatch=true`, and the installed line cannot be worked out | any state | **covered, with a warning**. A security fix is never refused for lack of information |
  | 3 | any other | `active` with problem **`REVOKED`** | **refused**, also when dated within `updatesUntil` (D9) |
  | 4 | any other, with `featureLineDate` on or before `updatesUntil` | `active` | **covered** |
  | 5 | anything else | | **refused**, with the reason. Nothing is installed |

  A `securityPatch` label on a **different** line gives no right by itself: it must pass rows 3 and 4. A missing date cannot pass row 4. The dates are compared with each other, so the server's clock plays no part in the decision (it only chooses the wording of a refusal).
- **How the installed line is worked out:** the `featureLine` label of the installed image; else the first two parts of its `version` label; else the first two parts of `SMARTCARE_VERSION` in `.env`. The word `unknown` counts as "not known" and never matches. The installed date comes only from the `featureLineDate` label, so without that label row 1 cannot match and only a patch on the installed line or row 4 can pass.
- **How the license is read:** the new image runs `/app/bin/license-coverage.mjs` against the install's database. It verifies the key with the same code as the app (`computeLicenseState`) and prints the state kind, `updatesUntil` and the problem code (`REVOKED`, `WRONG_DOMAIN`, `SUPERSEDED` or none). **`REVOKED` comes before `WRONG_DOMAIN`:** the app reports the wrong domain first, so the tool looks at the stored revocation answer itself, for the same `lid` and `seq` and only when the key has `revocationCheck: true`. It makes no network call and writes nothing. If it cannot run, the upgrade stops.
- **Revoked licenses: fixes only (Founder decision D9, DECISIONS 2026-12-12).** A revoked license is state `active` with the problem `REVOKED`, so the problem code is passed to the rule. Rows 1 and 2 still apply: the firm gets fixes for its own version but no newer feature line. `WRONG_DOMAIN` and `SUPERSEDED` are not a reason to refuse; those licenses follow rows 4 and 5. An install knows about a revocation only if its key has `revocationCheck: true` and the answer has arrived, so a copy that is offline or not due for its monthly check is still treated as valid.
- **A lower version is refused** by a separate check (`version_lt`), because it is about safety and not licensing: an older app on newer data is not supported. The three numbers are compared as numbers. An equal version (a rebuild) is allowed. If a version cannot be read, the check is skipped with a warning, so that a fix is never refused by accident. There is no override; the way back is `restore <backup> --with-support`.
- **Security fixes** ship as patches on the lines still in use. The Founder backports to every such line (P2.19 risk 8). The workflow labels **every** patch number above 0 as a security patch, also one that fixes an ordinary bug. That changes nothing in practice because row 1 covers it anyway.
- Boot never refuses to run because of `updatesUntil`, so an expired AMC never stops the software (US-018). Renewing AMC means issuing a new license `seq` with a later `updatesUntil`.

### P2.13.5 Third-party images and object storage choice (research 2026-12-11; approved, DECISIONS 2026-12-11)

**Why it changed.** MinIO Inc. stopped publishing community images in October 2025, put `minio/minio` into maintenance mode in December 2025 and archived it on 2026-04-25 ("no longer maintained"). `minio/minio` and `minio/mc` return 404 on Docker Hub, and an anonymous pull token is refused for `quay.io/minio/minio` and `quay.io/minio/mc` (checked 2026-12-11). The draft pins cannot install, and any community MinIO build gets no security fixes. Its free successor, AIStor Free, prohibits redistribution, so we cannot use it.

**Choice: PGSTY Silo** (`docker.io/pgsty/silo`, AGPL-3.0-or-later). It is a maintained fork of community MinIO and a drop-in replacement: same S3 API, same `.minio.sys` data format, the same `MINIO_ROOT_*` variables and `server /data` command, and bucket policies that work as before. The companion client is `docker.io/pgsty/mc`. It needs no app code change. Its anonymous `s3:GetObject`-only policy (no `ListBucket`) and the private bucket work exactly as `docker/minio-init.sh` expects.

| Service | Pin (tag@index digest, multi-arch amd64/arm64, checked 2026-12-11) |
|---|---|
| object storage | `pgsty/silo:RELEASE.2026-12-07T07-00-00Z@sha256:03a0c8c46c8d171499b7a7765aaea4e868b1efa6c2706b792f863ceffcf3a293` |
| bucket init, backup tools | `pgsty/mc:RELEASE.2026-12-07T07-00-00Z@sha256:a06865b0188e26e91e710f38ade6025c71de209a90035607822f1518f949e6b9` |
| database | `mongo:8.0.40@sha256:a41c17abd625b1417858c7c316906cf295f219a8d2fa19340b96be04b3233908` (8.0 is supported to 2029-10-31; 7.0 ends 2027-08-31) |
| proxy | `caddy:2.11.9@sha256:ba5419d52b77fc3e52d78418342ed27f009d9d36dbae790d12a5dfbbde1b4ab7` |

**Package rules that follow.**
- **Pin by digest** in `docker-compose.yml`. Devops checks Silo, Mongo and Caddy releases monthly.
- **Ship the third-party images in the release, under local names.** The workflow pulls each pinned image, tags it `smartcare/bundle-<service>:<tag>-<first 12 characters of the digest>` (services `mongo`, `minio`, `mc`, `caddy`), saves it as `images/third-party-<service>.tar`, and writes `images/bundle.env` with lines such as `MONGO_IMAGE=smartcare/bundle-mongo:8.0.40-a41c17abd625`. `install` and `upgrade` load the tars, check that every name in `bundle.env` resolves, and copy those lines into `.env`, where they override the pins in the compose file. The reason: some Docker versions lose a digest-pinned name on `docker save` and `docker load`, and Compose would then download the image. An install or restore therefore never depends on a registry that can disappear, as MinIO's did. `images/third-party.txt` lists the original pins for reference.
- **The name carries version and digest on purpose.** Two releases with the same pin share a name, and different pins never collide. Loading a package therefore cannot change which images the installed release uses, and the `.env` in a backup still names the old images after a failed upgrade. The workflow fails if a name in `bundle.env` does not have this form.
- **x86-64 only.** The images above are multi-arch, but the workflow builds and saves them for `linux/amd64`. `install` and `upgrade` compare the app image's CPU type with the server's and stop with a plain message on ARM.
- **A security patch must not bump Mongo or Silo.** Caddy, the Node base image and app dependencies may move in a patch. This replaces "bump the pins in every security patch build" (DECISIONS 2026-12-11). A fix that is needed in Mongo or Silo itself ships as its own planned release, with a rollback rehearsal and a word to the firms. Nothing in the workflow enforces this: it is a check for whoever reviews the release.
- **Rollback across a Mongo or Silo feature version is not supported.** The automatic rollback restores into the same data volumes. Data files written or upgraded by a newer version may not open in the older one, so the old database might not start. Such a change needs a feature release, a tested path of its own and a copy of the backup off the server. The way back is a restore onto empty volumes, not the automatic rollback.
- **Mirror the exact Silo and mc source tags** on the Founder's storage (still to do: `THIRD_PARTY.md` has a placeholder, and a strict release fails until it is filled in).
- **Never modify Silo or mc.** Use the upstream images only. Keep `/licenses` in the images and add a `THIRD_PARTY.md` to the package that names each component, its licence and where its exact source is. This meets AGPL section 6 for unmodified copies. Section 13 (offering source to network users) applies only to modified versions. SmartCare talks to Silo over the S3 network API as a separate program, so the AGPL does not extend to SmartCare's code.
- Use `["CMD", "silo", "healthcheck", "ready"]` as the healthcheck. `mc ready local` also works, because the image links `mc` to `mcli`.

**Exit plan (fallback: SeaweedFS, Apache-2.0, `chrislusf/seaweedfs:4.57@sha256:ac75168c58bd25cb9a01ae7e41647373c53a20894ed5696f3aa2d17f12a29e6f`).** Silo is maintained on a best-effort basis by essentially one person, with no SLA. Switch if Silo publishes no release for 6 months, leaves a Critical advisory unfixed for 30 days, or announces the end of maintenance. The switch needs no app code change: the app uses only `putObject`, `fPutObject`, `getObject`, `statObject`, `removeObject`, `bucketExists`, `makeBucket` and `getBucketPolicy`, with no presigned URLs, through `minio` (npm, Apache-2.0), which speaks to any S3 endpoint. These files change:
- `docker-compose.yml`: the service and its port (8333).
- `minio-init.sh`: rewritten with an Apache or MIT tool (aws-cli or rclone).
- `smartcare backup` and `restore`: `mc mirror` replaced by `rclone sync`.
- the Caddyfile upstream.
- the hint strings that name `mc` in `dataExport.service.ts`.

Stored public URLs (`https://<domain>/storage/<bucket>/<object>`) do not change. An existing install moves by `smartcare backup` followed by `restore` on the new backend, because backups are plain object mirrors. A devops spike should first prove SeaweedFS's anonymous GetObject-only policy and its memory use on 4 GB. Garage was rejected: it is AGPL as well, has no bucket policies (public read only through its host-routed website endpoint) and needs layout bootstrapping. RustFS was rejected for now: it reached 1.0 only in 2026-09 and had many authorization CVEs in 2026.

### P2.13.6 Hosting: front proxies, public address, Founder-hosted copies

**Client address.** The per-address limits (sign-in, setup code, recovery) need the visitor's real address.
- Caddy overwrites `X-Real-IP` with `{client_ip}` on every request to the app, and the app reads only that header (`CLIENT_IP_HEADER=x-real-ip`, set in the compose file). A value sent by a visitor is never used.
- **By default nothing is trusted:** `{client_ip}` is the address that connected to Caddy.
- Behind a front proxy that **handles the HTTPS itself** (a load balancer, Cloudflare), `install --trusted-proxies "<ip or cidr> ..."` writes `caddy-global.d/trusted-proxies.caddy`. For connections from those addresses only, Caddy then takes the client address from `X-Forwarded-For`, reading from the right (`trusted_proxies_strict`). The whole internet (`/0`) is refused. For Cloudflare, list its ranges and add `client_ip_headers CF-Connecting-IP` to that file by hand. On an existing install, create the file by hand and restart Caddy. Upgrades never replace it, and backups contain it.
- **Never list a proxy that passes the HTTPS through unopened** (routing by server name, such as nginx `stream`). It cannot add `X-Forwarded-For`, so Caddy would believe whatever the visitor wrote in it, and every limit could be dodged. Left unlisted it is safe but coarse: all visitors of that copy count as one address. Passing the real address through such a proxy needs the PROXY protocol, which the package does not set up.
- List exact addresses rather than `private_ranges`. Docker can make outside connections appear to come from its own private gateway address.

**Public address.** The app's address is always `https://<SMARTCARE_DOMAIN>`, without a port (`APP_PUBLIC_URL` and `STORAGE_PUBLIC_URL` in the compose file). Links, the mobile QR, file URLs and the license's domain check all use it. `--public-url` (`SMARTCARE_PUBLIC_URL`) and `HTTPS_PORT` change **only what the CLI prints**. So a copy on other ports needs a front proxy that serves its domain on port 443, and `--public-url` must name that same domain.

**`FOUNDER_HOSTED=true`** marks a copy that the Founder hosts. It is added to `.env` by hand (`install` has no option for it) and the compose file passes it to the app. Its one effect: email refuses a mail server on a private or local address, so a firm cannot point that setting at the Founder's own network. A license issued with `hosting: "founder"` has the same effect, so either one is enough.

**Several copies on one server.** One folder per firm, each with its own project name, its own `HTTP_PORT`/`HTTPS_PORT`, domain, license, secrets, database, storage and backups, and never the SaaS database (Q12). Each copy runs its **own** Mongo and Silo. Sharing one between firms, as an earlier version of this section allowed, is not supported by the package. A front proxy owns ports 80 and 443, and the copies' own ports must be closed to the outside. **For now, use one server per firm** (DECISIONS 2026-12-12, until T-231 is closed). The shared image names that caused this are fixed (P2.13.5); the visitor-address limit behind a shared front proxy is not (P2.13.7 item 3). The steps are in `docs/install/FOUNDER-HOSTED.md`.

### P2.13.7 Open items

**Closed in fix rounds 2 and 3 (2026-12-12):** versioned names for the third-party images; collections left behind by a failed migration, whatever their names; refusal of a lower version; a restore clears `.upgrade-state`; the site is closed before the safety backup, and release files change only after it; `start` and `import` take the lock; a crashing migration is noticed early, and old log lines no longer count; disk checks that cannot block a rollback; `--recover` works at every step; `--keep` protects the newest upgrade and safety backups; a Caddy-only failure is reported as such; **D9**, fixes only for a revoked license, also on a wrong domain (P2.13.4).

**Still open**

| # | What | What is needed | When |
|---|---|---|---|
| 1 | **Nothing has run on a real server.** The script's decisions are tested against a fake Docker only | The rehearsal T-235 on a real server | Before the first package goes to a firm |
| 2 | **The new CI steps have not run yet:** install, upgrade, rollback and the bucket check on real Docker, and the release workflow | A green CI run, and one trial run of the release workflow | Before the first package goes to a firm |
| 3 | **Visitor addresses behind a proxy that passes HTTPS through** all look alike (P2.13.6, T-240) | Set up the PROXY protocol, or keep one server per firm | Before several copies share a server |
| 4 | **Backlog from the final check (T-247).** A killed backup leaves its `.partial` folder, which uses disk space (U3-L3). One stub test cannot fail, because the fake Caddy adds its record again (rest of U3-L5) | Remove old `.partial` folders at the next backup, under the lock. Add the record only once | Before the second release |
| 5 | **Small gaps found while updating this document.** (a) An empty database has an empty list, which counts as unusable: while the Tally database is empty, every backup prints a warning, and collections added to it would not be removed. (b) `restore --with-support` replaces the release files just before it writes the marker. A power cut in that moment leaves the old release on the newer data without a marker, and `start` would run it | (a) Accept an empty list when the backup is made, and say nothing. (b) Write the marker first | Before the second release |

## P2.14 SaaS → lifetime data migration (Founder-run, US-019, outline only)

1. `scripts/lic/export-firm.ts --firm <id> --out <dir>` on the SaaS server (read-only) exports:
   - the firm document;
   - every firm-scoped collection filtered by `firmId` (the list in Part 1 section 6, plus `counters` keys `*:<firmId>:*` and `serialPurchaseAnchors`);
   - users of the firm with their password hashes;
   - only the customer accounts the firm has a real tie to (Founder decision, review H1 as refined in fix round 2; see item 5), without password hashes, so they must reset (they signed up with SmartCare, not with this firm);
   - storage objects referenced by the exported documents;
   - `manifest.json` with counts per collection.
   It skips: SC accounts (separate accounts per server; the firm re-invites them), notifications, audit, and other firms' data.
   **R2 note:** the in-app export (P2.11.6) strips every password field, so it cannot carry password hashes. If `export-firm.ts` reuses that code as P2.11.6 says, migrated users must all reset their passwords; keeping hashes needs a Founder-only option in the script (not built).
2. On the new install, after wizard steps 1-4, `smartcare import <dir>` runs `scripts/lic/import-firm.ts` inside the image. It keeps `_id`s (fresh DB, so there are no collisions), maps the exported firm onto the wizard-created firm id, rewrites storage URLs to the new `STORAGE_PUBLIC_URL`, uploads the objects and prints a count report. That report must equal the export manifest (acceptance).
3. The Founder sets the SaaS firm to read-only by setting its expiry so that it enters the `readOnly` state, or blocks it after the hand-over. This step is audited.
5. **As built (T-212, `lib/services/firmTransfer.service.ts`).** Both scripts default to a dry run and write only with `--execute`; `--db` is required.
   - **Export** (`export-firm.ts --firm <id> --db <name> --out <dir>`) is read-only by construction: the database is wrapped so only `find`, `findOne` and `countDocuments` exist, and storage is stat/read only. `--firm` must be 24 hex characters (any case, normalised to lower case). `--out` must be new or empty; the folder is created `0700` and every file `0600`, and the script ends by telling the operator to delete it after the import (it holds password hashes and personal data). It writes `manifest.json` (last), `firm.json`, `data/<collection>.jsonl` (canonical Extended JSON, so ids and dates keep their types), `files/<object name>` and `files.json`. The manifest holds a SHA-256 for every data file and for `firm.json` and `files.json`. Counts: `users` (staff), `customers`, `counters` and the 20 firm-scoped collections (the P2.11.6 list without `users` and `notifications`).
   - **Password hashes (decision).** Staff (`firmAdmin`, `employee`, `engineer`, `branchManager`) keep their `password` hash, as P2.14 and US-019 say, so they sign in with their old passwords. The script re-attaches only the `password` field of staff after the shared `withoutSecrets` (reused from `dataExport.service.ts`, which still strips it for the in-app export); OTPs, tokens, `fcmToken` and API secrets stay stripped. The R2 note above is therefore resolved in the script, not in the in-app export.
   - **Customers (Founder decision, review H1, refined).** Customers are SmartCare-wide accounts, so an account moves only when the firm has a real tie to it: (a) the firm's carried records reference it by id (any ObjectId under a key containing `user` or `customer`, for example `preServiceRequests.customerUserId`, `serviceRequests.createdByUserId`), or (b) the firm has a repair record for that phone: a `serviceRequests` document whose `contactId` is one of the firm's contacts with that phone, or an `onSiteRequests` ticket whose primary `customerDetails.phone` matches (last 10 digits; the alternate phone is deliberately not used). A phone that is only in the contacts list, with no repair, does not qualify; another firm's repair for the phone does not count for this firm. A moved account keeps only `_id, name, phone, email, role, status, createdAt` and `firmId: null`: no password (they use "Forgot password"), no address, area, pincode, device token or OTP. The export summary and `manifest.customers` say how many accounts move (by reference, by repair phone) and how many phones with a repair had no SmartCare account. **Qualifying list:** the export also writes `customers-qualified.json` (operator only, mode 0600, checksummed in the manifest, never imported): for each moved account the qualifying record (collection, `_id`) and the rule (`byReference` or `byRepairPhone`), so the Founder can check why an account moved. **Residual risk (accepted by the Founder 2026-12-11):** a firm that fabricates a repair record with someone's phone can move that person's name and email to its server. There is no account takeover, because a password reset is by OTP to the real phone. The mitigations are no alternate phone and the qualifying list. Customers without a moved account sign up again on the new server with the same phone, and their service history appears automatically (it is matched by phone through the firm's contacts).
   - **Import** (`import-firm.ts --from <dir> --db <name>`) refuses unless the install is single-firm (no override; `--force` lifts only the "install holds only the wizard's firm and owner" check, never "target storage equals the source's") and the setup wizard has recorded its firm in `installState.setup.firmId` (no fallback to another firm). It verifies the manifest checksums (data files, `firm.json`, `files.json`) and counts, checks that `firm.json` and every firm-scoped document carry `manifest.source.firmId`, re-validates every file key (the firm's own `<folder>/<firmId>/...`, or an older firm-less key flagged `legacy`; no `.`, `..` or empty segment), and refuses accounts that share an id, email or phone with the owner. It also refuses an import that would exceed the installed license's staff, engineer, product or branch limits (`--over-limits` skips this, and then the script does not read the license). It copies files to `<folder>/<wizard firm id>/...` (older firm-less objects gain that folder), rewrites storage links, fills only the firm fields the wizard left empty (no plan, subscription or entitlement fields) and compares counts with the manifest.
   - **Undo (M3).** Before the first write the import records `firmImports` `{ status: "running" }` and logs every batch (and every copied file key) in `firmImportLog` before writing it. On any failure it removes exactly what it logged. If the rollback also fails, the error shows both messages and says to run `import-firm.ts --undo <importId> --db <name> [--execute]`, which deletes the logged documents, copied files and filled firm fields (dry run by default). A new import is refused while a `running` record exists; a finished import (`status: "done"`) cannot be undone this way. A killed process leaves the `running` record, so `--undo` works there too. **Safety (fix round 2):** a running import stamps `heartbeatAt` every 10 s and `--undo` refuses a record stamped within 2 minutes (it may still be running) unless `--force-undo` is given; an import whose record vanished stops and does not roll back. A unique partial index on `firmImports {status: "running"}` is taken before any other write, so only one import can run and a loser is refused before it writes anything. Undo restores a firm field only while it still holds exactly what the import wrote (`firmImports.firmSet`), so a later edit by the owner is kept. The app should be stopped during an import or undo (devops).
   - **Exit codes of `import-firm.ts`** (`smartcare import` restarts the app only on 0 or 3): **0** success (a dry run too); **3** refused before any write, or failed and rolled back cleanly, so nothing is left behind (including bad arguments, a declined confirmation, no connection, no valid license for the limits check); **2** anything that may have left partial state: an interrupted run, a failed rollback (the message names `--undo <importId>`), a lost import record, or an unexpected error. An unreadable export file is reported as "Cannot read <file>: permission denied. The export files must be readable by the user running import" (exit 3).
   - **Not rewritten:** links to files that were not in storage or not attributable to the firm stay as they were (counted in the report), and any non-storage URL (such as a SaaS track link) is left alone.
4. Live-period gap: the export is a snapshot. Plan a cut-over day (firm stops using SaaS → export → import → switch DNS/app).

## P2.15 Security review notes

1. **Signing key compromise = unlimited licenses.** The SaaS server's posture is weak today: MongoDB port exposed, secret rotation deferred (DECISIONS 2026-10-09). **Fix both before the first license is issued** (P2.20, D4). The key is env/file only, never in the DB, and `kid` rotation is designed in.
2. **Type confusion between signed objects** is prevented by distinct `typ` values that are always checked. License JWS and the existing HS256 session JWT use different keys and algorithms, and license verification (Node `crypto`) pins `alg` to EdDSA and refuses any extra header field.
3. **Setup takeover** of a fresh server is prevented by the one-time setup code (P2.11.2). The wizard cannot be run again through the app. Before setup completes every API except setup, instance and health is refused, the public ones included, and that gate fails closed.
4. **Owner master password** is a high-value secret over every account on the install. It keeps the existing global fallback rate limit (30 per 15 minutes) and audit, needs 12+ characters with letters and digits on every path that sets it (P2.9.3), and cannot open the owner account itself.
5. **Founder access: none, except remote recovery (Founder decision 2026-12-11).** There is no Founder role, account or key on lifetime installs. The recovery token is issued remotely by a SaaS master admin (password re-entry, 3 per license and 10 per admin per day, audited), is single-use, valid 48 h, bound to the license and domain, ends the old owner's sessions and notifies the old owner contact. It is not owner-initiated in any enforced way, so a compromised SaaS master-admin account or SaaS DB can take over a lifetime install's owner account (P2.13.3 (b)).
6. **Entitlements in the DB are untrusted in single-firm.** They are ignored and mismatches are logged; malformed values and errors fail closed; the license applies only to the install's own firm; enforcement cannot be switched off by env (P2.3.1). In SaaS the DB *is* trusted (the Founder's own server) and errors fail open.
7. **Cross-firm leaks:** the guard uses the DB-re-read `firmId` and does not change the existing scoping. The customer, SC and public filters add firm-level checks but never widen access. The QA tenancy suite (`tests/ws/tenancy-concurrency.test.ts`, `tests/security/b_data.mjs`) is re-run.
8. **Secrets in `installSettings`** are encrypted with AES-256-GCM under `SETTINGS_ENCRYPTION_KEY` (env, generated by the installer). The API never returns them (only "set / not set" and the last 4 characters).
9. **Public endpoints** reveal no business data and are rate-limited with the existing `rateLimits` (as built, review L6): `/api/instance` and `/api/health` share one limit of **60 per minute per IP** (when the client address is unknown, because `CLIENT_IP_HEADER` is not set, all callers share a limit of 600 per minute and one warning is logged); a limiter that cannot run lets the request through, so health can still report "db down". Health's DB and storage pings are cached for 5 seconds. `/api/licenses/status` allows 60 per IP per hour; `/api/license/recover` 10 per IP per hour. `/api/directory/[code]` is R3. Directory codes are 6 characters from a 31-symbol alphabet with no look-alikes, and lookups will be rate-limited per IP.
9a. **WhatsApp media, SMTP test, logo upload** are hardened as described in P2.11.3 (review H2, L8, L4). **Data export** uses a private bucket, an hourly expiry sweep, 3 exports per day, a 3 GB cap and strips secrets and OTPs (P2.11.6, review M5, M6, L5).
10. **Read-only and blocked** are enforced server-side per request, so a 24 h token cannot outlive the state (fixes MODULES A inconsistency 10).
11. **Mobile connect** accepts only https and only servers with a valid instance certificate for their own host. Switching servers wipes local data. This blocks phishing servers.
12. **Revocation check** sends only `lid`, `seq` and the app version. A failure never locks the app. The answer must be about the installed `seq`.
13. **Test key** material is trusted only under `NODE_ENV=test` and never via a runtime switch; CI proves it is absent from builds (P2.9.1, P2.10.2).

## P2.16 Running costs (plain terms; prices approximate, check before quoting)

| Item | Who pays | Cost |
|---|---|---|
| SaaS server (existing VPS + Cloudflare) | Founder | unchanged. The license issuer, directory and revocation endpoint run on it (no new service) |
| Founder-hosted lifetime copy | Founder (charged into the hosting fee) | about 1-1.5 GB RAM and 10-50 GB disk per firm. In practice one more mid-size VPS (8 GB RAM, about ₹2,000-4,000/month) per 4-5 hosted firms, plus off-server backup storage (a few hundred ₹/month) |
| Self-hosted lifetime copy | Firm | its own server (2 vCPU, 4 GB, 40 GB; roughly ₹1,000-2,500/month on common clouds), domain, and its own backups |
| TLS certificates | nobody | free (Let's Encrypt via Caddy) |
| Apple Developer Program | Founder | US$99/year (existing account; no new app) |
| Google Play developer | Founder | US$25 one-time (already paid) |
| WhatsApp (Meta Cloud API) | the owner of the WhatsApp Business number: Founder for SaaS (as today), firm for lifetime (own number); Founder for the paid "Founder's number" option on Founder-hosted copies | Meta per-message/conversation charges; no change for SaaS |
| Email (SMTP) for lifetime OTP/password reset | Firm | its own mail provider; many have free tiers |
| Company-code directory | Founder | ₹0 extra (endpoint on the SaaS server) |
| Package distribution | Founder | ₹0 (tarball on the Founder's storage); optional private registry later (free tier to a few US$/month) |
| CI (GitHub Actions) | Founder | free tier is enough for this repo (private repos include monthly free minutes) |
| Engineering | Founder | the main cost: R1 ≈ 4-6 weeks, R2 ≈ 4-5 weeks, R3 ≈ 3-4 weeks of one full team running in parallel (PLAN.md sizes) |

No new paid service is required for any release.

## P2.17 Ownership additions (Part 1 section 11 still applies)

| Area | Owner |
|---|---|
| `lib/modules/**`, `lib/entitlements/**`, `lib/license/**`, `lib/storage/**`, `lib/migrations/**`, `lib/edition.ts`, `lib/branding.ts`, `lib/auth-channels.ts`, new `app/api/{me,meta,setup,license,instance,health,directory,licenses}/**`, new `app/api/master-admin/{plans,audit,licenses,limit-alerts}/**`, `app/api/master-admin/firms/[id]/{entitlements,access}/**`, `instrumentation.ts`, `proxy.ts` | backend-engineer |
| `tests/lic/unit/**` (unit tests written with each backend task) | backend-engineer |
| `tests/lic/parity/**`, `tests/lic/e2e/**`, `tests/lic/contract/**` | qa-engineer |
| `components/entitlements/**`, `components/master-admin/**` (new), `components/owner/**`, `app/setup/**`, `app/license-problem/**`, `app/recover/**`, `app/not-included/**`, `app/connect/**`, `app/license/**` | frontend-engineer |
| `smart_care_flutter/lib/core/{entitlements,modules,instance_cert,server_connect}.dart`, `auth/connect_screen.dart` | mobile-engineer |
| `Dockerfile`, `docker/**` (compose, Caddyfile, `smartcare` CLI), `.github/workflows/**`, `scripts/check-edition-build.mjs`, `scripts/lic/gen-keypair.ts`, `docs/runbooks/**`, `docs/install/**`, `next.config.mjs` edition inlining | devops-engineer |
| `scripts/lic/{usage-report,migrate-r1-legacy,export-firm,import-firm,sign-license}.ts`, `scripts/create-master-admin.ts` | backend-engineer writes content; devops-engineer runs them in production |

## P2.18 New and changed env vars

| Var | Edition | Purpose |
|---|---|---|
| `SMARTCARE_EDITION` | build time | `saas` (default) or `single-firm`; inlined |
| ~~`SMARTCARE_TRUST_TEST_KEY`~~ | removed | no longer read; test keys are trusted only under `NODE_ENV=test` (DECISIONS 2026-12-11) |
| `ENTITLEMENTS_ENFORCEMENT` | SaaS (ignored in single-firm, always `on`) | `off` / `shadow` / `on` (default `shadow`; unset or unknown = shadow). Modules and feature gating only |
| `LIMITS_ENFORCEMENT` | SaaS (ignored in single-firm, always `on`) | `off` / `shadow` / `on` (default `on`; unset or unknown = on). The six limits and the lifecycle |
| `CLIENT_IP_HEADER` | both (existing) | header carrying the client IP (production: `cf-connecting-ip`); the setup-code, recovery and public-endpoint limits depend on it |
| `SETUP_CODE_FILE` | single-firm | file the setup code is written to (default `/data/setup-code.txt`, mode 600) |
| `LICENSE_SIGNING_KID` | SaaS (Founder only) | `kid` of the signing key; optional when exactly one public key is trusted |
| `SMARTCARE_APP_VERSION` | both (package build) | version shown on the license page, health and sent with the revocation check |
| `STORAGE_PRIVATE_BUCKET` | both | bucket for export zips (default `<STORAGE_BUCKET>-private`); must not be publicly readable |
| `EXPORT_MAX_PER_DAY`, `EXPORT_ZIP_MAX_BYTES` | both | export limits (defaults 3 per firm per day, 3 GB) |
| `BUSINESS_TIMEZONE` | both | default `Asia/Kolkata` |
| `APP_PUBLIC_URL` | both (required single-firm) | public origin for links, QR, domain check |
| `TRUSTED_HOST_HEADER` | single-firm | e.g. `x-forwarded-host` behind a proxy |
| `STORAGE_PUBLIC_URL`, `STORAGE_BUCKET`, `STORAGE_USE_SSL`, `STORAGE_LEGACY_PUBLIC_URLS` | both | replace the hard-coded/inverted values; legacy `MINIO_*` still read |
| `SETTINGS_ENCRYPTION_KEY` | both (required single-firm) | AES key for `installSettings` secrets |
| `LICENSE_SIGNING_KEY` / `LICENSE_SIGNING_KEY_FILE` | SaaS (Founder only) | Ed25519 private key for the issuer |
| `SMARTCARE_INSTANCE_CERT` | SaaS | instance certificate of smarttcare.com |
| `SMARTCARE_LICENSE_FILE` | single-firm (optional) | load the license only from this file instead of the DB; paste is then refused (`409 LICENSE_FILE_MANAGED`) and `highestSeq` is still raised from the file |
| `REVOCATION_URL` | single-firm | default `https://smarttcare.com/api/licenses/status` |
| `COMPOSE_PROJECT_NAME` | single-firm package | Docker project name of this copy (default `smartcare`); one per folder, never changed after install (P2.13.2) |
| `SMARTCARE_IMAGE`, `SMARTCARE_VERSION`, `MONGO_IMAGE`, `MINIO_IMAGE`, `MC_IMAGE`, `CADDY_IMAGE` | single-firm package | installed app image and version, and the local names of the bundled images; written by `install` and `upgrade` |
| `MINIO_APP_USER`, `MINIO_APP_PASSWORD` | single-firm package | storage user limited to the two buckets; `upgrade` adds it to an older `.env` |
| `FOUNDER_HOSTED` | single-firm | `true` on a copy the Founder hosts: email refuses private mail-server addresses (P2.13.6) |
| `SMARTCARE_PUBLIC_URL`, `HTTP_PORT`, `HTTPS_PORT` | single-firm package | address the CLI prints, and Caddy's host ports. They do not change `APP_PUBLIC_URL` (P2.13.6) |
| `SMARTCARE_TRUSTED_PROXIES` | `install` only | same as `--trusted-proxies`; stored in `caddy-global.d/`, not in `.env` |
| `SMARTCARE_UPGRADE_WAIT`, `SMARTCARE_START_WAIT` | CLI only | seconds to wait for a healthy app. Upgrade: default 600. Start and restore: default 300; `install` uses the second one with default 600 |
| `SMTP_*` | optional | only if env-based email is preferred over wizard settings |

## P2.19 Risks

1. **Regression in a 161-route codebase without CI.** Mitigations: CI (T-160) before R1 merges, the route-coverage test, shadow mode, the parity suites, and small PRs.
2. **Missed side-effect paths in the big services** (`serviceRequest.service.ts` 2,561 lines, `onSiteRequest.service.ts` 1,767). They leak notifications for an off module but cannot leak data (the routes are gated). QA greps for every WhatsApp/notify call against P2.1.4.
3. **Founder's signing key on an exposed server** (P2.15-1).
4. **A determined lifetime buyer can patch the bundle, or roll back to an older key by editing two DB fields** (P2.13.3 (a), (e)). Commercial and contractual protection only.
4a. **Remote recovery can take over any lifetime install's owner** if the SaaS master-admin account or SaaS DB is compromised (P2.13.3 (b), Founder-accepted 2026-12-11). Closing the MongoDB port (D4) is the main mitigation and is still deferred.
4b. **`PRODUCTION_PUBLIC_KEYS` is empty** until the T-186 key ceremony: no real license can be issued or verified until then (release blocker for the first sale).
4c. **Upgrade, rollback and restore have not run on a real server yet** (P2.13.7 items 1 and 2). This must be settled before the first package goes to a firm.
5. **Production storage SSL quirk:** the compatibility fallback must keep the inverted meaning when only `MINIO_USE_SSL` is set. QA tests both variables.
6. **Stale `monthlyRequestCount`** in production (T-105). The migration seeds real counts; the Founder confirms the change (P2.8.4-2).
7. **Tally sync is outside this repo.** M15 on a lifetime install only works if the Founder can deliver or install the Tally sync for that firm. Do not sell M15 for lifetime until this is confirmed. *Update:* a single-firm install can now receive the Tally Connector (`docs/TALLY_CONNECTOR.md`); the firm still needs the connector program installed on its Tally PC. Whether that lifts D7 is the Founder's decision.
8. **Security backports to many feature lines** add work for the Founder over the years. Keep feature lines yearly and the number of lifetime customers manageable, or limit backports to lines released in the last N years (a contract term).
9. **The firm-admin status cascade** (`firm.service.ts:342-361`) still mass-changes users when the Founder toggles a firm admin. Recommended follow-up: a firm-level suspension flag.
10. **Old Android master-admin builds** still send `subscriptionTier`. The adapter keeps them working for Legacy firms and ignores the tier for others.
11. **The WhatsApp template approval effort** for each lifetime firm (its own WABA) can delay go-live. The install guide plus "Test connection" reduce this, and the Founder-hosted option avoids it.
12. **App Store review:** the "connect to company server" feature is standard for B2B apps. Keep the SaaS default path and a demo account for review. No purchase UI anywhere.

## P2.20 Assumptions (low-stakes defaults taken) and Founder decisions needed

Assumptions (can be changed later without rework):
- A1. Switchable modules are the 20 listed (PRD M13 is part of the SaaS plan view). Founder-facing names are unchanged.
- A2. Role name `owner`, displayed as "Master".
- A3. Limits count accounts of any status except rejected; deactivating does not free a seat (as today).
- A4. Storage counting starts at rollout (plus firm-prefixed PDFs). Deleting records does not free storage in MVP.
- A5. Cache TTL 30 s; the client refresh header gives faster propagation.
- A6. Template edits propagate per item (overridden items are never touched).
- A7. Feature lines are yearly; security patches keep the line date.
- A8. MVP distribution is an image tarball; a private registry comes later.
- A9. SMTP email is the second auth channel; SMS is not in scope.

Decisions only the Founder can make (recommendation in bold):
- **D1** Legacy-Basic employees: **keep 2 (what the API enforces today) for zero behaviour change**, or make it unlimited as the PRD's wording implies.
- **D2** Monthly RMA counter at rollout: **seed from the real count of RMAs this month** (unblocks firms held back only by a stale counter), or keep the stored counter. Needs the T-105 answer.
- **D3** Expired Legacy firms: **apply the approved 30-day read-only to Legacy too** (approved Q4), or keep the old immediate block until each firm is moved.
- **D4** **Close the MongoDB port and rotate the leaked secrets before the first license is issued**, because the signing key will live on that server.
- **D5** Users mass-deactivated by past expiries: **Founder chooses per renewal from a list (no automatic reactivation)**.
- **D6** Founder's WhatsApp number as a paid option for lifetime: **offer it only for Founder-hosted copies in MVP**; build the relay for self-hosted copies later.
- **D7** Tally (M15) for lifetime: **do not sell until the Tally sync can be supplied for a firm's own server.**
- **D8** Accounts: none new are required. Keep the Apple and Google accounts in good standing, and create the Ed25519 license key pair (one-time, with devops).
- **D9 (decided 2026-12-12)** A **revoked** license gets fixes for its own version only, no newer feature lines (P2.13.4). The revocation check is on by default for new licenses (P2.10.8).
