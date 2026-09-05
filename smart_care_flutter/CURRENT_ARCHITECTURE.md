# SmartCare Flutter — Current Architecture Map

Read-only research doc. Purpose: let another engineer rebuild the UI with a different
design system while reusing/adapting the existing API-calling logic, without re-reading
all ~11,700 lines of `lib/`.

Backend: Next.js API at `https://smarttcare.com` (default `ApiClient.baseUrl`), source at
`/Users/anshpratapsingh/Desktop/service-tracker/app/api/` (covered by a separate research pass).

**Codebase shape**: this is a single-library Flutter app. `lib/main.dart` is the only real
"file" from Dart's point of view — every other file under `lib/` is stitched in via
`part of '../main.dart'` / `part 'x.dart'` directives (see the `part` list at the top of
`main.dart`). There is no barrel of separate libraries, no code-generation, no state
management package (no provider/riverpod/bloc/get_it) and no router package — navigation is
plain `Navigator.push(MaterialPageRoute(...))` (via the `push()` helper in
`lib/core/helpers.dart`), and state is plain `StatefulWidget` + `setState`.

Dependencies (`pubspec.yaml`): `http`, `image_picker`, `shared_preferences`, `url_launcher`,
`cupertino_icons`. That's the entire runtime dependency surface.

---

## 1. App shell & navigation

- Entry point: `lib/main.dart` → `main()` → `runApp(SmartCareApp())`.
- `SmartCareApp` (`StatefulWidget`) owns the single long-lived `ApiClient api` instance and
  a nullable `UserSession? session`, both created/held in `_SmartCareAppState`. These are
  threaded down as constructor params to every screen — there is no `InheritedWidget`,
  `Provider`, or singleton/service-locator; `api` and `session` are passed explicitly through
  every constructor all the way down the tree.
- On `initState`, `_restore()` reads persisted session from `SessionStore.load()`
  (`lib/core/api_client.dart`) and sets `api.baseUrl`/`api.token`/`session` before first
  frame (with a loading spinner shown meanwhile via `loading` bool).
- `MaterialApp.home` is a ternary:
  - `loading == true` → `CircularProgressIndicator`
  - `session == null` → `LoginScreen(api: api, onLoggedIn: _saveSession)`
  - else → `DashboardScreen(api: api, session: session!, onLogout: _logout)`
  - This means **the entire app re-mounts at the `MaterialApp.home` level** on login/logout —
    there's no persistent navigator/tab state across auth transitions.
- Single global dark theme defined inline in `SmartCareApp.build` (`ThemeData` with
  `useMaterial3: true`, `brightness: dark`). Global color constants (module-level, in
  `main.dart`): `bg = 0xFF111827`, `panel = 0xFF1F2937`, `panelSoft = 0xFF263244`,
  `border = 0xFF374151`, `red = 0xFFDC2626` (primary/brand accent), secondary blue
  `0xFF2563EB`. These four constants are referenced throughout every dashboard file directly
  (not via `Theme.of(context)`), so a redesign needs to either keep these names or do a
  global find/replace.
- **Role → dashboard dispatch**: `DashboardScreen` (`lib/dashboard/dashboard_screen.dart`) is
  a thin `StatefulWidget` whose `build()` does a sequence of `if (session.role == '...')
  return SomeDashboardScreen(...)` checks, in this order:
  `masterAdmin` → `MasterAdminDashboardScreen`, `firmAdmin` → `FirmAdminDashboardScreen`,
  `employee` → `EmployeeDashboardScreen`, `engineer` → `EngineerDashboardScreen`,
  `customer` → `CustomerDashboardScreen`, `service-center` → `ServiceCenterDashboardScreen`.
  Exact role strings, verbatim from the API's JSON: `masterAdmin`, `firmAdmin`, `employee`,
  `engineer`, `customer`, `service-center` (note the hyphen only on this last one).
- **Dead/fallback branch**: if none of those six `if`s match, `DashboardScreen.build()` falls
  through to a *generic* module-catalog-driven UI (`modulesFor(session)` +
  `NavigationRail`/`NavigationBar` + `ModulePage`, see §4). Because all six known roles are
  already handled above with early `return`s, **this fallback branch is unreachable in
  practice** unless the backend ever returns a role string outside that set of six. See §6.
- Each per-role dashboard manages its own internal navigation style independently — there is
  no shared "app shell" widget/tab bar shared across roles (see §3 for what each role uses:
  `TabController`/`TabBar` for firmAdmin/employee/service-center, a flat `ListView` for
  customer/engineer, and `NavigationRail`/`NavigationBar` only in the unreachable generic
  fallback).
- `TrackScreen` (public RMA tracking) is reachable two ways: from the login screen (button)
  and from the top app bar of the generic dashboard fallback — pushed via
  `Navigator.push`, not part of the authenticated flow's data.

---

## 2. Auth & session

All auth logic lives in `lib/auth/login_screen.dart` (`LoginScreen`, 559 lines) plus
`SessionStore`/`ApiClient`/`UserSession` in `lib/core/api_client.dart`.

### Session persistence
- `SessionStore` (static methods) wraps `shared_preferences` with 3 keys:
  `auth_token`, `user_data` (JSON-encoded user map), `api_base_url`.
- `SessionStore.save({token, user, baseUrl})` — called from `SmartCareApp._saveSession`
  after every successful login.
- `SessionStore.load()` — called once on app start (`_restore()`), returns a Dart record
  `({String? token, Map<String,dynamic>? user, String? baseUrl})`.
- `SessionStore.clear()` — removes token + user keys (does **not** clear `api_base_url`,
  so a custom base URL persists across logout — flagged in §6).
- `UserSession.fromJson(Map)` parses the `user` object returned by the backend into a typed
  object: `id`, `name`, `role`, `email`, `phone`, `firmId`, `firmName`, `masterOverride`
  (bool), `impersonatedByName` (from nested `impersonatedBy.name`), `isGracePeriod` (bool),
  `gracePeriodEndDate`.

### Login flow (`POST /api/auth/login`)
1. User enters `identifier` (username, phone, or email — same field) + `password`, and can
   expand an "API server" section to override `baseUrl` (defaults to
   `https://smarttcare.com`, only intended for local testing).
2. `POST /api/auth/login` with `{identifier, password}` (+ `selectedUserId` if re-submitting
   after a multi-account pick).
3. Response branches on `data['action']`:
   - `'select_user'` → sets `choices = data['choices']` (list of `{id, name, email,
     firmName, ...}`), and the screen swaps to an account-picker UI (`ListTile` per choice);
     tapping one re-calls `_login(selectedUserId: id)`.
   - otherwise → `onLoggedIn(data['token'], data['user'])` is invoked (bubbles up to
     `SmartCareApp._saveSession`), which persists session and swaps `MaterialApp.home` to
     the dashboard.
4. Post-login snackbars: if `user.masterOverride == true`, shows "Logged in with master
   override (`impersonatedBy.name`)"; if `user.isGracePeriod == true`, shows a grace-period
   warning (both are just informational toasts, not blocking).

### Forgot password flow (multi-step, all client state in `LoginScreen`)
State machine via `forgotStep` string: `identifier → select → otp → success`.
1. **identifier**: user enters phone/email → `POST /api/auth/forgot-password/lookup`
   `{identifier}`.
   - `action == 'select_user'` → step becomes `select` with `choices`.
   - `action == 'single_user'` → immediately calls `_sendForgotOtp(user)`.
2. **select** (only if multiple accounts share the identifier): user taps one of
   `forgotChoices` → `_sendForgotOtp(user)`.
3. `_sendForgotOtp(user)` → `POST /api/auth/forgot-password/send-otp`
   `{identifier, selectedUserId}` → response gives `maskedPhone` (WhatsApp OTP display) and
   moves to step `otp`. (Can also itself return `action: 'select_user'` again — handled the
   same way.)
4. **otp**: user enters OTP + new password + confirm password (client validates match and
   min length 6) → `POST /api/auth/forgot-password/reset`
   `{selectedUserId, phone, otp, newPassword}` → step `success`. "Resend OTP" re-calls
   `_sendForgotOtp`.
5. **success**: confirmation screen, "Back to Sign In" clears the password field and resets
   the whole forgot-password state.

### Multi-account picker
Used in **two independent places** with near-duplicate UI (`choices` on the login form,
`forgotChoices` on the forgot-password form) — both driven by the same backend contract:
`{action: 'select_user', choices: [{id, name, email, firmName, role?}, ...]}`. This is a
generic "same login identifier maps to multiple user accounts" resolver (e.g. one phone
number used for both a customer account and a firmAdmin account). Worth preserving as a
single reusable "account picker" pattern in the rebuild instead of two copies.

### Public (unauthenticated) flows

#### `lib/public/register_screen.dart` — `RegisterScreen`
- `SegmentedButton` toggles `role` between `customer`, `firmAdmin` (labeled "Distributor"),
  `service-center` (labeled "Service Center").
- **Customer path** (`role == 'customer'`): name, email, phone, password, OTP.
  - "Verify" button → `POST /api/auth/send-otp` `{phone}` (WhatsApp OTP), locks the phone
    field and reveals an OTP text field.
  - Submit → `POST /api/auth/register` `{role, name, email, phone, password, otp}`. Directly
    creates the account (no admin approval step) — success pops the screen back to login.
- **Distributor / Service Center path**: firmName/serviceCenterName, address, website,
  adminName, adminEmail, adminPhone.
  - Submit → `POST /api/public/inquiries` `{type: 'registration_request', role, name:
    adminName, email: adminEmail, phone: adminPhone, adminName, adminEmail, adminPhone,
    firmName, address, website}`. This does **not** create an account — it creates a
    pending inquiry that a masterAdmin must review/approve (see the Inquiries module,
    `POST /api/master-admin/approve-registration`, in §4/§3-masterAdmin).
- Note: field labels are duplicated with slightly different semantics (`name`/`adminName`
  are sent as the same value for the non-customer path) — see §6.

#### `lib/public/track_screen.dart` — `TrackScreen`
- Single text field for an RMA code → `GET /api/public/service-requests/{rmaCode}`
  (URL-encoded).
- Renders `result['rmaCode']`, `firmInfo.name`, and a `ServiceTimeline` (also defined in this
  file) — a 5-step visual stepper across statuses `in_for_service → gone_for_service →
  in_house_repair → back_from_service → closed`, or a single "Request Rejected"/"Replacement
  Issued" chip for the terminal statuses `rejected_for_service` / `same_day_replacement`.
  `ServiceTimeline` is reused by `CustomerDashboardScreen` for the same purpose — worth
  keeping as one shared component.
- No auth required; reachable from the login screen and from inside the (unreachable)
  generic dashboard's app bar.

---

## 3. Per-role dashboard inventory

Role strings (verbatim, from `UserSession.role`): `customer`, `employee`, `engineer`,
`firmAdmin`, `masterAdmin`, `service-center`. Dispatch happens in
`lib/dashboard/dashboard_screen.dart` (§1). `employee` and `firmAdmin` share **one** screen
class (`FirmAdminDashboardScreen`, `employeeMode: bool`), documented together below.

### Shared form: `ProductRequestDialog` (`lib/forms/product_request_dialog.dart`, 884 lines)

Used by both the customer's Pre-RMA flow and the firmAdmin/employee Service Request
create/edit flow (and, structurally, by the generic `ModulePage` — see §4 — whenever a
module's `createFields` includes a `servicedProducts` key). One modal builds the entire
nested "products → serial-numbered items" payload for both request types.

- **Constructor**: `(api, module, session, initialItem?)`. Mode (`isServiceRequest` /
  `isPreRma`) is decided purely by **string-equality on `module.title`**
  (`'Service Requests'` vs `'Pre-RMA Requests'`) — fragile: renaming a catalog module's
  title silently breaks the dialog (no error, it just renders neither contact/firm picker
  nor bill fields). `widget.session` is stored but **never actually read** in this file
  (dead parameter).
- **Callers**: `module_page.dart._openForm()` (generic path, used for
  `serviceRequestsModule`'s and `preRmaModule`'s create/edit), plus two direct call sites:
  `customer_dashboard.dart._createPreRma()` and `firm_admin_dashboard.dart`'s
  `_createServiceRequest()`/`_editServiceRequest()`. All four callers just take the returned
  `Map<String, dynamic>?` and POST/PUT it — the dialog owns 100% of the form logic.
- **Form shape** (single scrollable form, not a step wizard):
  - Service-Request mode only: Pre-RMA-code import row (text + "Import" button — pulls
    `GET /api/firm-admin/pre-service-requests/{code}` and auto-fills contact + products),
    contact picker (dropdown from a bulk-loaded list, or manual ID field), Bill Reference
    No, Bill Image URL + "Choose Bill Image" (uses `image_picker` gallery →
    `POST /api/upload` multipart, field `file`, form field `type: 'bills'`, response
    `fileUrl` fills the URL field), Overall Service Charge (number).
  - Pre-RMA mode only: firm picker (dropdown or manual ID field).
  - Both modes: repeatable **Serviced Products** list (unlimited, "Add Product"/remove),
    each with a product picker (catalog dropdown or manual name), Model No, Company Name,
    and (only if catalog is unavailable and IDs are required) manual Product ID/Company ID
    fields; each product has a repeatable **Items** list (unlimited serial numbers) with
    Serial Number, Problem Description, Purchase Date (free text, parses `yyyy-MM-dd` or
    `dd/MM/yyyy`/`dd-MM-yyyy`), Service Charge, and an **"In Warranty" chip** that
    auto-computes and *locks* (becomes non-interactive) whenever the selected catalog
    product's `warrantyMonths` + a parseable purchase date make the calculation possible;
    otherwise it's a manually-toggleable chip defaulting to `true`. `quantity` is not a
    separate field — it's derived as `items.length` at submit time.
- **Lookup calls** (silently swallow failures — `catch (_) {}`, no user-facing warning,
  form just degrades to manual-entry mode with plain ID fields):
  `GET /api/firm-admin/contacts`, `GET /api/firm-admin/products` (service-request mode);
  `GET /api/public/firms` (pre-RMA mode). All are one-shot full-list loads, no
  server-side search/typeahead.
- **Submitted body shape** — this is the canonical shape to preserve when rebuilding, since
  `detail_dialogs.dart`'s display code reads it back with these exact keys:
  ```jsonc
  {
    "servicedProducts": [
      {
        "productId": "...",      // service-request mode only
        "productName": "...", "modelNo": "...",
        "companyId": "...",      // service-request mode only
        "companyName": "...", "quantity": 2,
        "items": [
          {"serialNumber": "...", "problemDescription": "...", "purchaseDate": "...",
           "inWarranty": true, "serviceCharge": 0}
        ]
      }
    ],
    // service-request mode adds:
    "contactId": "...", "billReferenceNo": "...", "billImageUrl": null,
    "overallServiceCharge": 0, "preRmaCode": "..." /* only if imported */,
    // pre-RMA mode adds:
    "firmId": "..."
  }
  ```
  Products with no usable data (`hasUsefulData` check: empty name/id and no item serials)
  are silently dropped before submit.
- **Client-side validation**: at least one "useful" product required; `contactId` (service
  request) / `firmId` (pre-RMA) required. **Not** validated: `productId`/`companyId`
  presence when catalog IDs are required (a manually-typed, unmatched product can submit
  with empty IDs), serial-number uniqueness, purchase-date parseability, numeric fields
  (non-numeric silently coerces to `0`). No `serviceType`/category field exists anywhere in
  this form despite `serviceType` being one of `serviceRequestsModule`'s `chipFields` —
  presumably backend-defaulted; confirm before dropping it from a redesign.
- Field-name fallback chains are pervasive and must be preserved exactly (backend returns
  inconsistent shapes across endpoints/versions), e.g. `product['name'] ??
  product['productName']`, `product['modelNo'] ?? product['model']`, `product['companyId']
  ?? valueOf(product,'company._id') ?? valueOf(product,'company.id')`.

---

### customer (`lib/dashboard/customer_dashboard.dart`, `CustomerDashboardScreen`)

- No tabs — single scrollable `ListView`. Data loaded in one `fetchData()` (parallel
  `Future.wait`): `GET /api/public/service-requests?phone={session.phone}` → `requests`,
  `GET /api/customer/pre-service-requests` → `preRequests`. Requires `session.phone`
  non-empty or the fetch is skipped entirely.
- **Displays**: "Pending Check-Ins (Pre-RMA)" section (only if any exist) — one card per
  pre-RMA showing code, firm name, item count + first product, created date, and a static
  "Expires In 5 Days" chip (hardcoded label, not computed from an actual expiry date — see
  §6). "Active Service Requests" section — one card per request (RMA code, first product +
  "+N more", service-center/firm name, created date, and a `ServiceTimeline` stepper — the
  same 5-step widget used by the public `TrackScreen`). Client-side search box filters
  `requests` only (not `preRequests`) by full-JSON substring match.
- **Actions**:
  - FAB "Start New Request" → opens `ProductRequestDialog(module: preRmaModule)` directly
    (not through `ModulePage`) → on success, `POST /api/customer/pre-service-requests`.
  - Settings icon → profile dialog (name/email/phone) → `PUT /api/profile/update`.
  - Refresh icon / pull-to-refresh → re-run `fetchData()`.
  - Logout icon → `widget.onLogout`.
- No sub-navigation into a request detail screen — everything shown is inline on the card
  (the customer role has no equivalent of `ServiceRequestDetailsDialog`).

### engineer (`lib/dashboard/engineer_dashboard.dart`, `EngineerDashboardScreen`)

- No tabs — single scrollable `ListView` ("My Visits" / Field Service Console). Data:
  `GET /api/on-site/requests` → `requests` (all on-site tickets assigned to this engineer;
  filtering by engineer identity is presumably server-side based on the auth token).
- **Stat strip**: Active (status != closed), Working (`work_in_progress`), On Hold
  (`on_hold`) — client-computed counts.
- **Search box**: full-JSON substring match across ticket/customer/phone/address/product/
  issue fields.
- **Per-card fields**: customer name, ticket ID, status chip, scheduled visit date, address
  + pincode, phone, alternate phone, product name/model/serial, problem description,
  escalation flag.
- **Status-driven action set** (`_engineerActions`, buttons change per current `status`):
  - `assigned` → "Start Travel" (`PATCH /api/on-site/requests/{_id}/status`
    `{status:'engineer_en_route', notes}`) + Escalate.
  - `engineer_en_route` → "Start Work" (`PATCH .../status` `{status:'work_in_progress'}`) +
    Escalate.
  - `work_in_progress` → "Hold" (`PATCH .../status` `{status:'on_hold'}`), "Finish" (opens
    close-job dialog), Escalate.
  - `on_hold` → "Resume Work" (`PATCH .../status` `{status:'work_in_progress'}`) + Escalate.
  - any other non-closed status → generic "Update Status" + "Finish" + Escalate.
  - **Escalate** (any status): dialog requires a Reason (validated non-empty) + optional
    Notes → `POST /api/on-site/requests/{_id}/escalate` `{reason, notes}`; response may
    include `escalationCode`, shown in the success snackbar.
  - **Close Job** ("Finish"): dialog with an inline "Send OTP" button
    (`POST /api/on-site/requests/{_id}/otp`, no refresh) plus OTP/Resolution/Charge fields
    → `POST /api/on-site/requests/{_id}/close` `{otp, resolution, charge}`.
  - Actions are hidden entirely once `status == 'closed'` or `escalatedToRma != null`.
- No settings/profile dialog and no notifications bell on this screen (only refresh +
  logout in the app bar) — asymmetric with every other role's dashboard, worth confirming
  intentional.
- Uses a different background color (`0xFF030712`) than the shared `bg` constant
  (`0xFF111827`) used everywhere else — minor visual inconsistency to flag for the redesign.

### service-center (`lib/dashboard/service_center_dashboard.dart`, `ServiceCenterDashboardScreen`)

- 2-tab `TabBar`: **Accept Product**, **Accepted Products**.
- **Accept Product tab**: serial-number search field →
  `GET /api/service-center/find-by-serial?serialNumber={serial}` → shows the matched
  request's RMA code, product names, serial, problem description, and an "Accept This
  Product" button (hidden/replaced with an "Already Accepted" chip if
  `item.acceptedByServiceCenterId` is already set) →
  `PUT /api/service-center/requests/{id}/items/{serialNumber}/accept` (note: `PUT`, not the
  catalog's documented `POST` for the same logical action — see §6) → on success, switches
  to the Accepted tab and refetches it.
- **Accepted Products tab**: `GET /api/service-center/requests` → `accepted`; UI flattens
  every `servicedProducts[].items[]` across every accepted request into one flat card list
  (client-side join, not a separate endpoint). Each card shows RMA code, product name +
  model, serial, problem description, and a status chip derived from the **last** entry in
  `serviceCenterStatusUpdates` (or "Accepted" if none yet). "Update Status" button opens a
  dialog: status dropdown (`accepted`, `in_repair`, `repaired`, `unrepairable`,
  `ready_to_dispatch` — a **different, shorter status vocabulary** than the RMA-level
  `status` enum used elsewhere in the app) + Details text →
  `PATCH /api/service-center/requests/{id}/items/{serialNumber}/status`
  `{status, details}`.
- Settings icon → profile dialog (name/email/phone) → `PUT /api/profile/update`. Refresh +
  logout icons also present.
- No sub-navigation beyond the two tabs; no detail dialog equivalent to
  `ServiceRequestDetailsDialog`.

### employee & firmAdmin (`lib/dashboard/firm_admin_dashboard.dart`, `FirmAdminDashboardScreen`, 2281 lines — one class, `employeeMode: bool` toggle; `EmployeeDashboardScreen` is a 24-line wrapper that just renders this with `employeeMode: true`)

**Tabs differ by mode** (`tabCount = employeeMode ? 8 : 11`) — order and membership both
differ, must be preserved exactly:

| # | firmAdmin tab | # | employee tab |
|---|---|---|---|
| 0 | Requests | 0 | Requests |
| 1 | On-Site | 1 | On-Site |
| 2 | Stock | 2 | Contacts |
| 3 | Challans | 3 | Products |
| 4 | Billing | 4 | Companies |
| 5 | Employees | 5 | Stock |
| 6 | Contacts | 6 | Tally |
| 7 | Products | 7 | Challans |
| 8 | Companies | — | — |
| 9 | Tally | — | — |
| 10 | Deleted | — | — |

Employee mode entirely omits **Billing**, **Employees**, **Deletion Log** tabs.

**`fetchAll()`** — parallel `Future.wait` (results consumed by a **positional `index++`
counter**, order-sensitive/fragile — flagged in §6):
`GET /api/firm-admin/employees`→`employees` (skipped, `[]`, in employeeMode) ·
`GET /api/firm-admin/engineers`→`engineers` ·
`GET /api/on-site/requests`→`onSiteRequests` ·
`GET /api/firm-admin/products`→`products` ·
`GET /api/firm-admin/companies`→`companies` ·
`GET /api/firm-admin/contacts`→`contacts` ·
`GET /api/employee/service-requests`→`serviceRequests` (sorted desc by `updatedAt`) ·
`GET /api/firm-admin/deleted-logs`→`deletionLogs` (skipped in employeeMode) ·
`GET /api/firm-admin/transactions`→`transactions` (skipped in employeeMode) ·
`GET /api/firm-admin/notifications`→`notifications` (skipped in employeeMode) ·
`GET /api/firms/{firmId}`→`firm` (both modes, if `session.firmId != null`).
Generic `_send(method, path, {body, success, refresh=true})` mutation helper — refetches
**all** of the above after essentially every mutation.

**Stat strip** (both modes, always visible): Service Requests count, Open RMAs (status not
in `{closed, rejected_for_service, same_day_replacement}`), On-Site Jobs count, Employees
count (**always 0 in employeeMode since the Employees tab/data doesn't exist there** — a
dead/misleading tile, see §6), Products count, Contacts count. `SessionBanners` widget
(from `detail_dialogs.dart`) renders above the stat strip: amber banner if
`session.masterOverride` (master-override login active / by whom), red banner if
`session.isGracePeriod` (subscription grace period active / end date) — this is the only
place these two `UserSession` flags are surfaced in the UI.

#### Tab-by-tab

- **Requests** (both modes) — filter: status dropdown (`all, in_for_service,
  gone_for_service, in_house_repair, back_from_service, same_day_replacement,
  rejected_for_service, closed`) + free-text over full JSON. Toolbar: **Collections**
  (`_collectionsReportDialog` → `CollectionsReportDialog`, `GET
  /api/firm-admin/reports/collections`, shows totals + "By Customer" + payment ledger),
  **Today's Report** (`_dailyReportDialog` → `DailyReportDialog`, `GET
  /api/firm-admin/reports/daily`, shows new-RMA count/list + status-update count/list),
  **Export** (`_exportServices` — builds a CSV **string** shown as `SelectableText` in a
  dialog; **not a real file download**, see §6), **New Request** →
  `ProductRequestDialog(serviceRequestsModule)` → `POST /api/employee/service-requests`.
  Per-card: RMA code, requester name/phone, status chip, dates, product summary,
  collectible amount. Card actions: Print icon → `_documentDialog` (shows RMA-slip /
  final-challan links via `openExternalUrl`, no API call); View icon →
  `ServiceRequestDetailsDialog` (see below); Edit icon (disabled/"locked" once
  `digitalApproval != null`) → `ProductRequestDialog(initialItem)` →
  `PUT /api/employee/service-requests/{id}`; Delete icon → confirm →
  `DELETE /api/firm-admin/service-requests/{id}`; popup menu "Status actions":
  - Update Single Item Status → pick one serial → rich per-item status form (fields vary by
    target status: OTP for closed/replacement/rejected; service-center/tracking/courier
    fields for gone/in-house; return-courier/service-charge fields for back-from-service;
    payable/replacement-serial/payment fields for closed/replacement) →
    `PATCH /api/employee/service-requests/{id}/items/{serial}/status` `{status, otp,
    details}` — **sends multiple aliased/duplicate keys** in `details` for backend
    compatibility (e.g. `repairCost` also mirrored as `totalAmount` and
    `customerPayableCharge`; `courierCharge` also as `inboundCourierCharge`;
    `docketNumber` also as `trackingNumber`) — must preserve every alias.
  - Edit Status Update Details → pick a past `statusUpdates` entry → edit its fields →
    `PUT /api/employee/service-requests/{id}/status/{updateId}`.
  - Send Digital Approval OTP → `POST /api/employee/service-requests/{id}/send-otp`
    `{serialNumbers}`.
  - Batch Status Update → status+OTP+notes dialog →
    `POST /api/employee/service-requests/{id}/batch-status-update`
    `{serialNumbers, status, otp, details}`.
  - Resend WhatsApp Notification → `POST
    /api/employee/service-requests/{id}/resend-notification` `{}`.
  - Refresh PDFs for Contact → `POST
    /api/employee/service-requests/bulk-update-pdfs` `{contactId, currentServiceId}`.
- **On-Site** (both modes) — filter: status dropdown (`all, open, assigned,
  engineer_en_route, work_in_progress, on_hold, closed, cancelled`) + free-text search.
  Toolbar: "New On-Site Request" (customerName/phone/alternatePhone/address/pincode/
  productName/model/serialNumber/problemDescription →
  `POST /api/on-site/requests`), "Enroll Engineer" (name/phone/email/password/address/
  area/pincode → `POST /api/firm-admin/engineers`). Horizontal **engineer strip** (hidden if
  empty) with per-engineer popup menu: Edit (`PUT /api/firm-admin/engineers/{id}`), Toggle
  active/inactive (`PATCH /api/firm-admin/engineers/{id}/status`), Delete (confirm →
  `DELETE /api/firm-admin/engineers/{id}`). Per-card actions: View →
  `OnSiteRequestDetailsDialog` (read-only, no `api` passed — cannot mutate from within it);
  Edit → `PUT /api/on-site/requests/{id}`; Assign icon → pick engineer →
  `POST /api/on-site/requests/{id}/assign` `{engineerId}`; popup menu: Update Status
  (`PATCH .../status`), Send Close OTP (`POST .../otp`), Close (`POST .../close`
  `{otp, resolution, charge}`), Escalate (`POST .../escalate` `{reason}`).
- **Stock** (both modes) → entirely delegated to `StockDashboardPage` (`api, products,
  onChanged: fetchAll`), `lib/dashboard/stock_challan_pages.dart`. 3 sub-tabs: **In Stock**,
  **Sent for Service**, **Replacement Stock** (counts in tab labels). Data: `GET /api/stock`
  (returns `{inStockItems, sentForServiceItems}`) + `GET /api/firm-admin/replacement-stock`,
  fetched together. Search = full-JSON substring; date filter (All Time/Today/Range) on
  `addedAt` (replacement) or `lastStatusUpdateDate` (other tabs). Replacement-tab-only "Add
  Replacement Stock": pick product → enter serials (comma/space/newline-separated) →
  `POST /api/firm-admin/replacement-stock` `{productId, serialNumbers}`. Replacement-item
  popup menu (only when `status=='available'`): Delete (`DELETE
  /api/firm-admin/replacement-stock/{id}`), Direct Bill (form: customerName*, customerPhone*,
  alternatePhone, customerAddress, customerGstNumber, billDate, unitPrice*, discount,
  taxPercent, roundOff, paymentMode dropdown [cash/upi/card/bank_transfer/e_fund_transfer/
  cheque/credit/other], paymentReference, notes → `POST
  /api/firm-admin/direct-stock-bills`). Row tap → raw-JSON `prettyJson(item)` viewer dialog
  (a stopgap "view everything" fallback, not designed UI — flagged in §6).
- **Challans** (both modes) → entirely delegated to `TransportChallanDashboardPage(api)`,
  same file. 2 sub-tabs: **Challans**, **Received History** (the latter is a **client-side
  derived view**, not a separate endpoint — flattens `items[].receiveDetails` across every
  challan where `received==true`). Data: `GET /api/firm-admin/transport-challans`. **Create
  Challan** wizard: loads `GET /api/firm-admin/service-contacts` (service-center dropdown,
  or inline "add new" → `POST /api/firm-admin/service-contacts` `{name, phone, address}`)
  and `GET /api/firm-admin/transport-challans/stock?search={q}` (searchable checkbox list of
  available stock items) → `POST /api/firm-admin/transport-challans`
  `{serviceCenterId, serviceCenterName, notes, items:[{serviceRequestId, rmaCode,
  customerName, serialNumber, productName, modelNo, problemDescription, status}]}`. **Receive
  Items** wizard: computes receivable items client-side (challans with status
  `sent`/`partially_received`, items not yet `received`) → per-item checkbox reveals an
  Action dropdown (repaired/replaced/returned_unrepaired), Repair Cost, New Serial Number
  (required if action=replaced), Remarks → batch `POST
  /api/firm-admin/transport-challans/receive` `{items:[{originChallanId, serialNumber,
  action, repairCost, newSerialNumber, remarks}]}`. Per-challan popup menu (gated by
  `locked = status != 'open'` and by `pdfUrl` presence): View Details (raw-JSON dialog, same
  pattern as Stock), Mark Sent (confirm → `PUT
  /api/firm-admin/transport-challans/{id}/status` `{status:'sent'}`), Open PDF / Copy PDF
  Link, Regenerate PDF (`POST .../regenerate-pdf` `{}`, only shown when `pdfUrl` empty),
  Edit (confirm-free → `PUT /api/firm-admin/transport-challans/{id}` — **sends the entire
  original challan object back merged with just the edited notes**, not a partial patch —
  flagged in §6), Delete (confirm, only if `!locked` → `DELETE
  /api/firm-admin/transport-challans/{id}`).
- **Billing** (firmAdmin only) — read-only list of `transactions` (systemTransactionId,
  createdAt, amount, paymentMode, durationMonths, receiptUrl). No search, no actions at all.
- **Employees** (firmAdmin only) — no search. "Add Employee" (name/email/phone/password →
  `POST /api/firm-admin/employees`). Edit → `_editAccount('employees', employee)`: up to 3
  sequential requests — `PUT /api/firm-admin/employees/{id}` (name/email/phone), then if
  password non-empty `PUT /api/firm-admin/employees/{id}/password`, then always
  `PUT /api/firm-admin/employees/{id}/status` — each independently triggers a full
  `fetchAll()` refresh (flagged in §6).
- **Contacts** (both modes) — free-text search. "Add Contact" (name*/phone* required,
  email, type dropdown customer/dealer, address → `POST /api/firm-admin/contacts`). Edit →
  `PUT /api/firm-admin/contacts` (**no `/{id}` suffix** — id passed in the body, unlike
  every other edit endpoint in this file — flagged in §6). No delete UI for contacts.
- **Products** (both modes) — free-text search. "Product + Company" combined-create dialog
  → `POST /api/firm-admin/products-with-company` `{productData, companyData}`. "Add
  Product" (name/modelNo/companyId required, category, warranty[num], serviceCharge[num] →
  `POST /api/firm-admin/products`). Edit → `PUT /api/firm-admin/products/{id}`. No delete UI.
- **Companies** (both modes) — free-text search. "Add Company" (name required, email,
  contact/phone, website, address → `POST /api/firm-admin/companies`). Edit →
  `PUT /api/firm-admin/companies/{id}`. "Common Details" (tune icon) →
  `CompanyCommonDetailsDialog`: `GET /api/firm-admin/companies/{id}/common-details` loads
  per-status suggestion key/values (status vocab hardcoded, same 7-value list as the
  service-request status enum); "Save Suggestion" adds one key/value pair →
  `POST /api/firm-admin/companies/{id}/common-details` `{status, details:{key:value}}`
  (single pair per save, no bulk edit/delete in this UI). No delete UI for companies.
- **Tally** (both modes) → the **only** tab rendered through the generic `ModulePage` +
  `tallyModule` (see §4) — `GET /api/tally/billing-data?q={query}`, read-only, search-only.
- **Deleted** (firmAdmin only) — read-only audit log of `deletionLogs` (rmaCode,
  requesterName, deletedBy, deletedAt). No search, no actions.

#### Dialogs defined in/used by this screen
`_documentDialog`, `_notificationsDialog` (bell icon, firmAdmin only — lists notifications,
unread ones get a "Mark Read" button → `PATCH /api/firm-admin/notifications`
`{notificationId}`), `_exportServices`, `_profileDialog` (→ `PUT /api/profile/update`),
`_confirm` (generic Cancel/Confirm), `_basicForm`/`_MasterFormDialog` (generic reusable
multi-field form builder shared with `master_admin_dashboard.dart`), plus these from
`lib/dashboard/detail_dialogs.dart`:
- **`ServiceRequestDetailsDialog`** — full RMA detail view: collectible-payment summary box
  (computed from `request['collectible']` with a fallback synthesized from
  `overallServiceCharge` if the field is missing/malformed), requester info, bill info +
  "Open Bill Image", nested products→items rendering (per-item status chip, problem
  description, warranty/service-center-status badges), a "Status History" timeline
  (`statusUpdates`, flattened `details`) and a separate "Service Center Updates" timeline
  (`serviceCenterStatusUpdates`). Has its own **Record Payment** mini-form inline →
  `POST /api/employee/service-requests/{id}/payment`
  `{amount, paymentMode (default 'cash', free-text not a dropdown — inconsistent with the
  Direct-Bill dialog's fixed dropdown, flagged in §6), paymentReference}` — response
  updates local `collectible`/`payments` state and calls `onChanged` (→ `fetchAll`).
  "Documents" button closes this dialog and reopens `_documentDialog`.
- **`OnSiteRequestDetailsDialog`** — pure read-only render of a passed-in on-site request
  (customer/product/assignment details + `logs` activity timeline). No API calls, no
  `api` param at all — can't refresh or mutate from within it.
- **`DailyReportDialog`** — `GET /api/firm-admin/reports/daily` on open + refresh button.
- **`CollectionsReportDialog`** — `GET /api/firm-admin/reports/collections` on open +
  refresh.
- **`CompanyCommonDetailsDialog`** — see Companies tab above.
- **`SessionBanners`** — pure presentational, reads `session.masterOverride`/
  `session.isGracePeriod` (see stat-strip note above).

---

### masterAdmin (`lib/dashboard/master_admin_dashboard.dart`, `MasterAdminDashboardScreen`, 1716 lines)

**5-tab `TabController`**: Inquiries · Firms · Service Centers · Firm Admins · Customers.

**`fetchAll()`** (parallel `Future.wait`, all via `normalizeItems`):
`GET /api/master-admin/inquiries`→`inquiries` ·
`GET /api/master-admin/firms`→`firms` ·
`GET /api/master-admin/service-centers`→`serviceCenters` ·
`GET /api/master-admin/admins`→`admins` ·
`GET /api/master-admin/customers`→`customers`.
Generic `_send(method, path, {body, success})` — always refetches all 5 endpoints after
every mutation.

**Global chrome**: AppBar — Refresh, "Reset Any User Password"
(`_ResetUserPasswordDialog`: search `GET /api/master-admin/users?q={query}` across any
role, then `PUT /api/master-admin/users/{id}/password` — a **second, separate** password-
reset endpoint family from the per-kind one used in the Admins/Customers tabs, see §6),
Settings (own-profile dialog → `PUT /api/profile/update`), Logout. Stat strip: Total Firms,
Service Centers, Total Admins, Total Customers, Pending Inquiries (`status=='pending'`
count) — all client-computed from already-fetched lists. Tab-dependent FAB: "Add Firm" and
"Add Firm Admin" (Firms tab and Firm Admins tab respectively — **both open the exact same
dialog and hit the exact same endpoint**, `_createOrganizationDialog(role:'firmAdmin')` →
`POST /api/auth/register`, i.e. "Add Firm Admin" actually creates a whole new firm+admin,
not a second admin under an existing firm — likely a UX bug, flagged in §6), "Add Service
Center" (Service Centers tab, same dialog with `role:'service-center'`). No FAB on
Inquiries/Customers tabs.

#### Tab-by-tab
- **Inquiries** — no search/filter. Card: name/adminName, phone/adminPhone, createdAt,
  status chip; body shows registration details if `type=='registration_request'`, else a
  free-text `message` (this is where `RegisterScreen`'s non-customer submissions land, see
  §2). Buttons (hidden once `status=='resolved'`, **no confirmation dialog on any of
  these**): "Approve & Create" (registration inquiries only) →
  `_ApproveRegistrationDialog` (role toggle firmAdmin/service-center, subscription-validity
  months, optional initial payment amount/mode/reference, password) →
  `POST /api/master-admin/approve-registration` `{inquiryId, role, firmName, firmEmail,
  firmPhone, address, website, adminName, adminEmail, adminPhone, password,
  subscriptionValidity, initialPayment?}`; "Contacted" → `PATCH
  /api/master-admin/inquiries` `{id, status:'contacted'}`; "Resolved" → same endpoint
  `{status:'resolved'}`.
- **Firms** / **Service Centers** (share one `_organizationCards` builder) — no
  search/filter, full unpaginated lists. Status shown: firms use
  `subscriptionStatus ?? status`; service centers use `status`. Buttons: "Subscription"
  (both kinds) → `_SubscriptionDialog` (2 sub-tabs — Settings: loads `GET
  /api/master-admin/tally-collections` for a Tally-collection checkbox list, saves via
  `PUT /api/master-admin/firms/{id}/subscription`
  `{subscriptionTier, subscriptionExpiryDate, enableWhatsApp, accessibleTallyCollections}`
  — **PUTs to the `firms` endpoint even when opened from the Service Centers tab**, worth
  verifying the backend treats both as the same resource, flagged in §6; Record Payment:
  `POST /api/master-admin/transactions` `{firmId, amount, paymentMode, bankTransactionId,
  durationMonths}`, shows `receiptUrl` if returned); "Edit" (firms only) →
  `PUT /api/master-admin/firms/{id}` `{name, email, phone, address, website}`; "History"
  (both) → `_TransactionHistoryDialog`, read-only, `GET
  /api/master-admin/transactions?firmId={id}`; "Remind" (both) → fires immediately, no
  confirm → `POST /api/master-admin/notifications` `{firmId, message: <hardcoded English
  template>, type:'payment_reminder'}`. **No status-toggle/deactivate control exists for
  firms or service centers anywhere in this file** — status is shown read-only.
- **Firm Admins** / **Customers** (share `_userCards`) — no search/filter. Card:
  phone/role/firmName/createdAt, status chip. Single "Edit" button →
  `_editUserDialog(kind: 'admins'|'customers')`: up to 3 sequential requests, each
  independently triggering a full 5-endpoint `fetchAll()` — `PUT
  /api/master-admin/{kind}/{id}` `{name,email,phone}` (always), `PUT
  /api/master-admin/{kind}/{id}/password` `{password}` (only if non-empty), `PUT
  /api/master-admin/{kind}/{id}/status` `{status}` (always).

#### Dialogs defined in this file
`_MasterFormDialog` (generic multi-section form builder, shared pattern with
`firm_admin_dashboard.dart`), `_ApproveRegistrationDialog`, `_SubscriptionDialog`,
`_TransactionHistoryDialog`, `_ResetUserPasswordDialog`, `_createOrganizationDialog`,
`_editFirmDialog`, `_editUserDialog`, own-profile `_profileDialog` (all documented inline
above).

**Notable absence**: no impersonation / "login as firm" / master-override *trigger* exists
anywhere in this file (confirmed via targeted search for `impersonat`/`override`/`grace`/
`login-as` — zero hits besides Dart's `@override`). The `masterOverride`/`isGracePeriod`
*display* (banners) lives entirely in `SessionBanners` on the firmAdmin/employee dashboard
(see above) and is driven by whatever the backend sets on the `UserSession` object at
login — there is no UI anywhere in the app that lets a master admin actually *initiate* an
override/impersonation session. If that capability exists, it's server-side-only /
triggered outside this Flutter app today. Confirm with the backend research pass and with
the user before assuming it needs a UI in the rebuild.

---

## 4. The module/catalog system (`lib/modules/*`)

This is a real, working, declarative **list+detail generic screen renderer** — a config
table of "modules" (one entry per resource type) consumed by one generic widget. It is
**fully implemented and correct**, but in the current app it is only exercised in **one**
place in production (the Tally Billing tab, see below) plus one **unreachable** fallback
branch. See §6 for the significance of this.

### Shape of the catalog (`lib/modules/module_models.dart`)

```dart
class ApiModule {
  String title, shortTitle, description;
  IconData icon;
  String listPath;                 // GET path, supports {query} and templated fields
  List<String> titleFields;        // dotted-path fields tried in order for card title
  List<String> subtitleFields;     // ditto for subtitle
  List<String> chipFields;         // rendered as StatusChip pills
  List<ApiAction> actions;         // buttons shown per record
  List<FormFieldSpec> createFields;// if non-empty, a "New" FAB/button appears
  ApiAction createAction;          // defaults to POST '' (must be overridden per module)
  ApiAction? editAction;           // if set, an edit pencil icon appears per record
  String? createLabel;
  String? defaultQuery, queryLabel;// if defaultQuery != null, a search-query bar is shown
}

class ApiAction {
  String label; String method; String path;  // path templated, e.g. '/api/x/{id}'
  IconData icon;
  Map<String, dynamic>? bodyTemplate;  // pre-filled JSON shown in an editable body dialog
  List<String> bodyFields;             // if empty + method DELETE, skips the body dialog
  String? openUrlField;                // if set, action just opens item[field] externally
                                        // instead of calling the API (used for PDF/slip URLs)
}

class FormFieldSpec {
  String key, label; bool multiline; bool number; String? defaultValue;
}
```

### The generic renderer (`lib/modules/module_page.dart` — `ModulePage`)
- Takes `(api, module, session)`. On load, does `GET module.listPath` (after running it
  through `fillTemplate()` — see §5 — to substitute `{user.id}`, `{user.phone}`, `{firmId}`,
  and `{query}`), normalizes the response via `normalizeItems()` (handles a bare list, an
  object wrapping a list under some key, or a single object) into
  `List<Map<String,dynamic>>`.
- Renders: header (title/description), Refresh + "New" buttons, an optional query bar (only
  if `module.defaultQuery != null` — used for the Tally search-by-query module and the
  master-admin user-search-by-query module), a free-text **client-side** filter box
  (matches against the record's raw JSON string), a `SummaryStrip` (total count + up to 5
  status-value counts, auto-derived from each record's `status`/`currentStatus` field), then
  a scrollable list of `DataCard` widgets (one per record).
- **Create**: if `module.createFields` is non-empty, tapping "New" opens a dialog. Special
  case: if any `createFields` key is exactly `'servicedProducts'`, it instead opens
  `ProductRequestDialog` (see §3's product-request doc / separate agent report) instead of
  the generic text-field form. Otherwise builds one `TextField` per `FormFieldSpec` (numeric
  keyboard if `number: true`, multiline if `multiline: true`), submits via
  `module.createAction`.
- **Edit**: if `module.editAction != null`, an edit icon appears per card and reuses the
  same generic form (pre-filled from the record via `valueOf()`), submitted via
  `module.editAction`.
- **Actions**: each `ApiAction` in `module.actions` renders as an `OutlinedButton` on the
  card. Tapping it either (a) opens the `item[openUrlField]` URL externally (for
  `openUrlField` actions), (b) sends the action straight away with no dialog (DELETE +
  empty `bodyFields`), or (c) opens a raw-JSON-editable dialog pre-filled with
  `action.bodyTemplate`, lets the user free-edit the JSON body, then sends it. All requests
  go through `fillTemplate(action.path, session, item)` for path templating (see §5), then
  `api.request(action.method, path, body: body)`, then reloads the list and shows a snackbar.
- This "free-edit raw JSON body" pattern is notably low-level/developer-facing UX — see §6.

### `lib/modules/data_card.dart`
- `DataCard`: renders one record as a `Card` — avatar with `module.icon`, title/subtitle
  (via `firstText()`/`statusText()` from helpers), `StatusChip` pills for `chipFields`,
  a `KeyValueGrid` (flattens the whole record via `flatten()` and shows up to 10
  key/value tiles, dotted-path keys "labelized" e.g. `requesterInfo.name` →
  "Requesterinfo Name"), then one `OutlinedButton` per `module.actions` entry, plus an edit
  icon if `onEdit` is provided.
- `SummaryStrip`/`StatTile`: horizontal scroll of count tiles — total + up to 5 most common
  status values across the currently-loaded (not just filtered) items.

### The catalog itself (`lib/modules/module_catalog.dart`, 813 lines)
`modulesFor(UserSession user)` returns a `List<ApiModule>` keyed on `user.role`:

| Role | Modules (in order) |
|---|---|
| `masterAdmin` | Inquiries, Firms, Service Centers, Admins, Customers, Transactions, Reset Any User Password |
| `firmAdmin` | commonFirm (Service Requests, On-Site, Stock, Transport Challans, Contacts, Products, Companies, Tally) + Employees, Engineers, Billing & History, Replacement Stock, Notifications, Deletion Log |
| `employee` | commonFirm only (same 8 as firmAdmin's shared set) |
| `customer` | My Service Requests (`customerRequestsModule(user)` — dynamically built, filters `GET /api/public/service-requests?phone={user.phone}`), Pre-RMA Requests |
| `service-center` | Service Center Requests, Find By Serial |
| `engineer` | Engineer Jobs |
| *(default/unknown role)* | My Service Requests only |

Full per-module definition (endpoint, fields, actions) — this is the exact declarative spec,
useful as a checklist when rebuilding each screen even if the rebuild doesn't reuse
`ModulePage` itself:

**serviceRequestsModule** — list `GET /api/employee/service-requests` · title
`rmaCode`/`requesterInfo.name` · chips `status`,`serviceType`,`overallServiceCharge` ·
create `POST /api/employee/service-requests` (fields: contactId, billReferenceNo,
servicedProducts JSON → triggers ProductRequestDialog) · edit `PUT
/api/employee/service-requests/{id}` · actions: View RMA Slip (open `rmaSlipUrl`), View
Final Challan (open `finalChallanUrl`), Send OTP (`POST
/api/employee/service-requests/{id}/send-otp` body `{serialNumbers:[]}`), Batch Status
Update (`POST /api/employee/service-requests/{id}/batch-status-update` body
`{serialNumbers:[], status, otp, details:{}}`), Resend Notification (`POST
/api/employee/service-requests/{id}/resend-notification`), Delete (`DELETE
/api/firm-admin/service-requests/{id}`).

**onSiteModule** — list `GET /api/on-site/requests` · title `ticketId`/`customerName`/`name`
· chips `status`,`priority`,`assignedEngineer.name` · create `POST /api/on-site/requests`
(customerName, phone, address, problemDescription) · edit `PUT /api/on-site/requests/{_id}`
· actions: Assign Engineer (`POST /api/on-site/requests/{_id}/assign` `{engineerId}`),
Update Status (`PATCH /api/on-site/requests/{_id}/status` `{status, notes}`), Send Close OTP
(`POST /api/on-site/requests/{_id}/otp`), Close Job (`POST
/api/on-site/requests/{_id}/close` `{otp, resolution, charge}`), Escalate (`POST
/api/on-site/requests/{_id}/escalate` `{reason}`).

**contactsModule** — `GET /api/firm-admin/contacts` · create/edit both `POST`/`PUT
/api/firm-admin/contacts` (name, phone, email, type, address).

**productsModule** — `GET /api/firm-admin/products` · create `POST
/api/firm-admin/products`, edit `PUT /api/firm-admin/products/{id}` (name, modelNo,
companyId, category).

**companiesModule** — `GET /api/firm-admin/companies` · create `POST
/api/firm-admin/companies`, edit `PUT /api/firm-admin/companies/{id}` (name, email, phone,
website, address) · action: Update Common Details (`POST
/api/firm-admin/companies/{id}/common-details` `{status, details:{}}`).

**employeesModule** — `GET /api/firm-admin/employees` · create `POST
/api/firm-admin/employees`, edit `PUT /api/firm-admin/employees/{id}` (name, email, phone,
password) · actions: Set Status (`PATCH /api/firm-admin/employees/{id}/status`
`{status}`), Change Password (`PATCH /api/firm-admin/employees/{id}/password`
`{password}`).

**engineersModule** — `GET /api/firm-admin/engineers` · create `POST
/api/firm-admin/engineers`, edit `PUT /api/firm-admin/engineers/{id}` (name, phone, email,
password, address, area, pincode) · actions: Set Status (`PATCH
/api/firm-admin/engineers/{id}/status`), Delete (`DELETE /api/firm-admin/engineers/{id}`).

**stockModule** — `GET /api/stock` · read-only (no create/edit/actions) · title
`serialNumber`/`productName`, chip `status`.

**transportModule** — `GET /api/firm-admin/transport-challans` · create `POST
/api/firm-admin/transport-challans` (serviceCenterId, items JSON), edit `PUT
/api/firm-admin/transport-challans/{_id}` · actions: View PDF (open `pdfUrl`), Regenerate
PDF (`POST /api/firm-admin/transport-challans/{_id}/regenerate-pdf`), Receive Items (`POST
/api/firm-admin/transport-challans/receive` `{challanId, items:[]}`).

**tallyModule** — `GET /api/tally/billing-data?q={query}`, `defaultQuery: 'abc'` (so a
search bar is shown), read-only. **This is the one module actually rendered through
`ModulePage` in production** (`firm_admin_dashboard.dart`'s `_moduleTab(tallyModule)`, used
for both the firmAdmin and employee "Tally" tab).

**billingModule** — `GET /api/firm-admin/transactions`, read-only.

**deletionLogModule** — `GET /api/firm-admin/deleted-logs`, read-only.

**replacementStockModule** — `GET /api/firm-admin/replacement-stock` · create `POST
.../replacement-stock`, edit `PUT .../replacement-stock/{id}` (productName, modelNo,
serialNumber).

**notificationsModule** — `GET /api/firm-admin/notifications` · action: Mark Read (`PATCH
/api/firm-admin/notifications` `{id}`).

**inquiriesModule** — `GET /api/master-admin/inquiries` · actions: Approve Registration
(`POST /api/master-admin/approve-registration` `{inquiryId, password}`), Set Inquiry Status
(`PATCH /api/master-admin/inquiries` `{id, status}`).

**firmsModule** — `GET /api/master-admin/firms` · edit `PUT
/api/master-admin/firms/{id}` · createFields defined (name, email, phone, address) but
**no `createAction` override** — inherits the default `ApiModule.createAction` (`POST` to
empty path `''`), which is broken/unused since the "New" button only appears when
`createFields.isNotEmpty` (see §6) · actions: Manage Subscription (`PATCH
/api/master-admin/firms/{id}/subscription`
`{subscriptionTier, subscriptionExpiryDate, monthlyRequestLimit}`), Send Notification
(`POST /api/master-admin/notifications` `{firmId, message}`).

**serviceCentersModule** — `GET /api/master-admin/service-centers`, read-only.

**adminsModule** — `GET /api/master-admin/admins` · edit `PUT
/api/master-admin/admins/{id}` · actions: Set Status (`PATCH
/api/master-admin/admins/{id}/status`), Change Password (`PATCH
/api/master-admin/admins/{id}/password`).

**customersModule** — `GET /api/master-admin/customers` · edit `PUT
/api/master-admin/customers/{id}` · actions: Set Status (`PATCH
/api/master-admin/customers/{id}/status`), Change Password (`PATCH
/api/master-admin/customers/{id}/password`).

**masterTransactionsModule** — `GET /api/master-admin/transactions?firmId={firmId}` ·
create `POST /api/master-admin/transactions` (firmId, amount, method, notes).

**resetAnyUserPasswordModule** — `GET /api/master-admin/users?q={query}`,
`defaultQuery: ''` (search bar always shown) · action: Set New Password (`PUT
/api/master-admin/users/{id}/password` `{password}`).

**customerRequestsModule(user)** (function, not const — bakes in `user.phone`) — `GET
/api/public/service-requests?phone={user.phone}`, read-only, title `rmaCode`.

**preRmaModule** — `GET /api/customer/pre-service-requests` · create `POST
/api/customer/pre-service-requests` (firmId, servicedProducts JSON → triggers
`ProductRequestDialog`). Also reused directly (not via `ModulePage`) by
`CustomerDashboardScreen._createPreRma()`, which opens `ProductRequestDialog` itself and
POSTs the result manually.

**serviceCenterRequestsModule** — `GET /api/service-center/requests` · actions: Accept Item
(`POST /api/service-center/requests/{id}/items/{serialNumber}/accept`), Update Item Status
(`PATCH /api/service-center/requests/{id}/items/{serialNumber}/status` `{status,
details}`).

**serviceCenterSerialModule** — `GET
/api/service-center/find-by-serial?serialNumber={query}`, `defaultQuery: ''`, read-only.

**engineerJobsModule** — `GET /api/on-site/requests` · actions: Update Status (`PATCH
/api/on-site/requests/{_id}/status`), Send Close OTP (`POST
/api/on-site/requests/{_id}/otp`), Close Job (`POST /api/on-site/requests/{_id}/close`),
Escalate (`POST /api/on-site/requests/{_id}/escalate`). **Not actually used** — the
engineer role gets `EngineerDashboardScreen` (a hand-built screen, §3), so this module
entry, and the whole `modulesFor()` case for `'engineer'`, is dead code in practice (only
reachable through the unreachable generic-fallback path in `DashboardScreen`).

### Bottom line on §4
The catalog's *data model* (endpoint + field specs per resource) is a genuinely useful,
compact machine-readable checklist of almost every CRUD endpoint and action in the app,
even for roles whose dashboards don't use it. But structurally, **only the Tally tab uses
the generic renderer in production**; every other role's real screens (customer, engineer,
service-center, firmAdmin/employee tabs other than Tally, masterAdmin) are hand-built
bespoke widgets that duplicate/hardcode this same information independently (see §3
subsections once filled in from the other research passes). A rebuild should decide
deliberately whether to lean into the generic catalog+renderer pattern everywhere (likely a
good idea — it would eliminate a lot of duplication) or drop it — right now it's a
partially-adopted pattern, not a consistently-used one.

---

## 5. Shared/reusable pieces

### `lib/shared/widgets.dart`
- `Shell` — full-bleed `Container` (bg color) + `SafeArea`, used as the outer wrapper for
  auth/public screens.
- `CenterCard` — centers a `Card` with max-width 470, used for login/register/forgot-password
  panels.
- `StatusChip(label)` — pill-shaped label, auto-runs `labelize()` on the text (snake_case /
  camelCase → Title Case). Used everywhere a status/enum value is displayed.
- `ErrorPanel(message, onRetry)` — card with an error icon, message, and Retry button.
- `EmptyPanel()` — static "No records found." card.
- (`SummaryStrip`, `StatTile`, `DataCard`, `KeyValueGrid` are technically in
  `lib/modules/data_card.dart` but are widely reused outside the module system too — e.g.
  `StatTile`/`KeyValueGrid`/`StatusChip` appear in `engineer_dashboard.dart`,
  `customer_dashboard.dart`, `service_center_dashboard.dart`.)

### `lib/core/helpers.dart`
- `push(context, page)` — thin wrapper over `Navigator.push(MaterialPageRoute(...))`.
- `showSnack(context, message, {error})` — green/red `SnackBar` wrapper, the app's only
  toast/feedback mechanism (used after essentially every mutation).
- `normalizeItems(dynamic data)` — coerces an API response into `List<Map<String,dynamic>>`:
  handles a bare JSON array, an object with one list-valued key, or wraps a single object in
  a 1-element list. This is the universal "make whatever the backend returned into a list of
  records" adapter used by nearly every screen.
- `flatten(Map, [prefix])` — recursively flattens nested maps into dotted-path keys (lists
  are summarized as `"N item(s)"` rather than expanded) — powers `KeyValueGrid`.
- `valueOf(item, 'a.b.c')` — dotted-path getter, also transparently reaches into the first
  element of a list if a path segment lands on a `List<Map>` (e.g. useful for
  `servicedProducts.0.productName`-shaped access without the literal index).
- `recordId(item)` — `item['id'] ?? item['_id'] ?? ''` (backend inconsistently uses both
  keys across endpoints — this helper normalizes that; also handled ad hoc in various
  templated paths using literal `{id}` vs `{_id}` per module, see catalog above — that
  inconsistency is real and comes from the backend, not a bug in the Flutter code).
- `formatDate`/`dateInput` — display format `DD/MM/YYYY`, input format `YYYY-MM-DD`.
- `firstRecordWhere`, `firstText(item, keys)` (first non-empty of a list of candidate
  field paths), `statusText(item)` (`status` falling back to `currentStatus`).
- `fillTemplate(template, user, item)` — the path-templating engine used by every
  `ApiAction`/`ApiModule.listPath`: replaces `{user.id}`, `{user.phone}`, `{firmId}` from the
  session, then every `{key}`/`{dotted.key}` found in the flattened + raw merged item map,
  URL-encoding each substitution; anything left over (`{...}` with no match) is stripped
  with a regex. This is the one piece of "magic" underpinning the whole module system and is
  worth keeping/porting even if the UI is rewritten, since it's what makes the declarative
  catalog possible.
- `labelize(text)` — snake_case/camelCase/dotted → "Title Case" — used for every
  human-facing field/status label across the app (`StatusChip`, `KeyValueGrid`, etc).
- `roleLabel(role)` — `labelize()` with special-casing to keep "Firm Admin"/"Master Admin"
  as two words before title-casing.
- `prettyJson(object)` — indented JSON string, used for the raw-JSON action-body editor in
  `ModulePage`.
- `openExternalUrl(context, url)` / `copyAndOpenUrl(...)` — validates `http(s)` scheme,
  launches via `url_launcher` in external-app mode, shows an error snackbar on failure or on
  an empty/invalid URL. Used for all "View PDF"/"View RMA Slip"/document-link actions.

These two files (`helpers.dart` + the API client) are the cleanest, most reusable part of
the codebase — almost all of it is UI-framework-agnostic string/map manipulation and can be
ported essentially as-is into a rebuilt app regardless of the new UI framework, as long as
the new app keeps talking to the same REST/JSON backend.

### `lib/core/api_client.dart`
- `ApiClient` — holds `baseUrl` (defaults to `'https://smarttcare.com'`) and `token`.
  `.request(method, path, {body})` handles GET/POST/PUT/PATCH/DELETE uniformly, JSON-encodes
  the body, sets `Authorization: Bearer <token>` when present, JSON-decodes the response, and
  throws `ApiException(message, statusCode)` on any non-2xx status (message pulled from
  `data['error'] ?? data['message'] ?? rawText`). Returns `ApiResult(statusCode, data)` on
  success.
- `.uploadBytes({path, fieldName, fileName, bytes, fields})` — multipart upload helper (uses
  `http.MultipartRequest`), same error handling. Confirmed usage: `image_picker` (gallery,
  quality 88) is used in `ProductRequestDialog`'s "Choose Bill Image" button (see §3), but
  that flow posts through `POST /api/upload` (field `file`, form field `type:'bills'`) —
  it's not confirmed whether that call goes through `ApiClient.uploadBytes` specifically or
  a separate ad hoc `http.MultipartRequest`; either way, multipart upload is a real,
  exercised code path (bill-image attachment on service requests), not dead code.
- `UserSession` — see §2.

---

## 6. Gaps and inconsistencies

Everything below was observed directly in the Flutter source during this pass. None of it
should be silently carried forward into a rebuild without a conscious decision — some are
genuine bugs, some are backend quirks the client works around (and must keep working
around), some are just missing UX polish.

### Architectural / structural
- **The generic module-catalog system (§4) is only exercised in one real place** — the
  Tally tab (`_moduleTab(tallyModule)` in `firm_admin_dashboard.dart`) — plus one
  **unreachable** fallback branch in `dashboard_screen.dart` (all six known roles
  early-return before reaching the generic `NavigationRail`/`ModulePage` UI, so it only
  fires for a role string outside the known six, which the backend never sends today).
  Every other screen in the app is a hand-built bespoke widget that duplicates information
  already present in the catalog (endpoints, field lists, actions). A rebuild should
  deliberately choose to either lean into the generic pattern everywhere (removing a lot of
  duplication) or drop the catalog files entirely — right now it's partially adopted, which
  is the worst of both worlds structurally, though functionally harmless since Tally works.
- **`modulesFor()`'s `engineer` and `service-center` entries are dead** for the same reason
  — those roles get hand-built `EngineerDashboardScreen`/`ServiceCenterDashboardScreen`
  screens, so `engineerJobsModule`, `serviceCenterRequestsModule`,
  `serviceCenterSerialModule` are defined but never rendered via `ModulePage` in practice.
- **`firmsModule` in the catalog has `createFields` set but no `createAction` override** —
  it inherits `ApiModule`'s default `createAction` (`POST` to an empty path `''`), which
  would 404/error if ever triggered through the generic "New" button. Not currently
  triggered (masterAdmin uses its own bespoke create-firm dialog instead), but a latent trap
  if the catalog is ever leaned into further.
- **`firm_admin_dashboard.dart`'s `fetchAll()` (and to a lesser extent
  `master_admin_dashboard.dart`'s) consumes `Future.wait` results via a positional
  `index++` counter** with conditional inclusion (`if (!widget.employeeMode) ...`) — highly
  fragile; reordering the request list without touching the consumption code (or vice versa)
  silently misassigns data to the wrong state variable. A rebuild should use named/keyed
  results (e.g. a record type or a map) instead.
- **Edit flows that touch name/email/phone + password + status routinely fire 2–3
  sequential PUT requests**, each independently triggering a full list refetch: employee
  edit (`_editAccount`), master-admin admin/customer edit (`_editUserDialog`) — up to 15
  network calls (3 mutations × 5-endpoint refetch) for one "save" on the masterAdmin screen.
  Should be batched server-side or at least only refetch once, after the last mutation.
- Backend record-id inconsistency is pervasive and papered over client-side everywhere via
  `recordId(item) => item['id'] ?? item['_id'] ?? ''` and per-module path templates that
  sometimes use `{id}` and sometimes `{_id}` for what's conceptually the same kind of
  operation (compare `serviceRequestsModule`'s `{id}` edit path vs `onSiteModule`'s `{_id}`
  edit path in §4). Preserve these exactly per-endpoint; don't assume they're uniform.

### Confirmed dead / no-op / stub behavior
- **`_exportServices()` (Requests tab, firmAdmin/employee) is not a real export** — it
  builds a CSV string client-side and displays it as `SelectableText` in a dialog for manual
  copy/paste. No file is saved or shared. If a real download/share is expected, this is
  currently unimplemented and should be clarified with the user, not silently upgraded or
  silently kept as-is.
- **Customer dashboard's Pre-RMA "Expires In 5 Days" chip is a hardcoded static label**,
  not computed from any actual expiry date/timestamp on the record — will show "5 Days"
  forever regardless of how old the pre-RMA actually is.
- **The Employees stat tile still renders (and always reads 0) in employee mode** on the
  firmAdmin/employee dashboard, even though the Employees tab itself doesn't exist for
  employees and `employees` is force-set to `[]` in that mode — dead/misleading UI element.
- **Raw-JSON "detail viewer" dialogs** (`prettyJson(item)` in an `AlertDialog`) are used as a
  stopgap "view everything" fallback in both `StockDashboardPage` and
  `TransportChallanDashboardPage` (row-tap / "View Details") — not designed UI; a rebuild
  should replace these with real structured field layouts.
- **`master_admin_dashboard.dart`'s "Add Firm Admin" FAB (Firm Admins tab) opens the exact
  same dialog and hits the exact same endpoint as "Add Firm"** (both call
  `_createOrganizationDialog(role:'firmAdmin')` → `POST /api/auth/register`) — it creates an
  entirely new firm + admin, not a second admin under an existing firm. Very likely a bug /
  unfinished affordance, not intentional design — flag to the user before preserving as-is.
- **No impersonation/"login as firm" trigger UI exists anywhere in the app** despite
  `UserSession.masterOverride` being a first-class field that's displayed (via
  `SessionBanners`) when present. If this capability is meant to be user-facing, it needs to
  be designed from scratch; today it can only be a server-side/out-of-band mechanism.

### Endpoint/behavior inconsistencies worth confirming with the backend before porting
- `serviceCenterRequestsModule`'s catalog entry documents "Accept Item" as `POST
  .../items/{serialNumber}/accept`, but the actual hand-built
  `ServiceCenterDashboardScreen.acceptFound()` calls **`PUT`** on the same path — the
  catalog and the real screen disagree on HTTP method for the same logical action.
- `firm_admin_dashboard.dart`'s Contacts tab edit calls `PUT /api/firm-admin/contacts` (no
  `/{id}`, id in body) while every other resource's edit in the same file uses
  `/{resource}/{id}` — inconsistent REST shape for one endpoint family.
- `TransportChallanDashboardPage`'s "Edit" action PUTs the **entire original challan
  object** back, merged with just the edited `notes` field, rather than sending a partial
  patch — risks unintentionally round-tripping stale nested data (`items`, `status`, etc.)
  on every edit. Should likely become a narrower PATCH in the rebuild.
- Two independent, non-unified "reset password" code paths exist on the masterAdmin screen:
  `_editUserDialog` uses `PUT /api/master-admin/{kind}/{id}/password`; the toolbar's
  "Reset Any User Password" uses a different endpoint, `PUT
  /api/master-admin/users/{id}/password`.
- `_SubscriptionDialog` (masterAdmin) always PUTs to `/api/master-admin/firms/{id}/
  subscription`, even when opened from the Service Centers tab — verify the backend treats
  firms and service centers as the same resource type for this purpose, or this silently
  targets the wrong record.
- Payment-mode input is a **free-text field** in `ServiceRequestDetailsDialog`'s inline
  "Record Payment" form (hint text lists valid values as a string) but a **fixed dropdown**
  in `StockDashboardPage`'s Direct Bill form (`cash, upi, card, bank_transfer,
  e_fund_transfer, cheque, credit, other`) — same conceptual field, two different input
  patterns; the RMA payment form should likely also be a dropdown in the rebuild.
- At least three separate, not-obviously-reconciled status vocabularies exist across the
  app: the RMA-level `status` enum (`in_for_service, gone_for_service, in_house_repair,
  back_from_service, same_day_replacement, rejected_for_service, closed` — also reused,
  possibly coincidentally, as `CompanyCommonDetailsDialog`'s hardcoded suggestion-status
  list), the on-site `status` enum (`open, assigned, engineer_en_route, work_in_progress,
  on_hold, closed, cancelled`), the service-center **item**-level status enum (`accepted,
  in_repair, repaired, unrepairable, ready_to_dispatch` — shorter/different from the RMA
  enum), and the transport-challan `action` enum (`repaired, replaced,
  returned_unrepaired`) plus challan `status` (`open, sent, partially_received`, implied
  `received`). None of these are shared/generated from one source of truth in the Flutter
  code — each screen hardcodes its own `static const` list. Confirm the authoritative
  per-domain enum values against the backend before building dropdowns in the rebuild.
- `RegisterScreen`'s non-customer (`firmAdmin`/`service-center`) submission sends the same
  value for both `name` and `adminName` (and similarly duplicates email/phone) in the
  `POST /api/public/inquiries` body — check whether the backend actually needs both keys or
  this is redundant.

### Minor / cosmetic
- `SessionStore.clear()` (logout) removes the token and user keys but **not** the persisted
  custom `api_base_url`, so a manually-set non-default server URL survives logout and
  affects the next login attempt — probably intentional (convenience for testers) but worth
  confirming.
- `EngineerDashboardScreen` uses a different hardcoded background color (`0xFF030712`) than
  the `bg` constant (`0xFF111827`) used by every other screen, and has no settings/profile
  dialog or notifications affordance that every other role's dashboard has — likely just an
  oversight from incremental development, not a deliberate design choice.
- No pagination, debouncing, or server-side search/filtering exists anywhere in the app —
  every list is fetched in full and filtered/searched client-side via
  `jsonEncode(item).toLowerCase().contains(query)` (matches against the entire raw JSON
  blob, including internal keys/ids, not just visible fields). Functionally must be
  preserved (or deliberately upgraded) since users may rely on it matching on IDs; won't
  scale well as data grows.
- No confirmation dialogs before several non-trivial actions: masterAdmin's Inquiry
  Contacted/Resolved buttons, the "Remind" payment-reminder notification send, and most
  status/edit PUTs across both admin dashboards — only deletes and a few destructive actions
  (delete service request, delete engineer, delete transport challan, escalate) get a
  confirm step. Worth a deliberate pass on which actions deserve confirmation in the
  rebuild.
- Two different date-formatting helpers are used for the same conceptual field in different
  places: `formatDate()` (`DD/MM/YYYY`, display-only) vs. manual `YYYY-MM-DD` text entry in
  `_SubscriptionDialog`'s expiry-date field — no shared date-picker widget.
- Warranty-months coercion (`ProductRequestDialog`) assumes a plain integer/numeric string;
  a value like `"12 months"` silently coerces to `0` (treated as "already expired"), which
  then locks the in-warranty chip in an unwanted state with no error shown to the user.
- No Contacts/Products/Companies **delete** UI exists anywhere in the firmAdmin/employee
  dashboard (only Add + Edit) — confirm whether deletion for these resource types is
  handled elsewhere (e.g. only via direct backend/admin access) or is simply unsupported by
  design before assuming it needs to be added in the rebuild.
