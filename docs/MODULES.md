# SmartCare feature module catalogue

Status: survey of `master` at `11ac843` (2026-12-10), read-only. Purpose: the foundation for (1) per-firm feature switches and limits set by the master admin (subscription edition) and (2) a single-firm lifetime edition with features locked by license. This document describes **what exists and where it would have to be gated**. It does not design the flag or license system (that comes after Founder approval of the PRD).

> **Update 2026-12-28:** module M22 `brand-warranty` was added after this inventory: see `docs/BRAND_WARRANTY.md`.
>
> **Update 2026-12-11 (T-106):** the design is now in `docs/ARCHITECTURE.md` Part 2. The 36 keys below are **technical areas**. They are grouped into **20 switchable modules** (PRD M1-M21; M13 "Billing and History" is part of the SaaS plan view and is not switchable), always-on core and SaaS-only platform areas. The reconciliation table and dependency rules are in ARCHITECTURE P2.1.2-P2.1.4. That table wins where it differs from the "Hard dependencies" column here. The single source of truth in code will be `lib/modules/registry.ts` (task T-110). The gate points listed below remain the checklist for implementation and QA.

Conventions:
- **Key** = proposed kebab-case module key. Where an employee permission key already exists in `lib/permissions.ts`, the proposal reuses it so stored `users.permissions` keep working.
- Paths are relative to the repo root; Flutter paths are relative to `smart_care_flutter/lib/`. `file:N` = line at `11ac843`.
- Roles: MA masterAdmin, FA firmAdmin, EMP employee, ENG engineer, BM branchManager, SC service-center, CU customer.
- "Gate points" lists every place a switch would have to be checked: web UI, API route folders (under `app/api/`), services, cron, notification triggers (in-app `lib/services/notification-events.ts`, WhatsApp), Flutter UI.
- Tier: **core** (always on, not sellable), **feature** (switchable per firm), **platform** (multi-firm/SaaS operator only; off or different in a single-firm install).

---

## 1. Module list

| # | Key | Name | Tier | Roles | Existing employee perm key | Hard dependencies |
|---|---|---|---|---|---|---|
| 1 | `core-auth` | Sign-in, OTP, password reset, profile, account deletion | core | all | none | WhatsApp sending (OTPs) |
| 2 | `core-notifications` | In-app alerts (bell / Alerts tab) | core | all | none | none |
| 3 | `core-uploads` | Photo/bill uploads and stored PDFs (MinIO) | core | all staff | none | MinIO |
| 4 | `service-requests` | RMA jobs: intake, item statuses, delivery OTP, payments, PDFs, lineage | feature | FA, EMP | `service-requests` | contacts, products, companies |
| 5 | `pre-service-requests` | Customer pre-RMA codes picked up at intake | feature | CU, FA, EMP | (uses `service-requests`) | service-requests, customer-portal |
| 6 | `contacts` | Customer / dealer address book | feature (de facto core) | FA, EMP | `contacts` | none |
| 7 | `products` | Product model catalogue | feature (de facto core) | FA, EMP | `products` | companies |
| 8 | `companies` | Brands + per-status common details | feature (de facto core) | FA, EMP | `companies` | none |
| 9 | `employees` | Office staff accounts + module permissions | feature (limits) | FA | none | none |
| 10 | `engineers` | Field engineer accounts, `on-site-create` flag | feature | FA, BM | (GET via `on-site`) | on-site or installation |
| 11 | `stock` | Stock overview: in stock / sent for service / replacement | feature | FA, EMP | `stock` | service-requests |
| 12 | `replacement-stock` | Replacement unit inventory | feature | FA, EMP | `stock` | products |
| 13 | `direct-stock-bills` | Sell replacement stock directly, invoice PDF | feature | FA, EMP | `stock` | replacement-stock, contacts |
| 14 | `transport-challans` | Ship items to external service centers, receive back, repair cycles, service-center address book | feature | FA, EMP | `transport-challans` | service-requests, replacement-stock |
| 15 | `service-center-portal` | Login for external repair partners (role SC) | feature + multi-firm | SC | none | transport-challans |
| 16 | `on-site` | On-site field tickets: create, assign, visit, OTP close, FSR, warranty carry-over | feature | FA, EMP, ENG, BM | `on-site` | engineers, contacts |
| 17 | `on-site-parts` | Warranty check + spare part requests/quotes/dispatch | feature | ENG, FA, EMP, BM | `on-site` | on-site |
| 18 | `on-site-doa` | Dead-on-arrival unit replacement from stock | feature | ENG, FA, EMP, BM | `on-site` | on-site, replacement-stock (or branch-stock) |
| 19 | `on-site-branches` | Firm's own service centers (branches) + branch manager role | feature | FA, EMP, BM | `on-site` | on-site, engineers |
| 20 | `branch-stock` | Parts and units on each branch's shelf | feature | FA, EMP, BM | `on-site` | on-site-branches |
| 21 | `branch-transfers` | Stock transfers firm <-> branch | feature | FA, EMP, BM | `on-site` | branch-stock, replacement-stock |
| 22 | `installation` | Installation jobs: assign, items, bill, payment, complete | feature | FA, EMP, ENG | `installation` | engineers, contacts |
| 23 | `tally-billing` | Search Tally invoices (separate Tally DB) | feature | FA, EMP | `tally-billing` | Tally DB + collection assignment |
| 24 | `collections-report` | Service-charge collections report | feature | FA | none (FA only) | service-requests (payments) |
| 25 | `daily-report` | Daily RMA activity report | feature | FA | none (FA only) | service-requests |
| 26 | `data-exports` | Excel/CSV exports (RMAs, stock, challans) | feature | FA, EMP | none | the exported module |
| 27 | `serial-anchors` | Serial purchase-date anchoring, corrections, placeholders | feature (has mode) | FA, EMP, ENG, BM, MA | (uses `service-requests`/`on-site`) | service-requests and/or on-site |
| 28 | `whatsapp-notifications` | Automatic WhatsApp messages to customers/engineers | feature (has switch) | system | none | WhatsApp credentials |
| 29 | `deleted-logs` | Audit of deleted RMAs | feature | FA | none | service-requests |
| 30 | `customer-portal` | Customer login: my repairs, pre-RMA, self sign-up | feature + multi-firm | CU | none | service-requests |
| 31 | `public-tracking` | Public RMA tracking by code (web /track, app Track) | feature | public | none | service-requests |
| 32 | `subscription-billing` | Plans, expiry/grace, firm transactions + receipts, reminders, monthly RMA counter cron | platform | MA, FA | none | none |
| 33 | `platform-firm-management` | Firms, firm admins, service-center orgs, customers, user search/password reset, master override login | platform | MA | none | none |
| 34 | `platform-signups` | Public firm/service-center sign-up, pending approval | platform | public, MA | none | platform-firm-management |
| 35 | `public-site` | Marketing homepage, contact/inquiry form, inquiries inbox, legal pages | platform | public, MA | none | none |
| 36 | `whatsapp-inbox` | Master-admin WhatsApp inbox, templates, webhook, provider setting | platform | MA | none | WhatsApp credentials |

Mobile-only infrastructure (not switchable): offline write queue (`core/offline_queue.dart`, `dashboard/shared/offline_queue_screen.dart`), polling (`widgets/polling_host.dart`), PDF viewer (`widgets/pdf_viewer_screen.dart`), scanner/OCR (`widgets/scan_screen.dart`, `widgets/gallery_scan.dart`, `core/serial_ocr.dart`, `core/text_reader.dart`, `core/barcode_pick.dart`). Treat as part of `core-*`.

### Dependency graph

```mermaid
flowchart TD
  contacts --> SR[service-requests]
  products --> SR
  companies --> products
  SR --> preSR[pre-service-requests]
  customer-portal --> preSR
  SR --> stock
  replacement-stock --> stock
  SR --> TC[transport-challans]
  replacement-stock --> TC
  TC --> SCP[service-center-portal]
  replacement-stock --> DSB[direct-stock-bills]
  contacts --> DSB
  engineers --> OS[on-site]
  contacts --> OS
  OS --> parts[on-site-parts]
  OS --> doa[on-site-doa]
  replacement-stock --> doa
  OS --> branches[on-site-branches]
  branches --> BS[branch-stock]
  BS --> BT[branch-transfers]
  replacement-stock --> BT
  BS -.optional.-> parts
  BS -.optional.-> doa
  engineers --> inst[installation]
  SR --> collections-report
  SR --> daily-report
  SR --> deleted-logs
  SR --> public-tracking
  SR --> customer-portal
  SR -.optional.-> serial-anchors
  OS -.optional.-> serial-anchors
  DSB -.optional.-> serial-anchors
  TC -.optional.-> serial-anchors
  inst -.lineage.-> SR
  SR -.optional.-> WA[whatsapp-notifications]
  OS -.optional.-> WA
  DSB -.optional.-> WA
```

Hidden couplings that a simple on/off would break (details in section D):
- `service-requests` same-day replacement consumes `replacement-stock` (`lib/services/serviceRequest.service.ts:9` imports `markReplacementStockAsUsed`).
- `transport-challans` writes RMA item statuses and triggers RMA WhatsApp (`lib/services/transportChallan.service.ts:13`).
- `on-site` closing restocks into `replacement-stock` and `branch-stock` (`lib/services/onSiteRequest.service.ts:38-40`).
- `on-site` uses `serialHistory` which reads RMA and anchor data (`lib/services/serialHistory.service.ts`).
- Contacts/products/companies/replacement-stock list endpoints accept `service-requests` as an alternative permission because the RMA form needs them.

---

## 2. Module entries

### 1. `core-auth`
Sign-in by password or WhatsApp OTP, forgot password, phone change, profile and firm-details edit, self account deletion, session handling.
- Roles: all.
- Gate points (always on; listed for completeness and for single-firm branding):
  - Web: `components/login-form.tsx`, `components/auth-provider.tsx`, `components/modals/profile-settings-modal.tsx` (tabs Personal / Firm Details / Serial Numbers, `:155-157`), `app/delete-account/page.tsx`, `app/data-deletion/page.tsx`.
  - API: `auth/login`, `auth/logout`, `auth/register` (customer part), `auth/send-otp`, `auth/login-otp/{send,verify}`, `auth/forgot-password/{lookup,send-otp,reset}`, `profile/update`, `profile/phone-otp`, `profile/delete-account`, `firms/[id]` (own firm details).
  - Services: `lib/services/login.service.ts`, `loginOtp.service.ts`, `passwordReset.service.ts`, `phoneChange.service.ts`, `accountDeletion.service.ts`, `auth.service.ts`, `lib/security/*`.
  - WhatsApp (platform-level, not gated by `enableWhatsApp`): `app/api/auth/send-otp/route.ts:43`, `lib/services/loginOtp.service.ts:42`, `passwordReset.service.ts:166`, `phoneChange.service.ts:43`.
  - In-app: `accountDeletion.service.ts:63` (firm roles' deletion request becomes an inquiry for MA).
  - Flutter: `auth/login_screen.dart`, `auth/otp_login_screen.dart`, `auth/forgot_password_screen.dart`, `dashboard/shared/profile_screen.dart`, `edit_profile_sheet.dart`, `delete_account_sheet.dart`, `sign_out.dart`, `core/session.dart`, `core/api_client.dart`, `core/secure_store.dart`.
- Data: `users`, `loginOtps`, `passwordResetOtps`, `phoneChangeOtps`, `registrationOtps`, `rateLimits`, `loginAuditLogs`.
- Notes: login also enforces subscription expiry (see `subscription-billing`). OTP login / forgot password do not work without WhatsApp credentials (no email channel exists).

### 2. `core-notifications`
Per-user in-app alerts; triggers live in each module.
- Web: bell in `firm-admin-dashboard.tsx` (feed `/api/notifications`), `branch-dashboard.tsx`; master admin has none in UI.
- API: `notifications`, `notifications/[id]/read`, `notifications/read-all`, `notifications/unread-count`, legacy `firm-admin/notifications`.
- Services: `lib/services/notification.service.ts`, `lib/services/notification-events.ts`.
- Flutter: `core/alerts.dart`, `dashboard/shared/alerts_screen.dart`, `dashboard/firm/firm_alerts.dart`, Alerts tabs in every shell.
- Gating rule for later: each `notify*` function in `notification-events.ts` belongs to a module (listed per module below); alerts of disabled modules should not be produced.

### 3. `core-uploads`
- API: `upload` (types `bills`, `onsite`, `app/api/upload/route.ts:10`). No per-module permission; roles MA, FA, EMP, CU, ENG, BM.
- Services: `lib/services/upload.service.ts`, `lib/pdf-utils.ts` (`uploadPdfToMinio :50`).
- Flutter: `dashboard/shared/photo_field.dart`, `widgets/photo_strip.dart`.
- Natural limit: storage per firm (not measured today; objects are prefixed by firm only for PDFs, not for uploads).

### 4. `service-requests` (RMA)
Intake of products for repair, per-item statuses (in for service, gone for service, in-house repair, back, same-day replacement, rejected, closed), RMA slip and delivery challan PDFs, delivery OTP, service-charge payments, bulk PDF refresh, edit status updates, replacement / installation lineage, delete.
- Roles: FA, EMP (`service-requests`).
- Depends on: contacts, products, companies; optional replacement-stock (same-day replacement), transport-challans, serial-anchors, whatsapp-notifications, pre-service-requests, installation (lineage).
- Existing limits: monthly RMA cap by tier (`lib/services/serviceRequest.service.ts:394-400`), counter `firms.monthlyRequestCount` incremented at `:515-518`.
- Gate points:
  - Web tabs: `components/dashboards/firm-admin-dashboard.tsx:625` (trigger) / `:640` (content); `components/dashboards/employee-dashboard.tsx:528` / `:539`; header KPI cards `firm-admin-dashboard.tsx:619`.
  - Web components: `components/modals/create-service-request-modal.tsx`, `edit-service-request-modal.tsx`, `service-details-modal.tsx`, `status-update-details-modal.tsx`, `edit-status-update-modal.tsx`, `status-group-modal.tsx`, `serviced-product-card.tsx`, `product-form.tsx`, `serial-history-modal.tsx`.
  - API: `employee/service-requests` and all children (`[id]`, `[id]/batch-status-update`, `[id]/items/[serialNumber]/status`, `[id]/payment`, `[id]/resend-notification`, `[id]/send-otp`, `[id]/status/[statusUpdateId]`, `bulk-update-pdfs`), `firm-admin/service-requests/[id]` (DELETE), `firm-admin/service-requests/replacement-lineage`, `firm-admin/service-requests/installation-lineage`, `firm-admin/products-with-company`, `firm-admin/companies/[id]/common-details`.
  - Services: `lib/services/serviceRequest.service.ts` (whole file), `lib/utils/rma-code.ts`, `lib/utils/service-charges.ts`, `lib/utils/replacement-serials.ts`, `lib/pdf-utils.ts` (`generateRmaSlip :346`, `generateDeliveryChallan :457`, `regeneratePdfsForRequest :768`).
  - In-app: `notifyRmaCreated` (`notification-events.ts:73`, called `serviceRequest.service.ts:520`), `notifyRmaStatusChange` (`:96`, called `:840`, `:1119`), `notifyRmaInfoUpdated` (`:121`, called `:1760`).
  - WhatsApp: `serviceRequest.service.ts:540` (RMA created), `:762`, `:808` (item status), `:876` (back from service), `:1029`, `:1083` (batch), `:1171` (delivery OTP), `:1769` (info update), `:2192-2341` (manual resend).
  - Flutter: `dashboard/firm/firm_shell.dart:58` (employee RMAs tab, gated by `service-requests`) and `:65` (admin RMAs tab, ungated); `dashboard/firm/tabs/requests_tab.dart`, `request_wizard_screen.dart`, `request_detail_screen.dart`, `sheets/status_update_sheet.dart`, `sheets/edit_status_update_sheet.dart`, `sheets/otp_close_sheet.dart`, `dashboard/shared/service_timeline.dart`, `dashboard/firm/tabs/dashboard_tab.dart` (KPIs), `core/rma_row.dart`, `widgets/scan_screen.dart`.
- Data: `serviceRequests`, `counters` (none for RMA; codes random), PDFs `slips/`, `delivery-challans/`.

### 5. `pre-service-requests`
Customer creates a pre-RMA code for a chosen firm; staff pull it into the intake form.
- Roles: CU (create/list), FA/EMP (lookup with `service-requests`).
- Depends on: service-requests, customer-portal, public firm list (`public/firms`).
- Gate points:
  - Web: `components/dashboards/customer-dashboard.tsx:198` (codes section), `components/modals/create-pre-service-request-modal.tsx` (firm picker via `/api/public/firms`), lookup inside `create-service-request-modal.tsx`.
  - API: `customer/pre-service-requests`, `firm-admin/pre-service-requests/[code]`, `public/firms`.
  - Services: `lib/services/preServiceRequest.service.ts`; deletion on conversion `serviceRequest.service.ts:10`.
  - Flutter: `dashboard/customer/customer_home.dart:103` (Pre-RMA tab, `_CustomerPreRmaTab :277`), `dashboard/customer/new_prerma_screen.dart`, lookup in `dashboard/firm/request_wizard_screen.dart`.
- Data: `preServiceRequests`.

### 6. `contacts`
Firm's customers and dealers. Practically required by RMA, on-site, installation, direct bills.
- Gate points:
  - Web tabs: `firm-admin-dashboard.tsx:633` / `:1104`; `employee-dashboard.tsx:531` / `:867`. Modals `create-contact-modal.tsx`, `edit-contact-modal.tsx`.
  - API: `firm-admin/contacts` (perm `contacts` or `service-requests`).
  - Services: `lib/services/contact.service.ts`.
  - Flutter: `dashboard/firm/more_screen.dart:74`, `dashboard/firm/tabs/contacts_tab.dart`, `core/contact_text.dart`, `firm_data.dart`.
- Data: `contacts`. Note: customer portal and service-center portal join on `contacts.phone`.

### 7. `products`
- Gate points:
  - Web tabs: `firm-admin-dashboard.tsx:634` / `:1129`; `employee-dashboard.tsx:532` / `:911`. Modals `create-product-modal.tsx`, `edit-product-modal.tsx`, `product-form.tsx`.
  - API: `firm-admin/products`, `firm-admin/products/[id]`, `firm-admin/products-with-company`.
  - Services: `lib/services/product.service.ts` (commented-out plan check `:4`, `:43`).
  - Flutter: `more_screen.dart:78`, `dashboard/firm/tabs/products_tab.dart`.
- Existing limit: 50 products on basic, defined but never enforced (`lib/services/subscription.service.ts:36`).

### 8. `companies`
Brands, with `commonStatusDetails` reused when updating RMA statuses.
- Gate points: web tabs `firm-admin-dashboard.tsx:635` / `:1154`, `employee-dashboard.tsx:533` / `:942`, modals `create-company-modal.tsx`, `edit-company-modal.tsx`; API `firm-admin/companies`, `companies/[id]`, `companies/[id]/common-details`; service `lib/services/company.service.ts`; Flutter `more_screen.dart:82`, `dashboard/firm/tabs/companies_tab.dart`, `sheets/edit_status_update_sheet.dart` (common details).

### 9. `employees`
Office staff accounts and their module permissions.
- Roles: FA only.
- Existing limits: see section A (employee cap shown as 1, 2 and 5).
- Gate points:
  - Web tab `firm-admin-dashboard.tsx:632` / `:1085`; KPI card `:618`; `isEmployeeLimitReached :526`; modals `create-employee-modal.tsx`, `edit-employee-modal.tsx`.
  - API: `firm-admin/employees`, `employees/[id]`, `employees/[id]/password`, `employees/[id]/status`.
  - Services: `lib/services/employee.service.ts` (cap `:34-44`), `lib/permissions.ts`, enforcement in `lib/handlers/api-handler.ts:91-98`.
  - Flutter: `dashboard/firm/firm_shell.dart:66` (Team tab), `dashboard/firm/tabs/employees_tab.dart` (permission picker, duplicated key list `:40-51`).
- Single-firm note: the permission picker must only offer keys of modules the firm has.

### 10. `engineers`
Field engineers (firm's own or a branch's); flag `on-site-create`.
- Roles: FA, BM (create/edit), EMP read with `on-site`.
- Gate points:
  - Web: on-site sub-tab "Manage Engineers" `firm-admin-dashboard.tsx:716` / `:900`; `branch-dashboard.tsx:329` / `:496`; modals `create-engineer-modal.tsx`, `edit-engineer-modal.tsx`, `assign-engineer-modal.tsx`, `assign-installation-engineers-modal.tsx`.
  - API: `firm-admin/engineers`, `engineers/[id]`, `engineers/[id]/status`.
  - Services: `lib/services/engineer.service.ts`, `onSiteBranch.service.ts` (`engineerScope :81`).
  - Flutter: `dashboard/firm/tabs/employees_tab.dart` (engineer section, `_onSiteCreate :35`), `dashboard/branch/branch_shell.dart:46` (Team).
- Natural limit: max engineers (not counted by any existing cap; employee caps count only `role: 'employee'`).

### 11. `stock`
Read-only overview of RMA items in stock / sent for service plus the replacement stock list.
- Gate points: web tabs `firm-admin-dashboard.tsx:628` / `:1178`, `employee-dashboard.tsx:534` / `:972`; component `components/stock-view.tsx` (sub-tabs In Stock / Sent for Service / Replacement Stock `:511-531`); API `stock` (computed directly in `app/api/stock/route.ts` from `serviceRequests`); Flutter `dashboard/firm/firm_shell.dart:59` (employee Stock tab), `dashboard/firm/tabs/stock_tab.dart`.

### 12. `replacement-stock`
Firm inventory of replacement units, consumed by RMA same-day replacement, on-site DOA, branch transfers, direct bills, transport challans (re-ship).
- Gate points:
  - Web: replacement tab inside `components/stock-view.tsx:525`, `components/modals/create-replacement-stock-modal.tsx`, picker in `status-update-details-modal.tsx`.
  - API: `firm-admin/replacement-stock`, `replacement-stock/[id]`, `on-site/transfers/firm-stock`.
  - Services: `lib/services/replacementStock.service.ts` (imported by serviceRequest, transportChallan, onSiteRequest, onSiteDoa, branchStock, branchTransfer services).
  - WhatsApp: template `uniq_replacement_stock_cycle` (sent from RMA/challan flows).
  - Flutter: `dashboard/firm/tabs/stock_tab.dart`, `sheets/status_update_sheet.dart`.
- Data: `replacementStock`.

### 13. `direct-stock-bills`
Selling replacement units directly to a customer with an invoice PDF.
- Gate points: web `components/stock-view.tsx` (buttons), `components/modals/direct-stock-bill-modal.tsx`, `edit-direct-stock-bill-modal.tsx`; API `firm-admin/direct-stock-bills`, `direct-stock-bills/[id]`; service `lib/services/directStockBill.service.ts`; PDF `lib/pdf-utils.ts:981 generateDirectStockBillInvoice`; in-app `notifyDirectStockBillCreated` (`notification-events.ts:506`, called `directStockBill.service.ts:245`); WhatsApp `directStockBill.service.ts:251-252` (gated by `enableWhatsApp`, template `direct_stock_bill` or `CHATMITRA_DIRECT_STOCK_BILL_TEMPLATE`); serial anchors (`markNewSale`); Flutter `dashboard/firm/tabs/stock_tab.dart`.
- Data: `directStockBills`, PDFs `direct-stock-bills/`.

### 14. `transport-challans`
Dispatch RMA items / stock to external service centers (courier or hand-carry), mark sent, receive back (repaired / replaced / unrepaired), reverse a receipt, change service center on an open challan, PDF, repair cycles, address book of service centers.
- Roles: FA, EMP (`transport-challans`); `reverse-receive` FA only.
- Depends on: service-requests, replacement-stock; optional serial-anchors, whatsapp-notifications (customers told when items come back, `transportChallan.service.ts:1307`).
- Gate points:
  - Web tabs: `firm-admin-dashboard.tsx:629` / `:1035`, `employee-dashboard.tsx:536` / `:981`; `components/transport-challan-view.tsx` (Active / History `:393-398`); modals `create-transport-challan-modal.tsx`, `edit-transport-challan-modal.tsx`, `mark-sent-transport-challan-modal.tsx`, `receive-transport-challan-modal.tsx`, `transport-challan-details-modal.tsx`.
  - API: `firm-admin/transport-challans`, `[id]`, `[id]/status`, `[id]/regenerate-pdf`, `receive`, `reverse-receive`, `stock`, `firm-admin/service-contacts`.
  - Services: `lib/services/transportChallan.service.ts`, `repairCycle.service.ts`, `serviceContact.service.ts`, `lib/pdf-utils.ts:70 generateTransportChallan`.
  - In-app: `notifyChallanSent` (`notification-events.ts:161`, called `transportChallan.service.ts:1161`).
  - WhatsApp: via `notifyCustomersItemsBackFromService` (`serviceRequest.service.ts:851-876`).
  - Flutter: `dashboard/firm/firm_shell.dart:60` (employee Challans tab), `more_screen.dart:87` (admin), `dashboard/firm/tabs/challans_tab.dart`, `create_challan_screen.dart`, `receive_challan_screen.dart`, `received_history_screen.dart`, `challan_details.dart`, `mark_sent_sheet.dart`, `logistics_panel.dart`, `core/challan_view.dart`, `core/challan_logistics.dart`.
- Data: `transportChallans`, `repairCycles`, `service_contacts`, `counters` (`transport-challan:<firm>:<year>`).

### 15. `service-center-portal`
Login for external repair partners. They find items sent to them by serial, accept them, post repair statuses, see incoming challans. Access is derived by matching the SC user's phone to `service_contacts` / legacy `contacts` rows of **any firm** (`lib/services/serviceCenter.service.ts:15-23`).
- Roles: SC.
- Depends on: transport-challans (of the sending firm).
- Gate points:
  - Web: `components/dashboards/service-center-dashboard.tsx` tabs Accept `:208/213`, Accepted `:209/260`, Challans Received `:210/302`; `components/modals/service-center-status-modal.tsx`; MA tab "Service Centers" `master-admin-dashboard.tsx:235/318` and `create-service-center-modal.tsx`.
  - API: `service-center/requests`, `requests/[id]/items/[serialNumber]/accept`, `.../status`, `service-center/find-by-serial`, `service-center/challans`, `master-admin/service-centers`.
  - Services: `lib/services/serviceCenter.service.ts`.
  - In-app: `notifyServiceCentreActivity` (`notification-events.ts:139`, called `serviceCenter.service.ts:194`, `:252`) to the owning firm.
  - Flutter: `dashboard/service_center/service_center_home.dart` (Queue `:53`, By serial `:54`, Challans `:63`); MA `dashboard/master_admin/tabs/organizations_tab.dart` (`isServiceCenter: true`).
- Gating subtlety: the switch belongs to the **sending firm** (whose RMA it is), but the SC account is a separate tenant. See section B.

### 16. `on-site`
On-site field service tickets: create (office, or engineer with `on-site-create`), duplicates check, assign engineer, schedule, status, check-in with photos, closure OTP, close with payment and Field Service Report PDF, closed-ticket correction, serial history / warranty carry-over, resend WhatsApp.
- Roles: FA, EMP (`on-site`), ENG (own jobs), BM (branch scope).
- Gate points:
  - Web tabs: `firm-admin-dashboard.tsx:626` / `:711` with sub-tabs `:714-718` (Active Tasks `:722`, Today's Schedule `:857`, Manage Engineers `:900`, Service Centers `:968`, Transfers `:978`); `employee-dashboard.tsx:529` / `:613` with sub-tabs `:616-619`; `branch-dashboard.tsx:327-328` (Tickets, Today's Schedule); `engineer-dashboard.tsx:158` (My Visits), create button gated by `canCreateOnSite :26`.
  - Web components: `create-on-site-request-modal.tsx`, `edit-on-site-request-modal.tsx`, `on-site-ticket-form-modal.tsx`, `on-site-details-modal.tsx`, `assign-engineer-modal.tsx`, `engineer-status-modal.tsx`, `on-site-check-in-modal.tsx`, `close-on-site-request-modal.tsx`, `closed-ticket-correction-dialog.tsx`, `serial-history-modal.tsx`, `components/on-site/grouped-tickets.tsx`, `ticket-view-controls.tsx`, `components/on-site/api.ts`.
  - API: `on-site/requests`, `requests/options`, `requests/duplicates`, `requests/[id]`, `[id]/assign`, `[id]/status`, `[id]/check-in`, `[id]/otp`, `[id]/close`, `[id]/closed-correction`, `[id]/resend-notification`, `on-site/serial-history`.
  - Services: `lib/services/onSiteRequest.service.ts`, `serialHistory.service.ts`, `lib/handlers/on-site-flow.ts`, `lib/utils/on-site*.ts`, `lib/pdf-utils.ts:797/975` (FSR).
  - In-app: `notifyOnSiteCreated` (`:223`, called `onSiteRequest.service.ts:579`), `notifyOnSiteAssigned` (`:245`, `:1016`), `notifyOnSiteStatus` (`:327`, `:1211`, `:1315`), `notifyOnSiteClosed` (`:346`, `:1650`).
  - WhatsApp (gated by `getFirmWhatsAppState`, `onSiteRequest.service.ts:91-104`): created `:595`, engineer assigned (customer `:1027`, engineer internal `:1040`), closure OTP `:1363`, closed `:1663`, resend `:1712-1754`.
  - Flutter: `dashboard/firm/more_screen.dart:59`, `dashboard/firm/tabs/onsite_tab.dart`, `dashboard/branch/branch_shell.dart:45`, `dashboard/engineer/engineer_home.dart` (Jobs `:104`), `dashboard/shared/onsite_ticket_form_screen.dart`, `onsite_detail_screen.dart`, `onsite_check_in_screen.dart`, `onsite_close_screen.dart`, `serial_history_panel.dart`, `core/onsite_ticket.dart`, `core/onsite_photos.dart`, `core/onsite_billing.dart`, `core/serial_history.dart`. (No create-ticket UI for engineers in Flutter.)
- Data: `onSiteRequests`, `counters` (`on-site:<firm>:<year>`), PDFs `fsr/`.

### 17. `on-site-parts`
Engineer runs a warranty check, requests parts; office quotes, dispatches (optionally from branch stock), engineer marks received; warranty override.
- Gate points: web `components/modals/on-site-parts-panel.tsx` (inside `on-site-details-modal.tsx`); API `on-site/requests/[id]/warranty`, `warranty/override`, `part-requests`, `part-requests/[partId]/{quote,dispatch,received,cancel,stock-options}`; service `lib/services/onSiteParts.service.ts`, `lib/utils/on-site-warranty.ts`; in-app `notifyPartRequested/Quoted/Sent/Received/Cancelled`, `notifyWarrantyOverridden` (`notification-events.ts:372-452`, called `onSiteParts.service.ts:279-516`); Flutter `dashboard/shared/onsite_warranty_screen.dart`, `onsite_part_request_screen.dart`, `onsite_parts_cards.dart`, `issue_from_stock_sheet.dart`, `core/onsite_parts.dart`, `core/onsite_warranty.dart`.

### 18. `on-site-doa`
Engineer reports a dead-on-arrival unit; office approves with a unit from firm replacement stock or branch units.
- Gate points: web `components/modals/on-site-doa-panel.tsx`; API `on-site/requests/[id]/doa`, `doa/stock-options`, `doa/[doaId]/{approve,reject,cancel}`; services `lib/services/onSiteDoa.service.ts`, `onSiteDoaCleanup.ts`, `lib/utils/on-site-doa.ts`; in-app `notifyDoaRequested/Approved/Declined` (`:459-497`, called `onSiteDoa.service.ts:134-370`); Flutter `dashboard/shared/onsite_doa_card.dart`, `onsite_doa_request_screen.dart`, `core/onsite_doa.dart`.

### 19. `on-site-branches`
Firm's own on-site service centers (branches) with pincodes, own engineers and a `branchManager` login.
- Gate points: web sub-tab "Service Centers" `firm-admin-dashboard.tsx:717/968`, `employee-dashboard.tsx:618/800`, `components/on-site/service-centers-panel.tsx`, `use-branch-options.ts`, `components/modals/assign-branch-modal.tsx`; whole `components/dashboards/branch-dashboard.tsx` (BM role); API `on-site/branches`, `branches/[id]`, `branches/options`, `on-site/requests/[id]/branch`; services `lib/services/onSiteBranch.service.ts`, `branchIndexes.ts`, `lib/utils/on-site-branch.ts`, `lib/utils/on-site-roles.ts`; in-app `notifyOnSiteBranchAssigned` (`:277`, called `onSiteRequest.service.ts:1131`); Flutter `dashboard/branch/branch_shell.dart`, `branch_home_tab.dart`, `core/onsite_branch.dart`, branch picker in `onsite_detail_screen.dart` / `onsite_ticket_form_screen.dart`, `firm_data.dart` (`branches/options`).
- Natural limit: max branches.

### 20. `branch-stock`
- Gate points: web `components/on-site/branch-stock-panel.tsx`, `branch-dashboard.tsx:330/545`; API `on-site/branch-stock/{parts, parts/[id], parts/[id]/adjust, units, units/[id], movements}`; service `lib/services/branchStock.service.ts` (also called from onSiteRequest/onSiteParts/onSiteDoa); Flutter `dashboard/branch/branch_stock_screen.dart`, `more_screen.dart:63`, `branch_shell.dart:47`.
- Data: `branchParts`, `branchUnits`, `branchStockMovements`.

### 21. `branch-transfers`
- Gate points: web sub-tab Transfers `firm-admin-dashboard.tsx:718/978`, `employee-dashboard.tsx:619/810`, `branch-dashboard.tsx:331/549`, `components/on-site/transfers-panel.tsx`; API `on-site/transfers`, `transfers/[id]`, `[id]/receive`, `[id]/cancel`, `transfers/firm-stock`; service `lib/services/branchTransfer.service.ts`; in-app `notifyBranchTransferSent/Received/Cancelled` (`:549-594`, called `branchTransfer.service.ts:142-415`); Flutter `dashboard/branch/branch_transfers_screen.dart`, `more_screen.dart:65`, `branch_shell.dart:96`, `branch_home_tab.dart`.
- Data: `branchTransfers`, `counters` (`branch-transfer:<firm>:<year>`).

### 22. `installation`
Installation jobs: create, assign engineers, record installed items, upload bill, record payment, complete; 36-month warranty constant (`lib/models/installation.model.ts:44`); lineage used by RMA product form.
- Gate points: web tabs `firm-admin-dashboard.tsx:627/984`, `employee-dashboard.tsx:530/816`, `engineer-dashboard.tsx:331` (My Installations); modals `create-installation-modal.tsx`, `assign-installation-engineers-modal.tsx`, `installation-bill-upload-modal.tsx`, `installation-payment-modal.tsx`, `installation-details-modal.tsx`; API `installation/requests` and all children, `firm-admin/service-requests/installation-lineage`; service `lib/services/installation.service.ts`; no in-app or WhatsApp notifications today; Flutter `more_screen.dart:70`, `dashboard/firm/installations_tab.dart`, `installation_detail_screen.dart`, `engineer/engineer_home.dart`.
- Data: `installations`, `counters` (`installation:<firm>:<year>`).

### 23. `tally-billing`
Search a firm's Tally vouchers by party, voucher number, reference or serial, in a separate Tally MongoDB. The bills come from the Tally Connector (`docs/TALLY_CONNECTOR.md`): endpoints `integrations/tally/status` and `integrations/tally/push` (connector token), admin `master-admin/firms/[id]/tally-connection` and `owner/settings/tally/connection`, screen `components/tally/tally-connection-panel.tsx`.
- Existing switch: `firms.accessibleTallyCollections` (empty = 403, `app/api/tally/billing-data/route.ts:32-34`).
- Gate points: web tabs `firm-admin-dashboard.tsx:636/1181`, `employee-dashboard.tsx:535/976`, `components/tally-billing-view.tsx`; MA assignment UI `components/modals/manage-subscription-modal.tsx:48-105`; API `tally/billing-data`, `master-admin/tally-collections`; DB `lib/tally-mongodb.ts`; unused `lib/services/tally-api.service.ts`; Flutter `more_screen.dart:91`, `dashboard/firm/tabs/tally_tab.dart`, MA `dashboard/master_admin/subscription_sheets.dart:66`.

### 24. `collections-report`
Service charges collected on RMAs over a date range (RMA only; on-site/installation payments not included).
- Gate points: web tab "Collections" `firm-admin-dashboard.tsx:631/1071`, `components/collections-report-view.tsx`; API `firm-admin/reports/collections` (FA only, `route.ts:28`); service `serviceRequest.service.ts:2436 getServiceChargeCollectionsReport`; Flutter `dashboard/firm/report_sheets.dart`, button `dashboard/firm/tabs/requests_tab.dart:128`.

### 25. `daily-report`
- Gate points: web header button `firm-admin-dashboard.tsx:569`, `components/modals/daily-report-modal.tsx` (`:1264`); API `firm-admin/reports/daily` (FA only); computed in the route from `serviceRequests`; Flutter `report_sheets.dart`, `requests_tab.dart:130`.

### 26. `data-exports`
Client-side Excel/CSV exports; no API.
- Gate points: web `firm-admin-dashboard.tsx:484/667` and `employee-dashboard.tsx:223/569` (RMA export), `components/modals/status-group-modal.tsx`, `components/stock-view.tsx` (stock export), `components/transport-challan-view.tsx` (challan export); libs `lib/export-service-requests.ts`, `lib/export-stock.ts`, `lib/export-transport-challans.ts`, `lib/export-workbook.ts`; Flutter `core/rma_export.dart` (`requests_tab.dart`, `request_detail_screen.dart:400`), `core/challan_export.dart` (`received_history_screen.dart`).
- Note: exports run in the browser over data the user already loaded, so a server-side gate alone cannot stop them; this is a UI-only gate (low value as a paid feature unless moved server-side).

### 27. `serial-anchors`
First purchase date per serial enforced across RMA, on-site, direct bills, challans; replacement inheritance; admin corrections with reason; grandfathered review; placeholder serial list.
- Existing switch: mode `off|shadow|on`, per-firm `firms.serialAnchorMode` override else env `SERIAL_ANCHOR_MODE` (`lib/services/serialAnchor.service.ts:178-190`). No UI/API to change the mode (scripts only: `scripts/set-firm-anchor-mode-off.ts`).
- Gate points: web `components/serial-anchor/*` (used in `product-form.tsx`, `serviced-product-card.tsx`, `on-site-ticket-form-modal.tsx`, `serial-history-modal.tsx`, `closed-ticket-correction-dialog.tsx`), `PlaceholderSerialsSettings` in `profile-settings-modal.tsx:244`, `hooks/use-serial-anchor.ts`; API `serial-anchors`, `firm-admin/serial-anchors/{correct, exceptions, grandfathered/review, placeholders}`; services `serialAnchor.service.ts` (called from serviceRequest, onSiteRequest, onSiteParts, serialHistory, directStockBill, transportChallan services and `firm-admin/service-requests/replacement-lineage`); scripts `backfill-serial-anchors.ts`, `seed-placeholder-lists.ts`; Flutter `core/serial_anchor.dart`, `dashboard/shared/serial_anchor_note.dart`.
- Data: `serialPurchaseAnchors`, `serialAnchorBackfillRuns`, `firms.anchorPlaceholderSerials`.

### 28. `whatsapp-notifications`
Automatic WhatsApp templates to customers and engineers.
- Existing switch: `firms.enableWhatsApp` (default false at sign-up, `register.service.ts:132`).
- Gate points: every WhatsApp call listed under service-requests, transport-challans, on-site, direct-stock-bills; senders `lib/whatsapp-utils.ts` (`sendWhatsAppMessage :89`, `notifyOnSiteCreation :194`, `notifyEngineerAssigned :211`, `notifyOnSiteOtp :233`, `notifyEngineerAssignmentDetails :262`, `notifyOnSiteClosure :301`, `notifyDirectStockBill :340`); "Send from SmartCare" / resend buttons: web `service-details-modal.tsx`, `on-site-details-modal.tsx`; Flutter `dashboard/shared/whatsapp_sheet.dart`, `request_detail_screen.dart`. (`core/whatsapp.dart` only opens wa.me links on the phone; it is not the platform API.)
- Natural limit: messages per month (WhatsApp is a per-message cost to the Founder; nothing is counted today except the inbox log).

### 29. `deleted-logs`
- Gate points: web tab "Deletion Log" `firm-admin-dashboard.tsx:637/1184`, `components/modals/deleted-request-details-modal.tsx`; API `firm-admin/deleted-logs`, `deleted-logs/[id]`; service `serviceRequest.service.ts:2031-2120`; Flutter `more_screen.dart:95`, `dashboard/firm/tabs/deleted_tab.dart`, `deleted_request_detail_screen.dart`.

### 30. `customer-portal`
Customer self sign-up (WhatsApp OTP), list of own RMAs across all firms (phone match), PDFs, pre-RMA codes.
- Gate points: web `components/dashboards/customer-dashboard.tsx` (whole), customer part of `app/register/page.tsx`; API `customer/service-requests`, `customer/pre-service-requests`, `public/service-requests` (GET, CU), `auth/register` (role customer), `auth/send-otp`; services `lib/services/customer.service.ts:53-91`, `register.service.ts:152-187`; MA customer admin `master-admin/customers*`, tab `master-admin-dashboard.tsx:237/387`, `edit-customer-modal.tsx`; Flutter `dashboard/customer/customer_home.dart` (Home `:96`, My repairs `:102`, Pre-RMA `:103`), `customer_profile_tab.dart`, `public/register_screen.dart`.

### 31. `public-tracking`
- Gate points: web `app/track/page.tsx`; API `public/service-requests/[rma]`; service `lib/services/public.service.ts`; Flutter `public/track_screen.dart`, "Track a code" `customer_home.dart:158`, link text `core/whatsapp.dart:35`; WhatsApp templates that carry the tracking link.

### 32. `subscription-billing` (platform)
Tier, status, expiry, grace period, monthly RMA counter, subscription payments and receipts, payment reminders.
- Gate points: web firm-admin tab "Billing & History" `firm-admin-dashboard.tsx:630/1039`, grace banner `:535-541`, KPI cards `:617-619`; MA `components/modals/manage-subscription-modal.tsx`, `transaction-history-modal.tsx`, firms tab actions in `master-admin-dashboard.tsx:287-316`; marketing `components/homepage/pricing-section.tsx`; API `master-admin/firms/[id]/subscription`, `master-admin/transactions`, `firm-admin/transactions`, `master-admin/notifications` (reminder), `cron/reset-monthly-counts`; services `lib/services/subscription.service.ts`, `firm.service.ts:166-213`, `login.service.ts:56-74`, `register.service.ts:21-70`, `registrationApproval.service.ts:63-82`, `lib/pdf-utils.ts:697 generateSubscriptionReceipt`; in-app `notifyFirmFromPlatform` (`notification-events.ts:620`); Flutter `dashboard/firm/tabs/transactions_tab.dart` (`firm_shell.dart:67`), `dashboard_tab.dart:80-98`, `auth/login_screen.dart:65`, `dashboard/master_admin/subscription_sheets.dart`, `tabs/organizations_tab.dart:77-82,150`, `core/alerts.dart:30`, `core/store_policy.dart:7`.
- Data: `firms` subscription fields, `transactions`, PDFs `receipts/`.

### 33. `platform-firm-management` (platform)
- Gate points: web `components/dashboards/master-admin-dashboard.tsx` (Firms `:234/287`, Service Centers `:235/318`, Firm Admins `:236`, Customers `:237/387`, header Reset Password `:200`, Settings), modals `edit-firm-modal.tsx`, `create-firm-admin-modal.tsx`, `edit-firm-admin-modal.tsx`, `create-service-center-modal.tsx`, `edit-customer-modal.tsx`, `reset-user-password-modal.tsx`; API `master-admin/{firms, firms/[id], admins*, service-centers, customers*, users, users/[id]/password}`, `firms/[id]`, `auth/register` (privileged path); services `firm.service.ts`, `customer.service.ts`, `passwordReset.service.ts:269-332`, master override `login.service.ts:27-40,141-160`; Flutter `dashboard/master_admin/master_admin_shell.dart` (Firms, Centres, People, Profile), `tabs/organizations_tab.dart`, `tabs/users_tab.dart`, `tabs/profile_tab.dart`, `reset_password_sheet.dart`, `master_admin_data.dart`.

### 34. `platform-signups` (platform)
- Gate points: web `app/register/page.tsx` ("Partner with SmartCare" `:188`), `components/pending-signups-view.tsx`, MA tab "Pending Sign-ups" `master-admin-dashboard.tsx:232/241`, `components/modals/approve-registration-modal.tsx`; API `auth/register` (firmAdmin / service-center roles), `master-admin/pending-registrations`, `pending-registrations/[userId]`, `master-admin/approve-registration`; services `register.service.ts:72-150`, `registrationApproval.service.ts`; Flutter `public/register_screen.dart`, `dashboard/master_admin/approve_registration_sheet.dart`. (No pending sign-ups screen in Flutter.)

### 35. `public-site` (platform)
Marketing homepage, contact/inquiry form, inquiries inbox, legal/store pages.
- Gate points: web `app/home/page.tsx`, `components/homepage/*`, the public tutorial `app/tutorial/route.ts` + `app/tutorial/[...file]/route.ts` (`lib/tutorial.ts`; Tutorial buttons in `components/homepage/header.tsx` and `components/login-form.tsx`), `app/register/page.tsx` (inquiry part), legal pages (`app/privacy`, `privacy-policy`, `terms`, `terms-of-service`, `support`, `data-deletion`, `delete-account`, `components/legal-page.tsx`), MA tab Inquiries `master-admin-dashboard.tsx:233/245`; API `public/inquiries`, `master-admin/inquiries`; in-app `notifyInquiryReceived` (`notification-events.ts:603`, called `app/api/public/inquiries/route.ts:59`); Flutter `public/register_screen.dart` (inquiry), `dashboard/master_admin/tabs/inquiries_tab.dart` (`master_admin_shell.dart` Inquiries tab).
- Data: `inquiries`.

### 36. `whatsapp-inbox` (platform)
- Gate points: web MA tab WhatsApp `master-admin-dashboard.tsx:238/414`, `components/whatsapp-inbox-view.tsx`, header WhatsApp settings `master-admin-dashboard.tsx:204` + `components/modals/whatsapp-settings-modal.tsx`; API `master-admin/whatsapp/*` (8 routes), `master-admin/settings/whatsapp`, `whatsapp/webhook`; services `lib/services/whatsappInbox.service.ts`, `settings.service.ts`, outgoing logging inside `lib/whatsapp-utils.ts`; `lib/whatsapp-template-fields.ts`. Not in Flutter.
- Data: `whatsapp_messages`, `whatsapp_contacts`, `whatsapp_meta`, `systemSettings`.

---

## A. Existing per-firm switches, plan checks and limits (with inconsistencies)

### A1. Subscription tier (`basic` | `advanced`)

| Where | What it does |
|---|---|
| `lib/models/firm.model.ts:15-18` | Fields `subscriptionTier`, `subscriptionStatus` (active/inactive/trialing/past_due/pending), `subscriptionExpiryDate`, `monthlyRequestCount`. |
| `lib/services/register.service.ts:128-132` | New firms: tier `basic`, status `pending` (public) or `active` (MA), count 0, `enableWhatsApp: false`. |
| `lib/services/subscription.service.ts:10-14` | `getSubscriptionTier`, default `basic`. |
| `lib/services/subscription.service.ts:22-39` | `canAddResource`: basic employees `< 5` (`:32`), products `< 50` (`:36`), advanced unlimited. **Never called** (only a commented call in `lib/services/product.service.ts:4,43`). |
| `lib/services/employee.service.ts:34-44` | Enforced employee cap: basic blocks at `>= 2` (`:37`). The advanced `>= 5` check (`:41`) sits inside the `if basic` block, so it **never runs**: advanced is unlimited. Counts only `role: 'employee'` (engineers and branch managers unlimited on every tier). |
| `components/dashboards/firm-admin-dashboard.tsx:526` | UI disables "add employee" when basic and `employees.length >= 1`. |
| `components/dashboards/firm-admin-dashboard.tsx:618` | KPI card shows `n / 2` (basic) or `n / 5` (advanced). |
| `lib/services/serviceRequest.service.ts:394-400` | Enforced RMA cap: basic 100/month, advanced 200/month. |
| `lib/services/serviceRequest.service.ts:515-518` | `$inc monthlyRequestCount` after the RMA is inserted. Only RMAs count (on-site, installation, bills do not). Deleting an RMA does not decrement. |
| `components/dashboards/firm-admin-dashboard.tsx:527-528, 619` | Same 100/200 numbers duplicated in UI; card "x / 100". |
| `components/dashboards/employee-dashboard.tsx:462-464` | Same 100/200 duplicated; disables RMA creation. |
| `smart_care_flutter/lib/dashboard/firm/tabs/dashboard_tab.dart:20-25, 98` | Mobile deliberately shows the count without a limit. |
| `components/homepage/pricing-section.tsx:15-41` | Marketing: Basic Rs 500/month (Rs 5000/year), Advanced Rs 1000/month (Rs 10000/year); WhatsApp shown as Advanced-only; no employee or RMA limits mentioned. |
| `app/api/master-admin/firms/[id]/subscription/route.ts:12-40` + `lib/services/firm.service.ts:166-213` | MA sets tier (required, basic/advanced only), expiry, `enableWhatsApp`, `accessibleTallyCollections` in one PUT. Status becomes `inactive` immediately if expiry is in the past, and **every user of the firm** is set active/inactive to match (`:203-207`). |
| `components/modals/manage-subscription-modal.tsx:43-105`, `smart_care_flutter/lib/dashboard/master_admin/subscription_sheets.dart:63-135` | The two MA UIs for that PUT. |
| `lib/services/firm.service.ts:60-72, 120-132` | Firm/service-center lists compute `subscriptionStatus: 'inactive'` on the fly when expired. |
| `lib/services/firm.service.ts:224-237` | `getFirmDetails` (used by `/api/firms/[id]`, i.e. both clients) returns tier, expiry and count, but not `enableWhatsApp` or Tally access. |
| `lib/services/login.service.ts:56-74` | Expiry enforcement at login: 5-day grace (`isGracePeriod` flag), after which firm and **all users** are set inactive and login is refused. Skipped for master override. |
| `app/api/master-admin/transactions/route.ts:53, 88-93` | Recording a payment extends expiry and sets status active. |
| `lib/services/registrationApproval.service.ts:63-65, 82` | Approval starts the expiry clock; rejection sets the firm inactive. |
| `lib/services/firm.service.ts:342-361` | Toggling a firm admin's status cascades to the firm status and all users. |
| `app/api/public/firms/route.ts:9` | Customer firm picker lists only `subscriptionStatus: 'active'` firms. |
| `lib/handlers/api-handler.ts:100` | Placeholder only: no per-request subscription or feature check. |
| `smart_care_flutter/lib/core/store_policy.dart:7` | iOS hides all subscription UI (App Store guideline 3.1.1). |

### A2. `enableWhatsApp` (per firm)

- Set only through the subscription PUT (A1). Default false.
- Checked: `lib/services/serviceRequest.service.ts:536, 760, 800, 855-856, 1027, 1068, 1767, 2146`; `lib/services/onSiteRequest.service.ts:91-104` (`getFirmWhatsAppState`, used by create/assign/OTP/close/resend); `lib/services/directStockBill.service.ts:251`.
- **Not checked**: RMA delivery OTP `serviceRequest.service.ts:1127-1172` (`generateAndSendOtp` sends regardless), auth OTPs (platform: `auth/send-otp/route.ts:43`, `loginOtp.service.ts:42`, `passwordReset.service.ts:166`, `phoneChange.service.ts:43`), MA inbox sends.
- Global provider (all firms): `lib/services/settings.service.ts:15-27` (`systemSettings`, meta or chatmitra).

### A3. `accessibleTallyCollections` (per firm)

- `lib/models/firm.model.ts:22`; set via subscription PUT; enforced only in `app/api/tally/billing-data/route.ts:32-34` (403 when empty). The Tally tabs are still shown to every firm admin (`firm-admin-dashboard.tsx:636`) and to employees with the key (`employee-dashboard.tsx:535`), so a firm without collections sees a tab that errors.

### A4. Serial anchor mode (per firm + env)

- `firms.serialAnchorMode` (`off|shadow|on`, anything else = inherit) overrides env `SERIAL_ANCHOR_MODE` (default off): `lib/services/serialAnchor.service.ts:178-190`. Not in the `Firm` interface. Set only by DB edit or `scripts/set-firm-anchor-mode-off.ts`; no MA UI.
- `firms.anchorPlaceholderSerials` via `firm-admin/serial-anchors/placeholders` (FA or MA with `firmId`, `lib/security/firm-scope.ts`).

### A5. Employee module permissions (per user)

- Keys: `lib/permissions.ts:12-22` (`service-requests, on-site, installation, contacts, products, companies, stock, tally-billing, transport-challans`); `hasModuleAccess :27-29` (undefined = legacy full access).
- Enforcement: `lib/handlers/api-handler.ts:91-98` (employees with an explicit list only; FA, BM, ENG never checked by key).
- UI: `employee-dashboard.tsx:145` + `:528-536`; Flutter `dashboard/firm/firm_shell.dart:45-61`, `more_screen.dart:44-95`; key list duplicated in `dashboard/firm/tabs/employees_tab.dart:40-51`.
- Engineer flag `on-site-create`: `app/api/on-site/requests/route.ts:19`, `firm-admin/engineers/route.ts:105`, `engineers/[id]/route.ts:37`, `engineer-dashboard.tsx:26`.
- Gaps: no keys for reports, deleted logs, employees, transactions (FA-only routes); `upload` and `firms/[id]` have no key; several list endpoints accept `service-requests` as an alternative (contacts, products, companies, replacement stock, service contacts), so module boundaries already leak by design.

### A6. Monthly count cron

- `app/api/cron/reset-monthly-counts/route.ts:7-21`: GET with `Bearer CRON_SECRET`, sets `monthlyRequestCount: 0` on **all** firms. Comment mentions Vercel Cron; there is no `vercel.json` or scheduler config in the repo and production is a VPS. If nothing calls it, every firm's counter only grows and firms eventually hit the 100/200 cap permanently.

### A7. Other hard limits/constants that are plan-like

- Grace period 5 days: `login.service.ts:61`.
- Installation warranty 36 months: `lib/models/installation.model.ts:44`.
- On-site: `MAX_PHOTOS_PER_VISIT = 20`, upload 12 MB (`lib/utils/on-site-visit.ts:18-21`); `MAX_WARRANTY_MONTHS = 120` (`lib/utils/on-site-warranty.ts:26`).
- JWT lifetime 1 day (`login.service.ts:106`).

### Inconsistencies (summary)

1. **Employee cap appears as 1, 2 and 5**: UI blocks at 1 (`firm-admin-dashboard.tsx:526`), API enforces 2 on basic (`employee.service.ts:37`), card shows `/2` or `/5` (`:618`), unused helper says 5 on basic (`subscription.service.ts:32`), advanced 5 is dead code (`employee.service.ts:41`).
2. **Product cap 50** exists but is never enforced (`subscription.service.ts:36`).
3. **RMA cap 100/200** duplicated in 3 places (service + two dashboards); counts only RMAs; depends on an unscheduled cron; Flutter shows no limit.
4. **Pricing page vs code**: WhatsApp is advertised as Advanced-only but is an independent switch, default off for every tier.
5. **One PUT for everything**: tier is mandatory and `enableWhatsApp`/Tally lists default to off when omitted (`firm.service.ts:190-191`); web treats a missing `enableWhatsApp` as false (`manage-subscription-modal.tsx:47`) while Flutter treats it as true (`subscription_sheets.dart:65`).
6. **Three different expiry behaviours**: list views compute inactive on the fly, login applies 5-day grace then deactivates everyone, the subscription PUT deactivates immediately with no grace.
7. **Status cascades overwrite per-user state**: re-activating a subscription sets every user active, including users the firm admin had deactivated (`firm.service.ts:203-207`).
8. **Tally tab shown without access** (A3).
9. **RMA delivery OTP ignores `enableWhatsApp`** while on-site closure OTP respects it.
10. **No per-request enforcement**: a firm that expires keeps working on existing tokens for up to 24 h; feature switches would need a check in `withAuth` (`api-handler.ts:100`).
11. **Service-center organisations are billed like firms** (they have tier and expiry and appear with expiry in `master-admin-dashboard.tsx:338`), although no feature differs for them.

---

## B. Inherently multi-firm behaviour and what it means in a single-firm install

| # | Behaviour | Where | In a single-firm (lifetime) install |
|---|---|---|---|
| B1 | Master admin firm management (all firms, firm admins, service-center orgs, customers, stats cards) | `master-admin-dashboard.tsx`, `master-admin/firms*`, `admins*`, `service-centers`, `customers*`, `firm.service.ts`; Flutter `master_admin_shell.dart` | Becomes the firm's "master login": manages one firm's users, roles and settings. Firm list, add-firm, service-center-org creation and firm stats should collapse to one firm or be hidden. Must not be able to unlock features (license decides). |
| B2 | Firm / service-center self sign-up and pending approval | `app/register`, `auth/register`, `master-admin/pending-registrations*`, `approve-registration`, `registrationApproval.service.ts`; Flutter `register_screen.dart`, `approve_registration_sheet.dart` | Off. No new tenants. Customer self sign-up can stay (part of customer-portal). |
| B3 | Public firm list for the customer pre-RMA picker | `public/firms`, `create-pre-service-request-modal.tsx`, `new_prerma_screen.dart` | Auto-select the single firm; hide the picker. |
| B4 | External service centers serving many firms (role SC; access by phone match across all firms) | `serviceCenter.service.ts:15-23, 31-50, 105-140`, `service-center/*` | Still useful (the firm's repair partners), but the SC login exists only on that install. An SC that works for both a SaaS firm and a lifetime firm needs two accounts on two servers. Who creates SC accounts must change (today only MA or public sign-up). |
| B5 | Customers across firms (one login sees RMAs of every firm with their phone) | `customer.service.ts:53-91`, `customer-dashboard.tsx` (firm name per RMA) | Sees only that firm. Customer accounts are per install. |
| B6 | Master-admin WhatsApp inbox on one shared WABA number; numbers matched to any firm | `whatsappInbox.service.ts:240 matchPhone`, `:782 searchDirectory`, `master-admin/whatsapp/*`, `whatsapp/webhook` | Either the firm brings its own Meta WABA + approved templates (inbox becomes the firm's own) or messages go through the Founder's WABA (then the webhook and inbox live on the Founder's server and cannot be on the firm's install). Founder decision. |
| B7 | Cross-firm user search and password reset | `master-admin/users`, `passwordReset.service.ts:269-332` | Limited to the one firm (automatically, there is only one). |
| B8 | Master override login: any active MA password signs in as any user of any firm | `login.service.ts:27-40, 141-160` | In a lifetime install the firm's master login would hold this power over its own users; the Founder would have none unless a separate support account is planned. Decide whether to keep it. |
| B9 | Login "select account" for a phone shared by accounts in several firms | `login.service.ts:141`, `lib/security/selection-token.ts` | Rarely triggered; harmless. |
| B10 | Global uniqueness of email/phone across all users and firms | `register.service.ts:101-108, 173-175`, `employee.service.ts:50` | Harmless; per install. |
| B11 | Globally unique RMA codes and public tracking across firms | `lib/utils/rma-code.ts:24-31`, `public.service.ts` | Unique per install only; two installs can issue the same code (only matters if data is ever merged). |
| B12 | Platform notices to firms ("Notice from SmartCare", payment reminders) | `master-admin/notifications`, `notification-events.ts:620-627` | Off (no subscription). |
| B13 | Subscription expiry, grace period, transactions, receipts, monthly counter cron across all firms | section A1/A6 | Off; replaced by license validity. Login-time deactivation must not run. |
| B14 | Tally DB holding many firms' company collections; MA assigns per firm | `master-admin/tally-collections`, `tally/billing-data` | The firm's own Tally DB; all its collections allowed (or set by license/master login). |
| B15 | Firms of `type: 'service-center'` as tenants | `register.service.ts:86`, `firm.service.ts:85` | Not applicable. |
| B16 | Marketing homepage, pricing, brand logos of partner firms, inquiry inbox | `app/home`, `components/homepage/*`, `public/inquiries`, `master-admin/inquiries` | Off or replaced by a redirect to sign-in. |
| B17 | Legal pages state SmartCare operates the platform for many businesses | `app/privacy/page.tsx:10-19`, `terms/page.tsx:16-44` | Needs firm-specific operator text, or the Founder remains processor if hosting. |
| B18 | One shared MinIO bucket with `<folder>/<firmId>/` PDF prefixes | `lib/pdf-utils.ts:50-55` | Firm's own bucket; prefix harmless. |
| B19 | Store app pinned to smarttcare.com | `core/api_client.dart:166`, `core/session.dart:95` | Needs server discovery (company code / QR, DECISIONS 2026-12-10). Release builds currently forbid any other server. |
| B20 | Account-deletion requests from firm roles become inquiries for the platform MA | `accountDeletion.service.ts:63` | Goes to the install's master login. |

---

## C. Hard-coded deployment values, branding, env vars and secrets

### C1. Hostnames and URLs in code

| Value | Where | Impact on a standalone install |
|---|---|---|
| `https://storage.smarttcare.com/smart-care` | `lib/services/upload.service.ts:23` (`PUBLIC_URL_BASE`, ignores `MINIO_PUBLIC_URL`) | Uploaded photos/bills get links on the Founder's storage host; on-site photo/payment-proof validation compares against this base (`onSiteRequest.service.ts:494, 729, 1278, 1455`, `onSiteDoa.service.ts:65`, `onSiteParts.service.ts:82`). Must become configurable. |
| `https://storage.smarttcare.com` (fallback) | `lib/pdf-utils.ts:33` | Used only if `MINIO_PUBLIC_URL` unset. |
| Bucket `smart-care` | `lib/services/upload.service.ts:22`, `lib/pdf-utils.ts:32` | Fixed bucket name. |
| `useSSL: process.env.MINIO_USE_SSL === 'false'` (inverted) | `lib/services/upload.service.ts:17`, `lib/pdf-utils.ts:27` | Setting `false` (as `.env.example` does) turns SSL on. Production works today by this quirk; a fresh install following the example will likely fail to connect. Flag for backend. |
| `https://smarttcare.com/api/whatsapp/webhook` | `lib/services/whatsappInbox.service.ts:631` (help text), README | Text only. |
| `https://backend.chatmitra.com/...` | `lib/whatsapp-utils.ts:61` | Fixed provider URL (fine). |
| `generator: "smarttcare.com"`, title "SmartCare Service Tracker" | `app/layout.tsx:11-13` | Branding. |
| `support@smarttcare.com` | `components/legal-page.tsx:4` | Branding/contact. |
| Postal address (Gorakhpur) | `app/support/page.tsx:17`, `app/privacy/page.tsx:94` | Branding/legal. |
| Mobile API base `https://smarttcare.com` | `smart_care_flutter/lib/core/api_client.dart:166`, hint `auth/login_screen.dart:183` | Release builds always use it (`core/session.dart:95`, `api_client.dart:35-38, 71-77`). |
| Mobile track link `https://smarttcare.com/track` | `smart_care_flutter/lib/core/whatsapp.dart:35` | Customers of a lifetime firm would be sent to the SaaS tracker. |
| App ids `com.smarttcare.smartcare`, label "SmartCare" | `android/app/build.gradle.kts:35`, `android/app/src/main/AndroidManifest.xml:10`, `ios/Runner/Info.plist` (CFBundleDisplayName/Name), `ios/Runner.xcodeproj/project.pbxproj:393` | Same store app for all (DECISIONS 2026-12-10), so these stay. |

### C2. Branding strings and assets

- Web: "Smart Care"/"SmartCare" in `lib/pdf-utils.ts:212, 425, 691` ("Powered by Smart Care" on RMA slip, delivery challan, transport challan), `:709` ("Smart Care Admin" on receipts), `:989` (fallback firm name on invoices); Excel titles `lib/export-service-requests.ts:409`, `lib/export-stock.ts:85, 93, 101`, `lib/export-transport-challans.ts:102, 111`; `lib/services/notification-events.ts:627`; `components/login-form.tsx:136, 153, 176`; `app/register/page.tsx:170, 188`; all legal pages; `components/whatsapp-inbox-view.tsx:581, 613, 627`; homepage `components/homepage/header.tsx:35` (`/logo.png`), `brands-section.tsx:32-35` (Zoel India + logo), `footer.tsx:52`, `pricing-section.tsx`.
- Assets: `public/logo.png`, `public/zoel-logo.png`, partner logos (`hikvision.png`, `dahua.jpg`, `cp.jpg`, `prama.jpg`), placeholders.
- Flutter: `main.dart:34`, `auth/login_screen.dart:114, 165`, `dashboard/shared/delete_account_sheet.dart:39, 54-55`, `profile_screen.dart:107`, `dashboard/firm/tabs/dashboard_tab.dart:61`, `dashboard/master_admin/tabs/organizations_tab.dart:150`, `public/register_screen.dart:154, 254`, `dashboard/shared/whatsapp_sheet.dart:54, 64`, `assets/images/sc_mark.png`; colours in `theme/app_theme.dart`.
- WhatsApp template names are fixed in code (ARCHITECTURE.md section 8) and are approved on the Founder's WABA; a firm with its own WABA must create identically named, approved templates.
- Document number formats: RMA `YYYY-XXXXXX` (also hard-wired in the Flutter scanner, `widgets/scan_screen.dart`), `OS-YYYY-nnnn`, `BT-YYYY-nnnn`, challan and bill prefixes in their services.
- Firm identity printed on PDFs comes from the `firms` document (already per firm).

### C3. Env vars and secrets a standalone install must configure

| Variable | Required for | Secret |
|---|---|---|
| `MONGODB_URI`, `MONGODB_DB` | everything (throws at import) | URI contains credentials |
| `MONGODB_TALLY_URI`, `MONGODB_TALLY_DB` | tally-billing routes (throw at import) | URI credentials |
| `JWT_SECRET_KEY` | auth | yes |
| `CRON_SECRET` | cron route | yes |
| `CLIENT_IP_HEADER` | rate limits behind a proxy | no |
| `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_USE_SSL` (inverted, see C1), `MINIO_PUBLIC_URL` | uploads and PDFs | no |
| `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` | uploads and PDFs (throw at import, so most RMA/on-site routes fail without them) | yes |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | all WhatsApp incl. OTP login, forgot password, customer sign-up | token yes |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | inbox templates | no |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | webhook | yes |
| `WHATSAPP_API_VERSION`, `WHATSAPP_GRAPH_BASE_URL`, `WHATSAPP_REDACTED_TEMPLATES` | optional | no |
| `CHATMITRA_AUTH_TOKEN`, `CHATMITRA_*_TEMPLATE` | only if provider = chatmitra | token yes |
| `SERIAL_ANCHOR_MODE` | serial-anchors default | no |
| `NODE_ENV` | cookie `secure` flag | no |
| `TALLY_API_URL`, `TALLY_COMPANY_NAME` | unused code | no |

Not configurable today but needed for a standalone install: public app URL (track links, webhook help text), storage public URL used consistently, bucket name, brand name / support email / address / logo, and a way to create the first `masterAdmin` (no seed script exists; it was created directly in the DB).

---

## D. Technical notes for modularization (not a design)

**Natural seams**
- `withAuth` (`lib/handlers/api-handler.ts`) already loads the user from the DB on every request and has an empty subscription slot at line 100. Adding a module key argument beside the existing permission argument would gate most routes centrally. Route-to-module mapping is mostly by folder (section E), so a prefix table is feasible, with exceptions where one folder serves several modules (`firm-admin/*`, `on-site/*`, `employee/service-requests` used by challans/stock flows).
- The 9 employee permission keys already match module boundaries; a firm-level "enabled modules" list could intersect with the user's permissions in `hasModuleAccess` (web) and `UserSession.hasModuleAccess` (Flutter `core/api_client.dart:496`), so existing tab gating starts working for firm-level switches almost for free on employee screens. Firm-admin screens (web and Flutter admin shell) have no gating at all today and need it added.
- `/api/firms/[id]` + `getFirmDetails` is already fetched by both clients at startup (`firm_data.dart`, both dashboards): the obvious place to return enabled modules and limits.
- In-app notifications all go through `notification-events.ts`; WhatsApp sends are concentrated in `whatsapp-utils.ts`, `serviceRequest.service.ts`, `onSiteRequest.service.ts`, `directStockBill.service.ts`.

**Risks and surprises**
1. Cross-module writes inside services (replacement stock from RMA/on-site/DOA/transfers; challans writing RMA statuses; on-site restocking branch stock). Switching off a "provider" module (replacement-stock, branch-stock) without turning off its consumers leaves dead-end flows. Plans need dependency rules, not independent checkboxes.
2. Firm scoping and checks are ad hoc in ~53 routes and large services (`serviceRequest.service.ts` 2,561 lines, `transportChallan.service.ts` 1,886, `onSiteRequest.service.ts` 1,767, `serialAnchor.service.ts` 1,429). Gating at route level is cheap; gating side effects inside services (notifications, stock moves) is where the work is.
3. No CI, TypeScript errors ignored at build, many lint errors; only the vitest suite (needs a replica set) protects these flows.
4. Single-firm mode touches hosting assumptions baked into code: storage host, inverted SSL flag, mobile base URL lock, track URL, WhatsApp WABA ownership, master override, login-time subscription lock, cron.
5. Client-only features (Excel exports) and data already in the client cannot be truly enforced server-side.
6. "Compiled package without source" for a Next.js app still ships readable server JavaScript; license enforcement must assume the bundle can be read (design phase).
7. Existing data: firms have no feature fields beyond the three switches; defaults for existing paying firms must reproduce today's behaviour (all modules on, WhatsApp as currently set).

**Rough size (for planning only)**
- Central gate in `withAuth` + route-to-module table + `/api/firms/[id]` exposure: small to medium (backend).
- Web tab/menu gating in 7 dashboards and shared views: medium (frontend).
- Flutter shell/More/menu gating + firm feature fetch: medium (mobile).
- Service-level side-effect gating (notifications, WhatsApp, stock cross-writes): medium to large.
- Replacing tier checks with plan limits, fixing the inconsistencies in A: small to medium.
- Single-firm mode (hide platform modules, configurable hosts/branding, server discovery in the app, license check): large, design-dependent.

---

## E. Coverage checklist

### E1. Every `app/api/` folder

Intermediate folders without a `route.ts` are covered by their children.

| Folder(s) | Module |
|---|---|
| `auth`, `auth/login`, `auth/logout`, `auth/login-otp`, `auth/login-otp/send`, `auth/login-otp/verify`, `auth/forgot-password`, `auth/forgot-password/lookup`, `auth/forgot-password/send-otp`, `auth/forgot-password/reset`, `auth/send-otp` | core-auth (send-otp also customer-portal) |
| `auth/register` | core-auth, platform-signups, customer-portal, platform-firm-management (privileged) |
| `cron`, `cron/reset-monthly-counts` | subscription-billing |
| `customer`, `customer/service-requests` | customer-portal |
| `customer/pre-service-requests` | pre-service-requests, customer-portal |
| `employee`, `employee/service-requests`, `employee/service-requests/[id]`, `[id]/batch-status-update`, `[id]/items`, `[id]/items/[serialNumber]`, `[id]/items/[serialNumber]/status`, `[id]/payment`, `[id]/resend-notification`, `[id]/send-otp`, `[id]/status`, `[id]/status/[statusUpdateId]`, `employee/service-requests/bulk-update-pdfs` | service-requests (resend/send-otp also whatsapp-notifications) |
| `firm-admin` | (parent) |
| `firm-admin/companies`, `companies/[id]` | companies |
| `firm-admin/companies/[id]/common-details` | companies, service-requests |
| `firm-admin/contacts` | contacts |
| `firm-admin/deleted-logs`, `deleted-logs/[id]` | deleted-logs |
| `firm-admin/direct-stock-bills`, `direct-stock-bills/[id]` | direct-stock-bills |
| `firm-admin/employees`, `employees/[id]`, `employees/[id]/password`, `employees/[id]/status` | employees |
| `firm-admin/engineers`, `engineers/[id]`, `engineers/[id]/status` | engineers |
| `firm-admin/notifications` | core-notifications |
| `firm-admin/pre-service-requests`, `pre-service-requests/[code]` | pre-service-requests |
| `firm-admin/products`, `products/[id]` | products |
| `firm-admin/products-with-company` | products, companies, service-requests |
| `firm-admin/replacement-stock`, `replacement-stock/[id]` | replacement-stock |
| `firm-admin/reports` | (parent) |
| `firm-admin/reports/collections` | collections-report |
| `firm-admin/reports/daily` | daily-report |
| `firm-admin/serial-anchors`, `serial-anchors/correct`, `serial-anchors/exceptions`, `serial-anchors/grandfathered`, `serial-anchors/grandfathered/review`, `serial-anchors/placeholders` | serial-anchors |
| `firm-admin/service-contacts` | transport-challans |
| `firm-admin/service-requests`, `service-requests/[id]`, `service-requests/replacement-lineage` | service-requests |
| `firm-admin/service-requests/installation-lineage` | service-requests, installation |
| `firm-admin/transactions` | subscription-billing |
| `firm-admin/transport-challans`, `[id]`, `[id]/regenerate-pdf`, `[id]/status`, `receive`, `reverse-receive`, `stock` | transport-challans |
| `firms`, `firms/[id]` | core-auth (firm details), platform-firm-management |
| `installation`, `installation/requests`, `requests/[id]`, `[id]/assign`, `[id]/bill`, `[id]/complete`, `[id]/items`, `[id]/payment`, `[id]/status` | installation |
| `master-admin` | (parent) |
| `master-admin/admins`, `admins/[id]`, `admins/[id]/password`, `admins/[id]/status` | platform-firm-management |
| `master-admin/approve-registration`, `pending-registrations`, `pending-registrations/[userId]` | platform-signups |
| `master-admin/customers`, `customers/[id]`, `customers/[id]/password`, `customers/[id]/status` | platform-firm-management, customer-portal |
| `master-admin/firms`, `firms/[id]` | platform-firm-management |
| `master-admin/firms/[id]/subscription`, `master-admin/transactions`, `master-admin/notifications` | subscription-billing |
| `master-admin/inquiries` | public-site |
| `master-admin/service-centers` | platform-firm-management, service-center-portal |
| `master-admin/settings`, `master-admin/settings/whatsapp` | whatsapp-inbox (global provider) |
| `master-admin/tally-collections` | tally-billing |
| `master-admin/users`, `users/[id]`, `users/[id]/password` | platform-firm-management |
| `master-admin/whatsapp`, `whatsapp/conversations`, `conversations/[waId]`, `whatsapp/directory`, `whatsapp/media`, `media/[mediaId]`, `whatsapp/send-template`, `whatsapp/send-text`, `whatsapp/templates`, `whatsapp/webhook-health` | whatsapp-inbox |
| `notifications`, `notifications/[id]`, `[id]/read`, `read-all`, `unread-count` | core-notifications |
| `on-site` | (parent) |
| `on-site/branch-stock`, `branch-stock/movements`, `branch-stock/parts`, `parts/[id]`, `parts/[id]/adjust`, `branch-stock/units`, `units/[id]` | branch-stock |
| `on-site/branches`, `branches/[id]`, `branches/options` | on-site-branches |
| `on-site/requests`, `requests/[id]`, `[id]/assign`, `[id]/check-in`, `[id]/close`, `[id]/closed-correction`, `[id]/otp`, `[id]/resend-notification`, `[id]/status`, `requests/duplicates`, `requests/options`, `on-site/serial-history` | on-site |
| `on-site/requests/[id]/branch` | on-site-branches |
| `on-site/requests/[id]/doa`, `doa/[doaId]`, `doa/[doaId]/approve`, `doa/[doaId]/cancel`, `doa/[doaId]/reject`, `doa/stock-options` | on-site-doa |
| `on-site/requests/[id]/part-requests`, `part-requests/[partId]`, `[partId]/cancel`, `[partId]/dispatch`, `[partId]/quote`, `[partId]/received`, `[partId]/stock-options`, `[id]/warranty`, `warranty/override` | on-site-parts |
| `on-site/transfers`, `transfers/[id]`, `[id]/cancel`, `[id]/receive`, `transfers/firm-stock` | branch-transfers |
| `profile`, `profile/delete-account`, `profile/phone-otp`, `profile/update` | core-auth |
| `public` | (parent) |
| `public/firms` | pre-service-requests (multi-firm, B3) |
| `public/inquiries` | public-site |
| `public/service-requests` | customer-portal |
| `public/service-requests/[rma]` | public-tracking |
| `serial-anchors` | serial-anchors |
| `service-center`, `service-center/challans`, `find-by-serial`, `requests`, `requests/[id]`, `requests/[id]/items`, `items/[serialNumber]`, `items/[serialNumber]/accept`, `items/[serialNumber]/status` | service-center-portal |
| `stock` | stock |
| `tally`, `tally/billing-data` | tally-billing |
| `upload` | core-uploads |
| `whatsapp`, `whatsapp/webhook` | whatsapp-inbox (and delivery status of whatsapp-notifications) |

### E2. Every web dashboard tab (`components/dashboards/*.tsx`)

| Dashboard | Tab / section (trigger line) | Module |
|---|---|---|
| firm-admin | Service Requests `:625` | service-requests |
| firm-admin | On-Site Service `:626` (sub: Active Tasks, Today's Schedule `:714-715` on-site; Manage Engineers `:716` engineers; Service Centers `:717` on-site-branches; Transfers `:718` branch-transfers) | on-site family |
| firm-admin | Installation `:627` | installation |
| firm-admin | Stock `:628` | stock, replacement-stock, direct-stock-bills |
| firm-admin | Transport Challans `:629` | transport-challans |
| firm-admin | Billing & History `:630` | subscription-billing |
| firm-admin | Collections `:631` | collections-report |
| firm-admin | Employees `:632` | employees |
| firm-admin | Contacts `:633` | contacts |
| firm-admin | Products `:634` | products |
| firm-admin | Companies `:635` | companies |
| firm-admin | Tally Billing `:636` | tally-billing |
| firm-admin | Deletion Log `:637` | deleted-logs |
| firm-admin | Header: Daily report `:569`, Export `:667`, notifications bell, Settings (profile modal incl. Serial Numbers tab), grace banner `:535`, KPI cards `:617-619` | daily-report, data-exports, core-notifications, core-auth / serial-anchors, subscription-billing |
| employee | Service Requests `:528`, On-Site Service `:529` (sub `:616-619`: Active Tasks, Today's Schedule, Service Centers, Transfers), Installation `:530`, Contacts `:531`, Products `:532`, Companies `:533`, Stock `:534`, Tally Billing `:535`, Transport Challans `:536`; Export `:569` | same as firm-admin rows; data-exports |
| branch | Tickets `:327`, Today's Schedule `:328` (on-site), Engineers `:329` (engineers), Stock `:330` (branch-stock), Transfers `:331` (branch-transfers) | on-site-branches family |
| engineer | My Visits `:158` (on-site; create gated by `on-site-create :26`), My Installations `:331` | on-site, installation |
| master-admin | Pending Sign-ups `:232` | platform-signups |
| master-admin | Inquiries `:233` | public-site |
| master-admin | Firms `:234` | platform-firm-management, subscription-billing |
| master-admin | Service Centers `:235` | platform-firm-management, service-center-portal |
| master-admin | Firm Admins `:236` | platform-firm-management |
| master-admin | Customers `:237` | platform-firm-management, customer-portal |
| master-admin | WhatsApp `:238`; header WhatsApp settings `:204`, Reset Password `:200` | whatsapp-inbox; platform-firm-management |
| service-center | Accept Product `:208`, Accepted Products `:209`, Challans Received `:210` | service-center-portal |
| customer | Pre-service codes `:198`, Active Service Requests `:224` | pre-service-requests, customer-portal |

### E3. Every top-level Flutter screen (`smart_care_flutter/lib/`)

| Screen / file | Module |
|---|---|
| `main.dart`, `dashboard/dashboard_shell.dart`, `dashboard/coming_soon_screen.dart` | core |
| `auth/login_screen.dart`, `auth/otp_login_screen.dart`, `auth/forgot_password_screen.dart` | core-auth (login also subscription-billing grace notice) |
| `public/register_screen.dart` | platform-signups, customer-portal, public-site |
| `public/track_screen.dart` | public-tracking |
| `dashboard/firm/firm_shell.dart` tabs: Dash/Today (`dashboard_tab.dart`), RMAs (`requests_tab.dart`), Team (`employees_tab.dart`), Billing (`transactions_tab.dart`), Stock (`stock_tab.dart`), Challans (`challans_tab.dart`), More (`more_screen.dart`) | service-requests; service-requests; employees + engineers; subscription-billing; stock / replacement-stock / direct-stock-bills; transport-challans; (menu) |
| `more_screen.dart` rows: Alerts `:51`, On-site `:59`, Service center stock `:63`, Center transfers `:65`, Installation `:70`, Contacts `:74`, Products `:78`, Companies `:82`, Transport challans `:87`, Tally `:91`, Deletion log `:95`, Offline queue `:98`, Profile `:105` | core-notifications, on-site, branch-stock, branch-transfers, installation, contacts, products, companies, transport-challans, tally-billing, deleted-logs, core, core-auth |
| `dashboard/firm/request_wizard_screen.dart`, `request_detail_screen.dart`, `sheets/status_update_sheet.dart`, `sheets/edit_status_update_sheet.dart`, `sheets/otp_close_sheet.dart` | service-requests |
| `dashboard/firm/report_sheets.dart` | collections-report, daily-report |
| `dashboard/firm/create_challan_screen.dart`, `receive_challan_screen.dart`, `received_history_screen.dart`, `challan_details.dart`, `mark_sent_sheet.dart`, `logistics_panel.dart` | transport-challans |
| `dashboard/firm/installations_tab.dart`, `installation_detail_screen.dart` | installation |
| `dashboard/firm/tabs/onsite_tab.dart` | on-site |
| `dashboard/firm/tabs/contacts_tab.dart`, `products_tab.dart`, `companies_tab.dart`, `tally_tab.dart`, `deleted_tab.dart`, `deleted_request_detail_screen.dart` | contacts, products, companies, tally-billing, deleted-logs |
| `dashboard/firm/firm_alerts.dart`, `firm_data.dart` | core-notifications, core |
| `dashboard/branch/branch_shell.dart` tabs: Today (`branch_home_tab.dart`), Tickets (`onsite_tab.dart`), Team, Stock (`branch_stock_screen.dart`), More (Alerts, Transfers `branch_transfers_screen.dart`, Offline queue, Profile) | on-site-branches, on-site, engineers, branch-stock, branch-transfers |
| `dashboard/engineer/engineer_home.dart` (Jobs, Alerts, Profile) | on-site, installation |
| `dashboard/customer/customer_home.dart` (Home, My repairs, Pre-RMA, Alerts, Profile), `new_prerma_screen.dart`, `customer_profile_tab.dart` | customer-portal, pre-service-requests |
| `dashboard/service_center/service_center_home.dart` (Queue, By serial, Challans, Alerts, Profile) | service-center-portal |
| `dashboard/master_admin/master_admin_shell.dart` (Inquiries, Firms, Centres, People, Profile), `tabs/inquiries_tab.dart`, `tabs/organizations_tab.dart`, `tabs/users_tab.dart`, `tabs/profile_tab.dart`, `approve_registration_sheet.dart`, `reset_password_sheet.dart`, `subscription_sheets.dart`, `master_admin_data.dart` | public-site, platform-firm-management, platform-signups, subscription-billing, tally-billing (collections picker) |
| `dashboard/shared/onsite_ticket_form_screen.dart`, `onsite_detail_screen.dart`, `onsite_check_in_screen.dart`, `onsite_close_screen.dart`, `photo_field.dart`, `serial_history_panel.dart` | on-site |
| `dashboard/shared/onsite_warranty_screen.dart`, `onsite_part_request_screen.dart`, `onsite_parts_cards.dart`, `issue_from_stock_sheet.dart` | on-site-parts (+ branch-stock) |
| `dashboard/shared/onsite_doa_card.dart`, `onsite_doa_request_screen.dart` | on-site-doa |
| `dashboard/shared/serial_anchor_note.dart` | serial-anchors |
| `dashboard/shared/whatsapp_sheet.dart` | whatsapp-notifications |
| `dashboard/shared/service_timeline.dart` | service-requests |
| `dashboard/shared/alerts_screen.dart` | core-notifications |
| `dashboard/shared/profile_screen.dart`, `edit_profile_sheet.dart`, `delete_account_sheet.dart`, `sign_out.dart`, `error_retry.dart` | core-auth |
| `dashboard/shared/offline_queue_screen.dart` | core (offline queue) |
| `widgets/scan_screen.dart`, `gallery_scan.dart`, `pdf_viewer_screen.dart` | core (used by service-requests, transport-challans, tally, stock, service-center, customer, tracking) |
