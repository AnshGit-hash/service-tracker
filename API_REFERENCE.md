# Service Tracker API Reference

Generated from a full read of all 90 `app/api/**/route.ts` files plus the `lib/services/*.ts`, `lib/models/*.ts`, and `lib/handlers/api-handler.ts` they depend on. Intended so a Flutter client can be wired up without re-reading the Next.js source.

---

## 1. Auth & conventions

### Base URL / transport
All routes live under `/api/...` on the Next.js app (App Router, `route.ts` files). Request/response bodies are JSON unless noted (file upload uses `multipart/form-data`).

### How the JWT is obtained
- `POST /api/auth/login` returns `{ user: <DecodedToken payload>, token: "<jwt>" }` on success (see `lib/services/login.service.ts` → `createTokenAndUserPayload`). It **also** sets an httpOnly cookie named `token` (1 day maxAge) for the web app — a mobile client should ignore the cookie and use the `token` field from the JSON body.
- The JWT is signed with `HS256`, expires in `1d` (`.setExpirationTime('1d')`), using secret `process.env.JWT_SECRET_KEY` (via `jose`).

### How the JWT must be sent
Confirmed from `lib/handlers/api-handler.ts` (`withAuth`), which every protected route uses:
1. First checks header `Authorization: Bearer <token>` — **this is the mobile/API path**.
2. If absent, falls back to reading the `token` cookie (web path).
3. If neither present → `401 { "error": "Authorization token not provided." }`.
4. Verifies the JWT (`jwtVerify`) → invalid/expired → `401 { "error": "Invalid or expired token." }`.
5. Checks `decodedToken.role` against the route's allowed-roles array → not allowed → `403 { "error": "Access denied. You do not have the required permissions." }`.
6. Awaits/unwraps Next.js 15 async `params` before calling the handler.

**For the Flutter app: send `Authorization: Bearer <token>` on every authenticated request.**

### Decoded token / JWT payload shape (`DecodedToken`, `lib/models/user.model.ts`)
```
{
  id: string;
  email: string;
  phone: string;
  name: string;
  role: 'masterAdmin' | 'firmAdmin' | 'employee' | 'customer' | 'service-center' | 'engineer';
  firmId: string | null;
  firmName: string | null;
  iat: number;
  exp: number;
  isGracePeriod?: boolean;
  gracePeriodEndDate?: string;
  masterOverride?: boolean;
  impersonatedBy?: { id: string; name: string; email?: string|null; phone?: string|null } | null;
}
```
This is exactly the object returned as `user` in the login response.

### Roles
From `lib/models/user.model.ts` `User.role` / `DecodedToken.role`:
`'masterAdmin' | 'firmAdmin' | 'employee' | 'customer' | 'service-center' | 'engineer'`

- `masterAdmin` — platform operator (manages firms, admins, customers, subscriptions, transactions).
- `firmAdmin` — owner/admin of a distributor or service-center firm.
- `employee` — staff of a firm, most RMA/service-request operations.
- `customer` — end customer, can create pre-service requests and see their own RMAs via public endpoints.
- `service-center` — external repair center login, sees items assigned to them.
- `engineer` — on-site field engineer.

Also note `Firm.type: 'distributor' | 'service-center'` and `firm-admin` route group actually serves BOTH `firmAdmin` and `employee` roles for most endpoints (see per-route tables below — role checks are exact, not guessed).

### Security hardening (branch `security/urgent-fixes`) - read this first
Behaviour changes that clients must know about (details in each route below):
- **Errors**: unchanged shape `{ error: string }`, now with correct statuses. A wrong or expired OTP, and a wrong current/delete password, are **400** (not 401: 401 is reserved for a missing/invalid/expired session). Too many attempts is **429** with a `Retry-After` header and `retryAfterSeconds`. Routine rejections (closed job, invalid step, not found, not assigned) are 400/403/404, never 500.
- **Rate limits** (Mongo-backed, per IP and per account/phone): login, login-OTP send/verify, forgot-password lookup/send/reset, registration + registration OTP, public RMA tracking, phone-change OTP, inquiries. Exceeding returns 429.
- **Client IP / `CLIENT_IP_HEADER` (deployment setting)**: per-IP limits read the client address from the header named by the `CLIENT_IP_HEADER` env var (e.g. `x-real-ip` for nginx, `cf-connecting-ip` for Cloudflare). It MUST be a header your reverse proxy overwrites, otherwise clients can spoof it and skip every per-IP limit. If unset, `x-real-ip` and then the last `x-forwarded-for` entry are used and a one-time warning is logged in production. Per-account / per-phone limits never depend on it. Phone numbers are normalised (`+91`, spaces, dashes, leading 0 removed) before they are used as limit keys or OTP keys.
- **Master-password fallback** is additionally capped globally (30 per 15 min across all accounts); past the cap it is skipped and a wrong password simply returns "Invalid credentials".
- **Input types**: auth routes reject non-string values (`{ "$ne": null }`, arrays, numbers) with 400.
- **Public firm / service-center sign-up is `pending`** until a master admin approves it (see `master-admin/pending-registrations`).
- **OTP codes are never returned** by any API response (on-site `pendingOtp` keeps only `expiry`, `generatedAt`, `resendCount`, `attempts`).
- **PDFs**: generated documents are stored at `<folder>/<firmId>/<reference>-<128-bit random>.pdf` and every (re)generation gets a new link; the old file is not replaced. Links already saved on records keep working.
- **Forgot-password / login-OTP** return masked data and opaque, 30-minute `id` tokens instead of database ids and phone numbers.

### "select_user" duplicate-account flow (login)
`POST /api/auth/login` body: `{ identifier: string, password: string, selectedUserId?: string }` (`identifier` can be an email or a phone number).

If `identifier` is a **phone number** matching multiple user accounts (same phone shared across roles), and more than one account's password matches, `lib/services/login.service.ts` returns (200 OK, no `user`/`token`):
```json
{
  "action": "select_user",
  "choices": [
    { "id": "<userId>", "name": "...", "email": "...", "firmName": "..." },
    ...
  ]
}
```
The client must then re-POST `/api/auth/login` with the same `identifier`, same `password`, plus `selectedUserId` set to the chosen `choices[i].id`. This second call resolves to a normal `{ user, token }` response (or throws if the phone doesn't match that user, account inactive, etc.).

Note: a **masterAdmin** password also matches any account (impersonation/"master override") — if the entered password matches a masterAdmin's password hash instead of the target user's own password, login still succeeds and the JWT is issued for the target user, with `masterOverride: true` and `impersonatedBy: {...}` set, and a `loginAuditLogs` entry is written.

### Registration flow
1. `POST /api/auth/send-otp` — `{ phone: string }` → generates 6-digit OTP, stores in `registrationOtps` collection (TTL 600s), sends via WhatsApp template `service_closure_otp`. Fails 409 if phone already registered. Response: `{ "message": "OTP sent successfully." }`.
2. `POST /api/auth/register` — body depends on role (see §2 auth group). If `body.role === 'customer'`, the route additionally requires `otp` in the body and verifies it against `registrationOtps` (by `phone`) before calling `handleRegistration`; the OTP doc is deleted after a successful check. `firmAdmin`/`service-center` registrations do NOT go through this OTP route-level check (though nothing stops the client from calling send-otp anyway; the service itself doesn't require it for those roles).
3. On success: `201 { "message": "..." }`. A **public** firmAdmin/service-center registration is stored with `status: 'pending'` (user) and `subscriptionStatus: 'pending'` (firm) and cannot sign in until a master admin approves it; `subscriptionValidity` and `initialPayment` are ignored and nothing is written to the ledger. Only a signed-in **masterAdmin** calling this route (the "create firm / service center" screens) gets an immediately active account with the requested validity and initial payment.
4. Login is a separate subsequent call — registration does NOT return a token.

### Forgot-password flow (3 routes)
1. `POST /api/auth/forgot-password/lookup` — `{ identifier: string }` → looks up accounts by phone or email. Returns either:
   - `{ "action": "single_user", "user": { id, name, email, firmName } }`, or
   - `{ "action": "select_user", "choices": [ {...same shape...}, ... ] }` (multiple accounts share the phone/identifier).
   - `id` is an opaque, encrypted, 30-minute token (not the database id); `name` and `email` are masked (`A*** K***`, `a***@x.com`); there is no `role` or `phone`.
   - 404 if no account found, 400 if the account has no phone. Rate limited.
2. `POST /api/auth/forgot-password/send-otp` — `{ identifier: string, selectedUserId?: string }` → generates 6-digit OTP, stores in `passwordResetOtps` (TTL 600s), sends via WhatsApp (`service_closure_otp` template). If `identifier` alone is ambiguous, returns the same `{ action: "select_user", choices }` shape instead of sending — caller should re-call with `selectedUserId`. Success response:
   ```json
   { "action": "otp_sent", "message": "OTP sent successfully to your WhatsApp.", "userId": "<opaque token>", "maskedPhone": "******1234" }
   ```
   `selectedUserId` must be a token from lookup/choices AND belong to an account the typed `identifier` matches, otherwise 400. 403 if account inactive or pending approval, 429 on the resend cooldown (60s) or rate limit, 502 if WhatsApp refused. The unmasked `phone` is no longer returned.
3. `POST /api/auth/forgot-password/reset` — `{ selectedUserId: string (token), otp: string, newPassword: string }` (`phone` is no longer needed; it is ignored if sent) → verifies the OTP stored for that account (max 5 wrong guesses, then the code is destroyed), then hashes and sets the new password and deletes the OTP doc. Response: `{ "message": "Password updated successfully. You can now sign in." }`. 400 for invalid/expired OTP, 429 after too many wrong guesses, 403 if inactive.

### Standard error shape
Overwhelmingly `{ "error": "<message>" }`, sometimes with an extra `"details": "<message>"` field on 500s (e.g. `{ "error": "Failed to fetch X.", "details": "<raw error message>" }`). Status codes vary by route (400 validation, 401 auth, 403 role/ownership, 404 not found, 409 conflict, 500 generic) — see per-route notes below for anything non-default.

### Standard success envelope
**There is no single consistent envelope.** Patterns observed:
- Many `GET` list endpoints return a **raw array** (e.g. `GET /api/employee/service-requests` → `ServiceRequest[]`).
- Many mutation endpoints return `{ "message": "..." }` only (no updated resource).
- Some return `{ success: true, ... }` plus extra fields (on-site routes).
- Some return the created/updated resource directly (e.g. `POST /api/firm-admin/companies`).
- Some wrap in a named key (`{ "payment": {...}, "breakdown": {...} }`).
Treat each endpoint's response shape independently — documented per-route below.

### Pagination
**No route implements page/limit/cursor-based pagination.** All list endpoints return the full result set (some capped with a hard `.limit(20)` or `.limit(100)` server-side, noted per-route). Build client-side paging/virtualization if lists get large.

### Notable global side-effect: WhatsApp notifications
Many mutations trigger outbound WhatsApp messages via `lib/whatsapp-utils.ts` `sendWhatsAppMessage` — gated by `firm.enableWhatsApp` (firms collection field). If disabled, the route either silently skips the notification or (for a few explicit "resend" endpoints) returns a 400 explaining WhatsApp is disabled. These are noted per-route as "sends WhatsApp notification (if firm.enableWhatsApp)".

---

## Notifications (per-user inbox)

Every notification belongs to exactly one user (`recipientUserId`). These endpoints work for **every role** and only ever return what is addressed to the caller — the user id comes from the token, there is no way to ask for someone else's. (Firm admins additionally see the firm-wide notifications created before per-user delivery.)

- `GET /api/notifications` — Query: `limit` (default 30, max 100), `before` (ISO date, to page back), `unread=1`. Response: `{ notifications: [{ id, title, message, kind: 'rma'|'onsite'|'challan'|'inquiry'|'system', ref, refLabel, isRead, createdAt }], unread: number (total unread, not just this page), hasMore }`. `ref` is the id of the record it is about (RMA id / on-site request id / challan id).
- `GET /api/notifications/unread-count` — `{ unread }`.
- `PATCH /api/notifications/{id}/read` — marks one read. 404 if it isn't the caller's (indistinguishable from not existing).
- `POST /api/notifications/read-all` — marks all of the caller's read. `{ success, updated }`.

Who gets what (the actor is never notified of their own action):

| Event | Recipients |
|---|---|
| RMA logged | the customer whose phone is on it (matched by normalized phone) |
| RMA item status change | the customer (unless the action was flagged `notifyCustomer: false`, e.g. challan dispatch); for ready-for-pickup / rejected / closed also the employee who logged it and the firm admin(s) |
| Service centre accepts / updates an item | the employee who logged the RMA and the firm admin(s) |
| Transport challan dispatched | the service-centre user whose phone matches the challan's service-centre contact |
| On-site ticket created | firm admin(s) |
| On-site ticket assigned | the engineer (the job) and the employee who created the ticket |
| On-site status change | the ticket's creator; firm admin(s) too when put on hold/cancelled; the assigned engineer when the office (not the engineer) changed it |
| On-site closed / escalated | the ticket's creator and firm admin(s) |
| New inquiry / registration request | master admin(s) |
| Master-admin notice to a firm | that firm's admin(s) |

Delivery is best effort and never fails the action that caused it. Recipient rules live in `lib/services/notification-events.ts`; storage and inbox queries in `lib/services/notification.service.ts`. `scripts/check-notifications.ts` checks the recipient rules against a local throwaway MongoDB.

## 2. Endpoint-by-endpoint reference

### `auth`

#### `POST /api/auth/login`
- Purpose: authenticate, get JWT.
- Role check: none (public/unauthenticated route).
- Body: `{ identifier: string (required, email or phone), password: string (required), selectedUserId?: string }`
- Response 200: `{ user: DecodedToken, token: string }` (cookie `token` also set), or the `select_user` shape (see §1).
- Response 400: `identifier`/`password`/`selectedUserId` missing or not a string. 401: `{ error: "Invalid credentials" }`. 403: inactive / pending-approval account, or subscription and grace period over. 429: too many attempts (per IP and per identifier; every attempt counts, including those that fall through to the master-password check).
- The `token` cookie is now `HttpOnly; SameSite=Lax` (and `Secure` in production). `POST /api/auth/logout` expires it.
- Side effects: none beyond auth; on masterOverride login writes a `loginAuditLogs` entry.

#### `POST /api/auth/register`
- Purpose: self-service registration for `firmAdmin`, `service-center`, or `customer`.
- Role check: none (public).
- Body (common): `{ role: 'firmAdmin'|'customer'|'service-center' }` plus role-specific fields:
  - firmAdmin/service-center: `adminName, adminEmail, adminPhone, password, firmName, firmEmail, firmPhone, address?, website?, initialPayment? { amount, mode?, referenceId? }, subscriptionValidity?` (months; defaults to 30-day trial if omitted).
  - customer: `name, email, phone, password, otp` (otp required and checked against `registrationOtps` before creation).
- Response 201: `{ message: string }`.
- Response 400 (validation, bad OTP), 409 (duplicate user), 429 (rate limit / OTP attempts exhausted).
- Public callers: `subscriptionValidity` and `initialPayment` are ignored; firmAdmin/service-center are created `pending` (see Registration flow). Master-admin callers (valid masterAdmin session) get active accounts, validity (whole months 1-120) and the optional `transactions` credit.
- Side effects: creates `users` doc (+ `firms` doc for firmAdmin/service-center). No WhatsApp.

#### `POST /api/auth/send-otp`
- Purpose: send registration OTP (customer signup flow) to a phone via WhatsApp.
- Role check: none (public).
- Body: `{ phone: string (required) }`.
- Response 200: `{ message: "OTP sent successfully." }`.
- Response 400 invalid phone, 409 `{ error: "This phone number is already registered. Please login." }`, 429 (max 3 per phone and 10 per IP per hour, 60s between sends), 502 WhatsApp refused.
- Side effects: writes `registrationOtps` (TTL 600s), sends WhatsApp `service_closure_otp` template.

#### `POST /api/auth/forgot-password/lookup`
- Purpose: find account(s) matching identifier, prep for OTP reset.
- Role check: none (public).
- Body: `{ identifier: string (required) }`.
- Response 200: `{ action: "single_user", user: {...} }` or `{ action: "select_user", choices: [...] }` — see §1.
- Response 400: `{ error }` no account found / no phone on file.

#### `POST /api/auth/forgot-password/send-otp`
- Purpose: send password-reset OTP via WhatsApp.
- Role check: none (public).
- Body: `{ identifier: string (required), selectedUserId?: string }`.
- Response 200: `{ action: "otp_sent", message, userId (opaque token), maskedPhone }` or `{ action: "select_user", choices }`.
- Response 400/403/429/502: `{ error }`.

#### `POST /api/auth/login-otp/send` / `POST /api/auth/login-otp/verify`
- `send` body `{ identifier, selectedUserId? }`; success `{ action: "otp_sent", message, userId: "<opaque token>", maskedPhone }` or `{ action: "select_user", choices: [{ id: "<token>", name (masked), email (masked), firmName }] }`. Same limits and binding rules as forgot-password/send-otp.
- `verify` body `{ selectedUserId: "<token>", otp }` (`phone` ignored). Success `{ user, token }` + cookie. Wrong/expired OTP is **400** (was 401), too many wrong guesses **429**.

#### `POST /api/auth/logout`
- Public. Expires the `token` cookie. `{ message: "Logged out." }`. (Bearer tokens are stateless and stay valid until their 1-day expiry.)

#### `POST /api/auth/forgot-password/reset`
- Purpose: complete password reset with OTP.
- Role check: none (public).
- Body: `{ selectedUserId: string (opaque token), otp: string, newPassword: string }` (all required; newPassword ≥ 6 chars; `phone` ignored).
- Response 200: `{ message: "Password updated successfully. You can now sign in." }`.
- Response 400/403: `{ error }`.

---

### `cron`

#### `GET /api/cron/reset-monthly-counts`
- Purpose: reset every firm's `monthlyRequestCount` to 0 (scheduled job).
- Auth: **not** `withAuth` — instead manually checks header `Authorization: Bearer ${process.env.CRON_SECRET}`; 401 `"Unauthorized"` (plain text, not JSON) otherwise. Not intended for the mobile client.
- Body: none.
- Response 200: `{ success: true, message: "Monthly counts reset for N firms." }`.
- Side effects: `firms.updateMany({}, { $set: { monthlyRequestCount: 0 } })`.

---

### `customer`

#### `POST /api/customer/pre-service-requests`
- Purpose: customer creates a temporary "pre-service request" (a draft RMA a firm employee later converts).
- Role check: `withAuth(..., ['customer'])`.
- Body: `{ firmId: string (required), servicedProducts: array (required) }` — array items follow the `ServicedProduct`-like shape used when actually creating a service request (productId, productName, modelNo, companyId, companyName, quantity, items[]).
- Response 200: `{ message: "Pre-service request created successfully.", preRmaCode: "PRE-XXXX", expiresIn: "5 days" }`.
- Side effects: inserts into `preServiceRequests` (no TTL index actually created in code despite comment — relies on `createdAt` field only).

#### `GET /api/customer/pre-service-requests`
- Purpose: list the calling customer's own active pre-service requests.
- Role check: `withAuth(..., ['customer'])`.
- Response 200: array of `{ preRmaCode, createdAt, firmName, productCount, firstProduct }`.

---

### `employee` (also usable by `firmAdmin` unless noted)

#### `GET /api/employee/service-requests`
- Purpose: list all service requests (RMAs) for the caller's firm.
- Role: `['firmAdmin', 'employee']`.
- Response 200: array of full service-request objects (see shape under `GET .../[id]` below — same aggregation pipeline), each with `collectible: {...}` breakdown attached and `payments: []`.

#### `POST /api/employee/service-requests`
- Purpose: create a new service request (RMA).
- Role: `['firmAdmin', 'employee']`.
- Body: `{ contactId: string (required), servicedProducts: array (required, non-empty), billReferenceNo?: string, billImageUrl?: string, overallServiceCharge?: number, preRmaCode?: string }`.
  - Each `servicedProducts[i]`: `{ productId, productName, modelNo, companyId, companyName, quantity, items: [{ serialNumber, problemDescription, purchaseDate?, inWarranty, waterDamage?: boolean, physicalDamage?: boolean, serviceCharge? }] }`. The two damage ticks are off when absent.
- Response 201: `{ id: string, rmaCode: string }`.
- Response 500: `{ error, details }` — includes plan-limit errors ("You have reached the 100 service requests limit for the Basic plan this month.").
- Side effects: generates & uploads RMA slip PDF (`rmaSlipUrl`), increments firm `monthlyRequestCount`, deletes linked `preRmaCode` doc if provided, sends WhatsApp `rma_generation` template (if enabled) with the PDF as a document attachment.

#### `GET /api/employee/service-requests/{id}`
- Purpose: fetch one service request by id.
- Role: `['firmAdmin', 'employee']`.
- Path params: `id` (Mongo ObjectId string).
- Response 200 — full shape (from aggregation pipeline):
  ```
  {
    id, rmaCode,
    requesterInfo: { _id, name, phone, address, email, type },
    servicedProducts: [{ productId, productName, modelNo, companyId, companyName, quantity,
       items: [{ serialNumber, problemDescription, purchaseDate, inWarranty, waterDamage, physicalDamage, serviceCharge, status, closedAt, serviceCenterStatus }] }],
    billReferenceNo, billImage, status,
    statusUpdates: [{ id, status, updatedAt, updatedBy, details, editedAt, editedBy }],
    serviceCenterStatusUpdates: [{ id, status, updatedAt, updatedBy, details }],
    createdBy, createdAt, updatedAt,
    overallServiceCharge, rmaSlipUrl, finalChallanUrl,
    payments: [{ _id, amount, paymentMode, paymentReference, notes, collectedAt, collectedByUserId, collectedByName }],
    contactId,
    collectible: { serviceCharge, courierCharge, otherCharges, amountDue, amountCollected, balanceDue, companyBorne, docketOutbound[], returnDetails[] }
  }
  ```
- `collectible.companyBorne` is what the company pays itself (entries with `details.chargeTo: "company"`). It is in none of the other figures.
- `payments[].collectedByName` is the staff member who took the payment; it is left out when that user no longer exists.
- Response 404 if not found/not this firm.

#### `PUT /api/employee/service-requests/{id}`
- Purpose: edit RMA header info (contact, products list, bill ref, overall charge) — NOT status.
- Role: `['firmAdmin', 'employee']`.
- Body: `{ contactId, servicedProducts, billReferenceNo, overallServiceCharge }` (same product/item shape as create; item serial renames are detected and back-filled into status-update history). Only `serialNumber, problemDescription, purchaseDate, inWarranty, waterDamage, physicalDamage, serviceCharge` of an item (and the product's names / ids, which must belong to the caller's firm) are editable here. `waterDamage` / `physicalDamage` keep the stored value when the item leaves them out (the mobile app does not send them). An item's `status`, `closedAt` and service-center fields in the body are ignored and kept from the stored item; closing needs the customer's OTP via the status routes. 400 for a product/company of another firm.
- Response 200: `{ message: "Update successful" }`.
- Response 409, nothing saved:
  - A unit on a transport challan that has not received it back keeps its serial number and stays on the RMA: `<serial> is out on transport challan <no>. Receive it on the challan first, then correct its serial number.`, or for a challan that is not sent yet `<serial> is on transport challan <no>, which has not been sent yet. Remove it from the challan first, then correct its serial number.` (when the unit is left out of the list the message ends `then remove it from the service request.`).
  - A unit that is left out of the list and whose status is not `in_for_service`, or that still has a live status entry, is not removed: `<serial> is <Status>. Undo its status changes before removing it from the service request.` So a closed unit cannot be removed and added again as a new one.
  - A serial that already has trips on a transport challan of this RMA is not given to another unit.
  - An edit that leaves such units as they are is saved as before (the forms post the whole list back).
- A corrected serial of a unit whose trips are all received is carried, in the same transaction as the RMA, to its repair cycles, its transport challan lines and its replacement stock records, so the challan lock and the Reopen checks still find the unit.
- The RMA's overall `status` is worked out again from its units after every edit (units can be added or removed here).
- Side effects: regenerates RMA slip PDF (a new file with a new link, see PDF note below), appends an `informationUpdated` status-update log entry, sends WhatsApp `service_request_info_update_rma` template (if enabled).

#### Status rules (all status routes and the transport challan)
One set of rules, in `lib/utils/service-status-rules.ts`, is checked on the server for every status change, whoever makes it. Everything is checked before the OTP is verified or replacement stock is taken, so a refused change never uses up the customer's OTP.
- Allowed next status: `in_for_service` → `in_house_repair`, `gone_for_service`, `same_day_replacement`, `rejected_for_service`. `in_house_repair` → `gone_for_service`, `closed`, `same_day_replacement`, `rejected_for_service`. `gone_for_service` → `back_from_service`, `same_day_replacement`. `back_from_service` → `closed`, `gone_for_service`, `in_house_repair`, `same_day_replacement`, `rejected_for_service`. `closed`, `rejected_for_service` and `same_day_replacement` are final. A close with `resolution: 'replaced'`, non-empty `details.replacements` or a `details.replacementStockId` is judged and stored as `same_day_replacement`.
- The same status is not recorded twice; correct the existing entry with `PUT .../status/{statusUpdateId}`, or take it back with `undo-status`.
- A unit on a transport challan that has not been received back (`item.onChallan = { challanNumber, challanId, sent }` on the GET responses) is moved only by the challan. From the status routes the only change accepted for it is `same_day_replacement`.
- Details: amounts must be numbers ≥ 0; `gone_for_service` needs `details.serviceCenterName`; `rejected_for_service` needs `details.reason` (or `notes` / `remarks`); `same_day_replacement` needs `details.replacementStockId` or `details.replacements[0].newSerial`.
- Optional details, checked only when they are sent (400 when wrong). Every value is a plain value except the two lists `partsAndServices: [{ name, cost }]` and `replacements: [{ oldSerial, newSerial }]`:
  - Who pays: `chargeTo`: `"customer"` | `"company"` (absent = customer), `chargeToReason`. Amounts of a `"company"` entry are not billed to the customer. The unit's intake estimate (`item.serviceCharge`) is billed until a repair, return or closing entry of that unit names `"company"`, or names `"customer"` with a service amount above 0; `overallServiceCharge` is billed until that is so for every unit. Once any unit's charge is known this way, a `rejected_for_service` unit's estimate is no longer billed either. A service amount on an entry without `chargeTo` takes all intake estimates of the RMA off the bill.
  - Carrier: `dispatchMode` (`gone_for_service`) / `receiveMode` (`back_from_service`): `"courier"` with `courierName`, `docketNumber`, or `"hand_carry"`, which needs `personName`. Charges: `outboundCourierCharge`, `inboundCourierCharge`.
  - Repair: `partsAndServices` on `in_house_repair` and `back_from_service`. When the list has lines, the server sets the billed amount to their sum: `repairCharge` for in-house work, `serviceChargeOnReturn` (and its copy `repairCost`) for a return. The bill is always worked out from those amounts, not from the lines.
  - Damage found: `waterDamage`, `physicalDamage` on `in_house_repair` and `back_from_service`. A set flag also marks the unit; it never unmarks it (that is done with `PUT /api/employee/service-requests/{id}`).
  - `informCustomer` on `back_from_service`: the customer's WhatsApp says the amount (see the side effects of the item status route).
  - Who takes the product, on a final status: `handoverMode`: `"person"` with `receivedByName`, `receivedByPhone`, or `"courier"` with `handoverCourierName`, `handoverDocketNumber`.
- A service center typed in a `gone_for_service` change (`serviceCenterName` without `serviceCenterId`) is saved in the firm's service contacts, or found there by phone or by name (any case; a placeholder such as `NA` or `0` is not taken as a phone), and its id is stored in `details.serviceCenterId`. Only with the Service Centers module, not in a dry run. When it cannot be saved the status change goes through without the id.
- Replacement stock: a `details.replacementStockId` is checked with the rules, so also in the dry run and before the OTP is used. 400 when it is not a valid id, 400 `The same replacement unit is chosen for <a> and <b>. Pick a different unit for one of them.` when one batch names it twice, 403 `FEATURE_DISABLED` when the firm does not have the stock module, 409 `That replacement unit is no longer available. Pick another one.` (`code: stock_unavailable`) when the unit is not on the shelf (used, unrepaired, away on a transport challan, another firm's). The same 409 is answered when someone else takes the unit between the check and the save; units already taken for the same batch go back to the shelf.
- Keys the server writes itself are dropped from the `details` of a status change sent by a client: `reversed`, `voided`, `reversedAt`, `reversalReason`, `reversedByUserId`, `reversalOfReceiveAt`, `chargeSource`, `challanNumber`, `batchTotalCourierCharge`, `batchItemCount`, `carriedFromUpdateId`, `stockRecordId`, `undoOfUpdateId`. `item`, `from`, `to` and `requestedStatus` are always set by the server.
- Errors: 409 `{ error, errors: [{ serialNumber, code, reason }] }` when the rules refuse the change (`code`: `not_allowed`, `same_status`, `terminal`, `on_challan`, `stock_unavailable`), 400 for bad details, an unknown status or two changes for one unit, 404 for a unit that is not on the RMA, 409 when the RMA was changed by someone else between the check and the save. In a batch nothing is saved unless every change passes. A `not_allowed` reason says what is allowed instead: `<serial>: A unit that is <From> cannot be moved to <To>. It can be moved to: <Status>, <Status>.` (clients should match only the first sentence).

#### `PUT /api/employee/service-requests/{id}/batch-status-update`
- Purpose: update status of multiple items on one RMA at once (e.g. bulk closing).
- Dry run: `{ updates, checkOnly: true }` checks the changes against the status rules and answers `{ ok: true, needsOtp }` or the error, without saving anything. The web form calls it before it sends the OTP.
- Role: `['firmAdmin', 'employee']`.
- Body: `{ updates: [{ serialNumber, newStatus, details }] (required, non-empty), otp?: string }`. `otp` required if any `newStatus` is terminal (`closed`, `rejected_for_service`, `same_day_replacement`).
- Response 200: `{ message: "Batch status update successful." }`.
- Response 400 if the OTP is missing/invalid/expired/for other items (**was 401**), 429 after 5 wrong guesses (the code is then discarded and a new one must be sent), 404 request or item not found.
- Side effects: same as single-item update (see below) but batched (one payment row per unit whose `details.amountCollectedNow > 0`); regenerates delivery challan PDF and sends WhatsApp `delivery` template if any item reaches terminal status; otherwise sends combined `service_request_item_update` message. When a batch has both, that message is also sent for the returned units whose charges the customer is to be told (`informCustomer`).

#### `PUT /api/employee/service-requests/{id}/items/{serialNumber}/status`
(also exported as `PATCH`, identical handler)
- Purpose: update a single item's status (the core service workflow action: in_house_repair, gone_for_service, back_from_service, closed, rejected_for_service, same_day_replacement, etc.).
- Role: `['firmAdmin', 'employee']`.
- Path params: `id`, `serialNumber`.
- Body: `{ status: string (required), details: object (required), otp?: string, repairCost?: number, replacementDetails?: { newSerial: string } }`. `otp` required for terminal statuses. `details.replacementStockId` (optional, inside `details`) auto-consumes a replacement-stock item and records `details.replacements`. A `challanId` in the body is no longer read: a transport challan line is received on the challan only.
- Extras: `repairCost` (stored as the unit's `serviceCharge`) and `replacementDetails.newSerial` (the unit's corrected serial; its history entries follow it). Sent with the status the unit already has, they are saved without a status change and without a history entry. They are checked before anything is saved, so a refusal leaves the status alone too: 409 `<serial> is <Status>, which is final. Its repair cost and serial number can no longer be changed here. Reopen the unit first.` when the unit is final and the call changes no status; 409 with the transport challan message when a challan holds the unit (also when the same call carries an allowed status change such as a replacement); `newSerial` follows the serial rules of `PUT /api/employee/service-requests/{id}`.
- Response 200: `{ message: "Item status and details updated successfully." }`.
- Response 400 on bad/missing/expired OTP (**was 401**), 429 after 5 wrong guesses, 404 not found. `repairCost` must be a non-negative number.
- Side effects: closing with `resolution: 'replaced'` (or non-empty `details.replacements`) is auto-remapped to `same_day_replacement` status internally (so the defective unit stays challan-eligible); regenerates delivery-challan PDF and sends WhatsApp `delivery` template on terminal status, or `service_request_item_update` template on non-terminal status (both gated by `firm.enableWhatsApp`); for a `back_from_service` entry with `details.informCustomer` set, paid by the customer and with an amount above 0, the unit's line in that message ends with `, charges Rs. <repair + return courier charge>`; auto-records a payment row if `details.amountCollectedNow > 0`.

#### `POST /api/employee/service-requests/{id}/items/{serialNumber}/undo-status`
- Purpose: take back the unit's last status change (Undo). For a unit that is `closed`, `same_day_replacement` or `rejected_for_service` this is a Reopen.
- Role: `['firmAdmin', 'employee']`; a Reopen is done only for a firm admin (or the owner), anyone else gets 403 `Only a firm admin can reopen a unit that is <Status>.`
- Body: `{ reason: string (required, at most 500 characters), expectedStatus?: string }`. `expectedStatus` is the status the user saw: when the unit is no longer in it, 409 and nothing is undone, so a second try after a lost answer cannot take back one status more. 400 `Give the reason for undoing this status.` when it is missing or blank.
- Response 200: `{ message, serialNumber, undoneStatus, restoredStatus, reopened }`.
- Effect: the history entry stays but is marked `details.reversed` / `details.voided` (with `reversalReason`), so its charges stop counting; the unit returns to the entry's `details.from`; an `informationUpdated` entry records who undid it and why. When the entry that had put the unit into that status was itself struck out since (its transport challan was deleted or the line removed, or its receive was reversed), the unit returns instead to the status of its newest remaining live entry, or to `in_for_service`. A reopened replacement returns its unit to replacement stock and removes the serial link; the delivery challan is regenerated, or removed when no final unit is left. Payments are not touched.
- The unit, the entry, the note, the overall status and the replacement unit going back to stock are saved in one transaction: either all of it or nothing, so a failed undo can simply be tried again. The serial link and the delivery challan follow after the save and never take it back.
- Response 409: nothing to undo (unit as taken in), the history does not show how the unit got its status, the entry was written by a transport challan (undo the receive on the challan), the unit is on an open transport challan, the faulty unit has since been put on a transport challan, or (Reopen) it has since been received from the service center (undo the receive on the challan first). A Reopen is not held back by a challan that still lists the unit: the unit is live again afterwards and the challan then holds it as usual.

#### `POST /api/employee/service-requests/{id}/bill-preview`
- Purpose: the bill of one unit as it will be with what is typed in a closing form. The mobile app shows it, so the amounts are worked out only on the server. Nothing is saved.
- Role: `['firmAdmin', 'employee']`.
- Body: `{ serialNumber: string (required), entry?: { status: 'closed'|'same_day_replacement', details: object }, waiting?: [{ serialNumber, newStatus, details }], withoutEntryId?: string }`. `entry` is the closing entry as typed so far (`totalAmount` or `customerPayableCharge`, `chargeTo`, `chargeToReason`). `waiting` are changes picked on other units and not saved yet (at most 500). `withoutEntryId` is the history entry being edited: the estimate is judged as if it were not there.
- Response 200: `{ bill: { lines: [{ label, detail, amountText, payer, pending, editId }], customerTotal, companyBorne, overallEstimate, rmaTotal, received, balance }, estimateOnBill: boolean, estimateLeftOff: number }`. `estimateOnBill`: an estimate from intake is on the bill and a charge typed now takes its place. `estimateLeftOff`: an estimate that is not billed while nothing stands in its place.
- Response 400 for a body it cannot read, 404 when the request or the unit is not found.

#### `POST /api/employee/service-requests/{id}/payment`
- Purpose: record a customer payment against an RMA's collectible balance.
- Role: `['firmAdmin', 'employee']`.
- Body: `{ amount: number (required, >0), paymentMode: 'cash'|'upi'|'card'|'bank_transfer'|'cheque'|'other' (required), paymentReference?: string, notes?: string }`.
- Response 200: `{ message: "Payment recorded successfully.", payment: {...}, breakdown: {...CollectibleBreakdown...} }`.
- Side effects: an RMA that has a delivery challan and a unit in a final status gets a new one, since it prints the amount received and the balance. The payment stands when the PDF cannot be made.
- Response 400: `{ error }` on invalid amount/mode.

#### `POST /api/employee/service-requests/{id}/resend-notification`
- Purpose: resend the most recent (or a specific) WhatsApp notification for this RMA.
- Role: `['firmAdmin', 'employee']`.
- Body (optional): `{ targetStatus?: string }` — if omitted, resends for the latest status update. With `targetStatus` only the units that reached that status in the latest save with it are told. The text is built from the stored entry, so it reads like the first message (with the amount as it is now, if the entry was edited). After a save with closed and returned units the latest update is two messages, as at first: `delivery`, and `service_request_item_update` with the charges.
- Response 200: `{ message: "WhatsApp notification resent successfully." }`.
- Response 400: `{ error }` — e.g. "Requester does not have a phone number.", "WhatsApp messages are disabled for this firm.", "Status 'X' has not been reached for this request.". A status whose entry was undone or reopened does not count as reached, and is not sent again.

#### `POST /api/employee/service-requests/{id}/send-otp`
- Purpose: generate & WhatsApp-send an OTP required to move item(s) to a terminal status.
- Role: `['firmAdmin', 'employee']`.
- Body: `{ serialNumbers: string[] (required, non-empty) }`.
- Response 200: `{ message: "OTP sent successfully." }`. OTP valid 5 minutes. It covers the serial numbers it was sent for: the units then closed must all be among them (closing only some of them is accepted).
- Response 404 for a serial that is not on the RMA, 409 for a unit that is already final.
- Response 400: `{ error }` if contact/phone missing.

#### `PUT /api/employee/service-requests/{id}/status/{statusUpdateId}`
- Purpose: edit the `details` of a previously-recorded status-update log entry (audit correction, not a new status change).
- Role: `['firmAdmin', 'employee']`.
- Path params: `id`, `statusUpdateId`.
- Body: `{ details: object }`.
- Response 200: `{ message: "Status update edited successfully. Delivery challan regenerated when applicable." }`.
- What the server recorded about the change is kept from the stored entry whatever the body sends: the server-written keys listed under "Status rules" plus `from`, `to`, `requestedStatus` and `replacementStockId`; `details.item` is kept when the body leaves it out. So an edit cannot undo an entry, move it to another challan or stock unit, or take it away from its unit.
- Apart from that `details` replaces the stored details. These keys are kept as stored when the body leaves them out (the mobile app does not send them back); sent empty, they are cleared: `partsAndServices`, `repairCharge`, `totalAmount`, `chargeTo`, `chargeToReason`, `informCustomer`, `dispatchMode`, `receiveMode`, `personName`, `handoverMode`, `receivedByName`, `receivedByPhone`, `handoverCourierName`, `handoverDocketNumber`, `waterDamage`, `physicalDamage`, `notes`. `repairCharge` and `totalAmount` are not put back when `partsAndServices` is sent.
- Repair lines and the billed amount of an `in_house_repair` / `back_from_service` entry stay together: lines sent, the amount is their sum; an empty list sent, the amount of the removed lines goes too unless another amount is sent; no list sent, the amount sent is billed, and when the kept lines no longer add up to it they become one line with all their names and that amount.
- Amounts (numbers or numeric text, at least 0), the list and the optional details listed under "Status rules" are checked: 400 with the reason, nothing saved. A wrong value the entry already had does not stop the edit.
- A damage flag that is newly set on an `in_house_repair` / `back_from_service` entry also marks the unit.
- Giving the unit another serial here (`details.item` or `details.replacements[0].oldSerial`) follows the serial rules of `PUT /api/employee/service-requests/{id}`: 409 while a transport challan holds the unit, carried to its trips otherwise. 409 `This entry was undone and can no longer be edited.` for an undone entry. 409 `This service request was changed by someone else just now. Refresh it and try again.` when the RMA changed while the edit was being saved.
- Side effects: may flip an item's stored status between `closed`/`same_day_replacement` if `details.resolution === 'replaced'`; regenerates the delivery challan PDF if the RMA has terminal items or a prior challan URL.

#### `POST /api/employee/service-requests/bulk-update-pdfs`
- Purpose: regenerate RMA-slip/delivery-challan PDFs for **all other** requests belonging to the same contact (used after a contact's details change).
- Role: `['firmAdmin', 'employee']`.
- Body: `{ contactId: string (required), currentServiceId: string (required) }`.
- Response 200: `{ message: "Successfully updated PDFs for N other service requests." }`.
- Only this firm's contact and requests are touched; `500 { error: "Could not find firm or contact details." }` if the contact isn't this firm's. The request in `currentServiceId` is left alone. (Before this was fixed, the route swapped the firm id and request id and always answered that error.)

---

### `firm-admin`

Most routes here allow both `firmAdmin` and `employee` unless stated otherwise; exact role arrays given per route.

#### Companies
- `GET /api/firm-admin/companies` — Role `['firmAdmin','employee']`. List companies for firm. Response: `[{ id, name, address, contact, email, website }]`.
- `POST /api/firm-admin/companies` — Role `['firmAdmin','employee']`. Body: `{ name (required), email, contact, address, website }`. Response 201: created company object (with `id`). 409 if company name already exists for this firm.
- `PUT /api/firm-admin/companies/{id}` — Role `['firmAdmin','employee']`. Body: `{ name (required), email (required), contact?, address?, website? }`. Response: `{ message: "Company updated successfully." }`.
- `GET /api/firm-admin/companies/{id}/common-details` — Role `['firmAdmin','employee']`. Returns `company.commonStatusDetails` object (arbitrary map of status→field→value[] — "common/frequent values" autocomplete data), or `{}`.
- `POST /api/firm-admin/companies/{id}/common-details` — Role `['firmAdmin','employee']`. Body: `{ status: string (required), details: object (required) }`. Merges new values into the per-status detail arrays (dedup). Response: `{ message: "Common details updated successfully." }`.

#### Contacts (customers/dealers per firm)
- `GET /api/firm-admin/contacts` — Role `['firmAdmin','employee']`. Returns all `contacts` docs for firm (excludes `type: 'service_center'`). Full `Contact` objects: `{ _id, firmId, name, phone, type: 'customer'|'dealer', email, address, createdAt }`.
- `POST /api/firm-admin/contacts` — Role `['firmAdmin','employee']`. Body: `{ name (required), phone (required), type (required: 'customer'|'dealer'), email?, address? }`. Response 201: created contact.
- `PUT /api/firm-admin/contacts` — Role `['firmAdmin','employee']`. **No `[id]` in path** — id is in body: `{ contactId: string (required), name, phone, email, address, type }`. Response: `{ message: "Contact updated successfully." }`.

#### Deleted logs
- `GET /api/firm-admin/deleted-logs` — Role `['firmAdmin']` only. Returns `[{ id, rmaCode, requesterName, deletedAt, deletedBy }]` — audit trail of deleted service requests.

#### Direct stock bills (selling replacement stock directly, no RMA)
- `GET /api/firm-admin/direct-stock-bills` — Role `['firmAdmin','employee']`. Returns `DirectStockBillDisplay[]`: `{ id, billNumber, customerName, customerPhone, productName, modelNo, serialNumber, totalAmount, paymentMode, invoiceUrl, createdAt, createdByName }`.
- `POST /api/firm-admin/direct-stock-bills` — Role `['firmAdmin','employee']`. Body: `{ stockItemId (required), customerName (required), customerPhone (required), alternatePhone?, customerAddress?, customerGstNumber?, billDate?, unitPrice (required, ≥0), discount?, taxPercent?, roundOff?, paymentMode (required: 'cash'|'upi'|'card'|'bank_transfer'|'e_fund_transfer'|'cheque'|'credit'|'other'), paymentReference?, notes? }`. Response 201: `{ message, billNumber, invoiceUrl }`. 400 on validation errors (listed prefix-matched). Side effects: marks the `replacementStock` item `used`, generates invoice PDF, sends WhatsApp bill notification if `firm.enableWhatsApp`.
- `GET /api/firm-admin/direct-stock-bills/{id}` — Role `['firmAdmin','employee']`. Returns `DirectStockBillDetail` (superset of Display, plus stockItemId, companyName, alternatePhone, customerAddress, customerGstNumber, billDate, unitPrice, discount, taxPercent, roundOff, paymentReference, notes). 404 if not found.
- `PUT /api/firm-admin/direct-stock-bills/{id}` — Role `['firmAdmin','employee']`. Same body shape as POST minus `stockItemId`. Response: `{ message: "Bill updated and invoice regenerated successfully.", bill: DirectStockBillDetail }`.
- `DELETE /api/firm-admin/direct-stock-bills/{id}` — Role `['firmAdmin','employee']`. Response: `{ message: "Bill deleted and stock item restored to available." }`. Side effects: deletes invoice PDF from storage, restores linked stock item to `available`.

#### Employees
- `GET /api/firm-admin/employees` — Role `['firmAdmin']` only. Returns array of `User` (minus password) with `id`, `status` defaulted `"active"`, `createdAt` defaulted.
- `POST /api/firm-admin/employees` — Role `['firmAdmin']`. Body: `{ name (required), email (required), password (required), phone? }`. Response 201: created employee (no password). 409 if email exists. Enforces plan limits: basic=2, advanced=5 employees.
- `PUT /api/firm-admin/employees/{id}` — Role `['firmAdmin']`. Body: `{ name (required), email (required), phone? }`. Response: `{ message: "Employee updated successfully." }`.
- `PUT /api/firm-admin/employees/{id}/password` — Role `['firmAdmin']`. Body: `{ password: string (required) }`. Response: `{ message: "Employee password updated successfully." }`.
- `PUT /api/firm-admin/employees/{id}/status` — Role `['firmAdmin']`. Body: `{ status: 'active'|'inactive' (required) }`. Response: `{ message: "Employee status updated to <status>." }`.

#### Engineers (on-site field staff)
- `GET /api/firm-admin/engineers` — Role `['firmAdmin','employee']`. Returns `users` docs with `role: 'engineer'` for the firm (password excluded).
- `POST /api/firm-admin/engineers` — Role `['firmAdmin']` only. Body: `{ name, phone, email?, password, address?, area?, pincode? }`. Response: `{ success: true, id: <ObjectId> }`. 400 if phone/email already used.
- `PATCH /api/firm-admin/engineers/{id}` — Role `['firmAdmin']`. Body (all optional except must end with valid name+phone): `{ name?, phone?, email?, address?, area?, pincode?, password? (≥6 chars if provided) }`. Response: `{ success: true, message: "Engineer details updated successfully." }`.
- `DELETE /api/firm-admin/engineers/{id}` — Role `['firmAdmin']`. Response: `{ success: true, message: "Engineer deleted successfully." }`. Blocked (400) if engineer has active (`status not in [closed,cancelled]`) on-site assignments.
- `PATCH /api/firm-admin/engineers/{id}/status` — Role `['firmAdmin']`. Body: `{ status: 'active'|'inactive' (required) }`. Response: `{ success: true, message: "Engineer marked as <status>." }`.

#### Notifications
- `GET /api/firm-admin/notifications` — Role `['firmAdmin']`. **Legacy feed**, kept for older app versions; same data as `GET /api/notifications` (the caller's own notifications plus the firm-wide ones from before per-user delivery), last 20, in the old shape: `{ _id, firmId, message, type, isRead, createdAt }[]`. Prefer `/api/notifications`.
- `PATCH /api/firm-admin/notifications` — Role `['firmAdmin']`. Legacy. Body: `{ notificationId: string (required) }`. Marks one of the caller's own notifications read (no-op for anyone else's). Response: `{ success: true }`.

#### Pre-service requests (viewing a customer's draft)
- `GET /api/firm-admin/pre-service-requests/{code}` — Role `['firmAdmin','employee']`. `code` = preRmaCode. Returns the pre-service-request doc plus `customerDetails: { _id, name, email, phone }`. 404 if invalid/expired code.

#### Products / products-with-company
- `POST /api/firm-admin/products-with-company` — Role `['firmAdmin','employee']`. Body: `{ productData: { name, modelNo, category, warranty, serviceCharge }, companyData: { id? } | { name, email, contact, address, website? } }` — creates a company inline if `companyData.id` absent. Response 201: `{ id, name, modelNo, category, warranty, serviceCharge, companyId, firmId, createdAt }`.
- `GET /api/firm-admin/products` — Role `['firmAdmin','employee']`. Returns `[{ id, name, modelNo, category, companyId, companyName, firmId, warranty, serviceCharge }]`.
- `POST /api/firm-admin/products` — Role `['firmAdmin','employee']`. Body: `{ name, modelNo, category, companyId (required, must exist), warranty?, serviceCharge? }`. Response 201: created product with `id`. 409 possible via generic error text match.
- `PUT /api/firm-admin/products/{id}` — Role `['firmAdmin','employee']`. Body: `{ name, modelNo, category, companyId (required, must exist), warranty?, serviceCharge? }`. Response: `{ message: "Product updated successfully." }`.

#### Replacement stock
- `GET /api/firm-admin/replacement-stock` — Role `['firmAdmin','employee']`. Query params: `productId?`, `status?` (`'available'` filters to available only + optional `productId`; anything else returns ALL items for the firm). Response: `ReplacementStockItemDisplay[]` (see model — includes `usedInRma`, `usedInDirectBill`, `directBillInvoiceUrl`, etc. when `status` query omitted).
- `POST /api/firm-admin/replacement-stock` — Role `['firmAdmin','employee']`. Body: `{ productId (required), serialNumbers: string[] (required, non-empty) }`. Response 201: `{ message: "N replacement stock item(s) added successfully." }`. 409 if any serial already exists; 400 for bad product/serials.
- `DELETE /api/firm-admin/replacement-stock/{id}` — Role `['firmAdmin','employee']`. Response: `{ message: "Replacement stock item deleted successfully." }`. 404 if not found; 400 if item already `used`.

#### Reports
- `GET /api/firm-admin/reports/collections` — Role `['firmAdmin']`. **Deprecated**: kept for phones with an older app version; the website and the current app have no Collections screen (payments and who took them are on each service request). Query: `from?`, `to?` (ISO date strings). Response:
  ```
  { totalCollected, paymentCount, byPaymentMode: {mode: amount}, byCustomer: [{customerName, phone, total, payments}], payments: [{rmaCode, customerName, phone, amount, paymentMode, paymentReference, notes, collectedAt, collectedBy, amountDue, balanceDue}] }
  ```
- `GET /api/firm-admin/reports/daily` — Role `['firmAdmin']`. No params (always "today", server local time). Response:
  ```
  { newRequests: [{rmaCode, customerName, productsSummary}], todaysUpdates: [{rmaCode, serialNumber, productName, newStatus, updatedBy}] }
  ```

#### Service contacts (service centers a firm ships to)
- `GET /api/firm-admin/service-contacts` — Role `['firmAdmin','employee']`. Returns `ServiceContact[]`: `{ _id, firmId, name, phone, email?, address, createdAt, legacyContactId? }`. Auto-migrates legacy `contacts` with `type:'service_center'` into `service_contacts` collection on first read. `phone` can be an empty string: a center typed in the Gone for Service form is saved here without one when none was typed. Such a center has no portal login and gets no "challan sent" notice.
- `POST /api/firm-admin/service-contacts` — Role `['firmAdmin','employee']`. Body: `{ name (required), phone (required), email?, address? }`. Response 201: created contact. 400 if name/phone missing.

#### Service requests
- `DELETE /api/firm-admin/service-requests/{id}` — Role `['firmAdmin','employee']`. Response: `{ message: "Service request deleted successfully." }`. Side effects: moves doc to `deletedServiceRequests` collection (with `deletedAt`, `deletedBy`), deletes associated RMA-slip/delivery-challan PDFs from storage.

#### Transactions
- `GET /api/firm-admin/transactions` — Role `['firmAdmin']` only. Returns raw `transactions` docs for the firm, newest first (subscription payment history).

#### Transport challans (shipping items to/from external service centers)
- `GET /api/firm-admin/transport-challans` — Role `['firmAdmin','employee']`. Returns raw `transportChallans` docs, newest first.
- `POST /api/firm-admin/transport-challans` — Role `['firmAdmin','employee']`. Body: `{ serviceCenterId (required), serviceCenterName, items: [{ serviceRequestId, rmaCode, customerName, serialNumber, productName, modelNo, problemDescription, status }] (required, non-empty), notes?, weight? }`. Response 201: created challan doc (with `pdfUrl` if auto-generation succeeded). Blocks (500, message lists blocked serials) if a serial is already on another open/non-closed-RMA challan.
- `PUT /api/firm-admin/transport-challans/{id}` — Role `['firmAdmin','employee']`, but **only `firmAdmin` may edit `items` once challan status is not `open`** (403 for employee otherwise). Body: `{ items?, serviceCenterId?, serviceCenterName?, notes?, weight? }`. Response: `{ message: "Challan updated and PDF regenerated successfully." }`. Cannot remove already-received line items (must reverse-receive first).
- `DELETE /api/firm-admin/transport-challans/{id}` — Role `['firmAdmin','employee']`. Response: `{ message: "Challan deleted successfully." }`.
- `PUT /api/firm-admin/transport-challans/{id}/status` — Role `['firmAdmin','employee']`. Body: `{ status: 'sent'|'closed' (required), logistics?: { mode: 'courier'|'hand_carry', courierName?, docketNumber?, personName?, totalCourierCharge? } }` — `personName` required if `mode==='hand_carry'` when status is `sent`. Response: `{ message: "Status updated successfully." }`. Side effects when `status==='sent'`: auto-transitions linked service-request items from `in_for_service`/`in_house_repair` to `gone_for_service` (no customer WhatsApp), allocates courier charge evenly across items. Each unit's history entry says who pays its share (`details.chargeTo`): the company for a unit in warranty with no water or physical damage marked and for a unit that is already final, the customer otherwise.
- `POST /api/firm-admin/transport-challans/{id}/regenerate-pdf` — Role `['firmAdmin','employee']`. No body. Response: `{ message: "PDF Generated", pdfUrl }`. Manually re-renders the challan PDF.
- `POST /api/firm-admin/transport-challans/receive` — Role `['firmAdmin','employee']`. Body: `{ items: [{ originChallanId, serialNumber, action: 'repaired'|'replaced'|'returned_unrepaired', repairCost, newSerialNumber, remarks }] (required, non-empty), logistics?: {mode, courierName?, docketNumber?, personName?, totalCourierCharge?} }`. Response: `{ message: "Items received successfully." }`. Side effects: marks challan items `received:true`; for terminal/replacement items, moves the returned unit into `replacementStock`; for active items, transitions status to `back_from_service`; allocates inbound courier + repair cost to each unit, with the same rule for who pays as when the challan is sent. Where staff had already marked the unit back by hand, amounts left at zero in the receive, their repair lines and the payer are taken from that entry.
- `POST /api/firm-admin/transport-challans/reverse-receive` — Role `['firmAdmin']` **only** (explicitly restricted, unlike sibling routes). Body: `{ challanId (required), serialNumber (required), reason? }`. Response: `{ message: "Received entry reversed successfully." }`. Runs inside a Mongo transaction; restores prior service-request status where safe, voids charge rows tied to that challan.
- `GET /api/firm-admin/transport-challans/stock` — Role `['firmAdmin','employee']`. Query: `search?` (matches serial number, RMA code, or replacement serials). Response: array of items eligible to ship to a service center: `{ serviceRequestId, rmaCode, customerName, productId, productName, modelNo, companyName, serialNumber, customerNewSerial, problemDescription, status, inWarranty, createdAt }`.

---

### `firms`

#### `GET /api/firms/{id}`
- Purpose: fetch a single firm's public-ish details (name/address/email/phone/type/subscription tier/expiry/monthlyRequestCount).
- Role: `['masterAdmin', 'firmAdmin', 'employee', 'customer']` — any authenticated user of those roles.
- Response 200: `{ name, address, email, phone, type, subscriptionTier, subscriptionExpiryDate, monthlyRequestCount }` (`_id` still present, not stringified — verify before relying on `_id` shape).
- Response 500: `{ error: "Firm not found." }` (note: not 404).

---

### `master-admin`

All routes below require role `['masterAdmin']` via `withAuth` **except** `approve-registration` and `inquiries`, which have **no `withAuth` wrapper at all** — flagged in the summary below.

#### Admins (firmAdmin accounts)
- `GET /api/master-admin/admins` — list all `firmAdmin` users. Response: `[{ id, name, email, phone, role, status, firmName, createdAt }]`.
- `PUT /api/master-admin/admins/{id}` — Body: `{ name (required), email (required), ...other User fields }`. Response: `{ message: "Admin updated successfully." }`.
- `PUT /api/master-admin/admins/{id}/password` — Body: `{ password (required) }`. Response: `{ message: "Admin password updated successfully." }`.
- `PUT /api/master-admin/admins/{id}/status` — Body: `{ status: 'active'|'inactive' (required) }`. Response: `{ message: "Admin status updated to <status>." }`. Side effects: cascades to the admin's firm and all its employees' status.

#### Approve registration
- `GET /api/master-admin/pending-registrations` — `['masterAdmin']`. Public firm / service-center sign-ups waiting for approval: `[{ userId, firmId, role, adminName, adminEmail, adminPhone, firmName, firmEmail, firmPhone, address, website, createdAt }]`.
- `POST /api/master-admin/pending-registrations/{userId}` — `['masterAdmin']`. Body `{ action: 'approve', subscriptionValidity?: months (1-120, default 30-day trial), initialPayment?: { amount, mode?, referenceId? } }` activates the user and firm and starts the subscription clock now; `{ action: 'reject', reason? }` keeps the records but the account can never sign in. 404 if the user is not pending.
- `POST /api/master-admin/approve-registration` — `['masterAdmin']` (the earlier "no auth" note is obsolete). Body: `{ inquiryId: string (required), ...same fields as /api/auth/register body }`. Response 201: `{ message: "Registration approved and account created successfully." }`. Side effects: creates the account via `handleRegistration`, marks the `inquiries` doc `status: 'resolved'`.

#### Customers
- `GET /api/master-admin/customers` — list all `customer` users (password excluded). Response: `User[]` with `id`.
- `PUT /api/master-admin/customers/{id}` — Body: `{ name (required), email (required), ... }`. Response: `{ message: "Customer updated successfully." }`.
- `PUT /api/master-admin/customers/{id}/password` — Body: `{ password (required) }`. Response: `{ message: "Customer password updated successfully." }`.
- `PUT /api/master-admin/customers/{id}/status` — Body: `{ status: 'active'|'inactive' (required) }`. Response: `{ message: "Customer status updated to <status>." }`.

#### Firms
- `GET /api/master-admin/firms` — list all `type:'distributor'` firms with admin info + employeeCount + computed `subscriptionStatus`. Response: array (see `getAllFirms` projection).
- `PUT /api/master-admin/firms/{id}` — Body: `{ name (required), email (required), address?, phone?, website?, type? }` (subscription-related fields silently stripped — use the dedicated subscription route). Response: `{ message: "Firm updated successfully." }`.
- `PUT /api/master-admin/firms/{id}/subscription` — Body: `{ subscriptionTier: 'basic'|'advanced' (required), subscriptionExpiryDate?: ISO string, enableWhatsApp?: boolean, accessibleTallyCollections?: string[] }`. Response: `{ message: "Firm subscription details updated successfully." }`. Side effects: cascades `active`/`inactive` status to all users of the firm.

#### Inquiries (public leads / registration requests)
- `GET /api/master-admin/inquiries` — **No `withAuth` wrapper** (no role check — auth quirk, flagged). Returns all `inquiries` docs, newest first.
- `PATCH /api/master-admin/inquiries` — **No `withAuth` wrapper** (same quirk). Body: `{ id (required), status (required) }`. Response: `{ message: "Inquiry updated successfully" }`. 404 if not found.

#### Notifications
- `POST /api/master-admin/notifications` — Role `['masterAdmin']`. Body: `{ firmId (required), message (required), type?: 'payment_reminder'|'system_alert' (default payment_reminder) }`. Creates one notification for **each active admin of that firm** (nobody else sees it). Response 201: `{ success: true, message: "Notification sent successfully" }`. 404 if the firm has no active admin.

#### Service centers
- `GET /api/master-admin/service-centers` — list all `type:'service-center'` firms with admin info. Response similar shape to firms list (`status` reflects the admin user's status).

#### Tally collections
- `GET /api/master-admin/tally-collections` — lists collection names in the separate Tally MongoDB database (`connectToTallyDatabase`), excluding `system.*`. Response: `string[]`.

#### Transactions (subscription payments, master-admin recorded)
- `GET /api/master-admin/transactions` — Query: `firmId` (required) → 400 if missing. Response: raw `transactions` docs for that firm, newest first.
- `POST /api/master-admin/transactions` — Body: `{ firmId (required), amount (required), paymentMode (required), bankTransactionId?, durationMonths (required) }`. Response 200: `{ success: true, message: "Payment recorded successfully", receiptUrl }`. Side effects: extends firm's `subscriptionExpiryDate` by `durationMonths` (from now if expired, else from current expiry), sets `subscriptionStatus: 'active'`, generates a PDF receipt.

#### Users (generic search across all roles)
- `GET /api/master-admin/users` — Query: `q?` (free-text search across name/email/phone/role). Response: `[{ id, name, email, phone, role, status, firmName }]` (password excluded).
- `PUT /api/master-admin/users/{id}/password` — Body: `{ password (required, ≥6 chars) }`. Response: `{ message: "Password updated successfully." }`. Works across ANY role (not role-restricted to a specific user type, unlike the admin/customer-specific password routes).

---

### `on-site` (field-engineer visits)

All routes wrapped by `withAuth`; exact roles per-route below. `actor` context passed to services = `{ id, role, firmId, name }` from the token.

#### `GET /api/on-site/requests`
- Role: `['firmAdmin', 'employee', 'engineer']`.
- Response 200: array of on-site request docs, each with `assignedEngineerName`, `assignedEngineerPhone`, `assignedEngineerArea`, `assignedEngineerPincode` fields merged in (falls back to snapshot fields on `assignmentDetails` if the engineer user record is missing). If caller is `engineer`, results are filtered to `assignedEngineerId === actor.id`.

#### `POST /api/on-site/requests`
- Role: `['firmAdmin', 'employee']` (an engineer holding the `on-site-create` permission may also create, but cannot assign while creating).
- Body: `{ customerDetails: { name (required), phone (required, valid 10-digit), address (required), alternatePhone?, pincode? }, productDetails: { name (required), model?, serialNumber?, problemDescription (required) }, billingDetails?: { billerName?, billingDate? (the day the customer bought it, not in the future), invoiceUrl? (from `POST /api/upload` with `type: "onsite"`), warrantyMonths? (0–120; the web and app forms no longer send it: the warranty period comes from the product catalogue, returned as `suggestedWarrantyMonths`) }, serviceType?, priority?, issueCategory?, siteDetails?, assignment?, notifyCustomer?, saveContact? }`.
  - `serviceType`: `repair` (default) | `maintenance` | `inspection` | `amc`. `priority`: `normal` (default) | `urgent`. `issueCategory`: `not_working` | `performance` | `noise_or_leak` | `physical_damage` | `display_or_controls` | `other` (or empty). The lists come from `GET /api/on-site/requests/options`.
  - `siteDetails`: `{ landmark?, mapLink? (http/https), contactName?, contactPhone? (10-digit), preferredTimeSlot?: 'anytime'|'morning'|'afternoon'|'evening' }`.
  - `assignment`: `{ engineerId, expectedVisitAt? (ISO), notes? }` — assigns while creating (same effects as the assign route; the engineer must be an active engineer of the firm). Office only.
  - `notifyCustomer`: `false` skips the WhatsApp messages to the customer (creation and assignment); the engineer is still told. Default `true`.
  - `saveContact`: `true` adds the customer to the firm's Contacts unless that phone number (in any spelling) is already there.
- Everything is validated before anything is saved: a bad value, a foreign invoice URL or an invalid engineer answers `400 { error }` and no ticket is created.
- Response 200: `{ success: true, id, ticketId, notificationSent, notificationReason?, assigned, assignmentError? }`. `ticketId` format `OS-<year>-<seq>`. If the ticket was saved but the assignment then failed, `assigned` is `false` and `assignmentError` says why.
- Side effects: notifies the firm admin(s) (title "Urgent on-site ticket" when urgent); sends the WhatsApp creation notice to the customer if `firm.enableWhatsApp` and `notifyCustomer` isn't `false`; with `assignment`, also the assignment notifications ("Urgent job assigned to you" for an urgent ticket).

#### `GET /api/on-site/requests/options`
- Role: `['firmAdmin', 'employee', 'engineer']`.
- Response: `{ whatsappEnabled, whatsappNote, firmName, serviceTypes, priorities, issueCategories: [{ value, label }], timeSlots: [{ value, label, startHour }] }` — what the new-ticket form offers, and whether the customer will actually get a WhatsApp message. A visit date plus a slot become `expectedVisitAt` at the slot's `startHour`.

#### `GET /api/on-site/requests/duplicates?phone=&serial=&excludeId=`
- Role: `['firmAdmin', 'employee', 'engineer']`.
- Response: `{ duplicates: [{ id, ticketId, status, customerName, productName, serialNumber, createdAt, matchedOn: ('phone'|'serial')[] }] }` — up to 5 open (not closed/cancelled) tickets of the firm for the same phone number (any spelling) or serial number (case-insensitive, at least 3 characters). `excludeId` leaves out the ticket being edited. A warning only: creating is never blocked.

#### `PATCH /api/on-site/requests/{id}`
- Purpose: edit customer/product/billing details of an open request.
- Role: `['firmAdmin', 'employee']`.
- Body: same shape as POST customerDetails/productDetails/billingDetails (all required fields as above), plus optionally `serviceType`, `priority`, `issueCategory`, `siteDetails`, `billingDetails.warrantyMonths` and `billingDetails.invoiceUrl`. **Fields that are not sent are left as they are** (so an older client can't wipe them); `siteDetails` is replaced as a whole when sent. 500 error if request already `closed`/`cancelled`.
- Response: `{ success: true, message: "On-site request updated successfully." }`.

#### `POST /api/on-site/requests/{id}/assign`
- Purpose: assign an engineer.
- Role: `['firmAdmin', 'employee']`.
- Body: `{ engineerId: string (required), expectedVisitAt?: ISO string, assignmentNotes?: string }`.
- Response: `{ success: true, message: "Engineer assigned successfully.", customerNotified, engineerNotified, notificationSent, notificationReason? }`.
- Side effects: sets status → `assigned`; sends WhatsApp to both customer and engineer if enabled.

#### `POST /api/on-site/requests/{id}/close`
- Purpose: close a job (engineer completes the visit).
- Role: `['engineer', 'firmAdmin', 'employee']`.
- Body: `{ otp?: string (required unless caller is firmAdmin, who can bypass), damagedItems?: [{ name, note? }], faultyParts?, replacedParts?, serviceCharge?, payment?: { mode: 'cash'|'online', amountCollected, reference?, screenshotUrl?, notes? }, resolutionSummary?, followUpRequired?: boolean, followUpNotes? }`.
- **What is due is worked out on the server** (`lib/utils/on-site-billing.ts`), never taken from the client:
  - A job that needed parts is billed exactly as the office approved it (the quotes on the received part requests). Sending a `serviceCharge` for such a job is refused.
  - Otherwise `serviceCharge` is what is due. An **engineer** can only charge once the warranty is checked and the product is out of warranty (400 otherwise); the office can charge freely.
- **Engineers** must send `damagedItems` (or `faultyParts`) and, whenever something is due, `payment`. Online payments need a `screenshotUrl` (uploaded via `POST /api/upload` with `type: "onsite"`); collecting less than the amount due needs `notes` saying why; `amountCollected` can't exceed the amount due. The office may close without recording a payment (the balance stays due).
- These checks run **before** the OTP is checked, so a mistake never uses up one of the customer's OTP attempts. Problems the caller can fix are `400 { error }`; a wrong or expired OTP and the like keep their earlier status codes.
- Stored on the ticket: `billing { source: 'parts_quote'|'service_charge'|'none', warranty, partsCost, serviceCharge, amountDue, parts }`, `payment { mode, amountDue, amountCollected, balance, reference?, screenshotUrl?, notes?, collectedByUserId, collectedAt }` (null when nothing was recorded), and `closureDetails.damagedItems`. `closureDetails.serviceCharge` still carries the amount due, for existing reports. Replaced parts are filled in from the received part requests unless given.
- Response: `{ success: true, message: "Request closed successfully.", fsrUrl, notificationSent, notificationReason? }`.
- Side effects: generates the Field Service Report PDF (`fsrUrl`) with the warranty check, parts, charges and payment; sends the WhatsApp closure message with the PDF if enabled; notifies the ticket's creator and the firm admin(s) with what was collected. The OTP has max 5 attempts (invalidated after) and is checked against `pendingOtp`.

#### `POST /api/on-site/requests/{id}/escalate`
- Purpose: escalate an on-site job to a full RMA (in-shop) flow.
- Role: `['firmAdmin', 'employee']` — office only; engineers get `403` (they request a part, or put the job on hold with a reason, and the office decides).
- Body: `{ reason: string (required), notes? }`.
- Response: `{ success: true, message: "Request escalated to RMA successfully.", escalationCode, notificationSent, notificationReason? }`. `escalationCode` format `RMA-<year>-<random6>`.
- Side effects: sets status → `on_hold`, `escalatedToRma` set; sends WhatsApp if enabled.

#### `POST /api/on-site/requests/{id}/otp`
- Purpose: generate + WhatsApp-send the OTP needed to close the job.
- Role: `['engineer', 'firmAdmin', 'employee']`.
- No body required.
- Response: `{ success: true, message: "OTP generated and sent to customer's WhatsApp.", notificationSent: true }`. OTP valid 15 min; resend cooldown 60s; max 3 resends.

#### `POST /api/on-site/requests/{id}/resend-notification`
- Role: `['firmAdmin', 'employee']`.
- Body (optional): `{ event?: 'created'|'assigned'|'closed'|'escalated' }` — auto-detected from current state if omitted.
- Response: `{ success: true, message: "WhatsApp notification resent successfully.", event, notificationSent: true }`.
- Response 400 for various not-yet-reached-state or disabled-WhatsApp errors.

#### `POST /api/on-site/requests/{id}/status`
- Purpose: manual status transition (excludes closing, which has its own flow).
- Role: `['engineer', 'firmAdmin', 'employee']`.
- Body: `{ status: OnSiteStatus (required, NOT 'closed' — rejected), notes?, holdReason? }`. `OnSiteStatus = 'open'|'assigned'|'engineer_en_route'|'work_in_progress'|'on_hold'|'awaiting_part'|'closed'|'cancelled'` (`awaiting_part` is set by the part-request flow, not by this route). Engineers are restricted to a defined transition graph (`open→assigned` not directly settable by anyone via this route in practice since assign has its own endpoint; engineer-allowed edges: `engineer_en_route→on_hold` (legacy tickets only), `work_in_progress→on_hold`, `on_hold→work_in_progress`. Engineers can no longer start work (or "start travel") through this route: work starts with `POST /api/on-site/requests/{id}/check-in`, which needs photos); firmAdmin/employee can set any of the non-closed `OPERATOR_EDITABLE_ON_SITE_STATUSES`.
- Putting a job `on_hold` (by anyone) **requires a reason**: send `holdReason` (or `notes`), at least 3 characters, otherwise `400 { error: "Give a reason for putting the job on hold." }`. It is stored as `closureDetails.holdReason`, logged, and included in the notification to the ticket's creator (and firm admin(s)).
- Response: `{ success: true, message: "Status updated successfully." }`.

#### `POST /api/on-site/requests/{id}/check-in`
- Purpose: the engineer has reached the customer and starts work. Moves the ticket `assigned` (or a legacy `engineer_en_route`) → `work_in_progress` and records the visit photos.
- Role: `['engineer']` only, and only for a ticket assigned to them.
- Body: `{ photos: [{ kind: 'serial'|'product'|'issue'|'other', url }], notes? }`. Serial number, product and issue photos are required (at least one of each); at most 20 photos. Each `url` must be a file already uploaded via `POST /api/upload` with `type: "onsite"` — URLs pointing anywhere else are rejected.
- Response 200: `{ success: true, message }`. 400 for validation problems (missing photo kinds, foreign URLs, not your ticket, already started); a repeated or simultaneous check-in is refused, so only one succeeds.
- Effects: stores `visit: { checkedInAt, checkedInByUserId, photos: [{ kind, url, uploadedAt }], notes? }` on the ticket (returned with `GET /api/on-site/requests`), adds a log entry, and notifies the ticket's creator.

#### Warranty check and part requests (on-site)
The engineer checks the warranty, then can ask for a part; the office prices it and sends it. While a part is being sorted out the ticket's status is `awaiting_part` (only one part request is open at a time). Errors the caller can fix are `400 { error }`.

Warranty rules (server-side, `lib/utils/on-site-warranty.ts`): out of warranty if the failure came from **water damage, physical damage or high voltage**, if the warranty period counted from the **sale date** is over (in warranty through the expiry day), or if there is **no invoice** (the office can override). The customer pays parts + service charge out of warranty and nothing in warranty. The decision is worked out on the server from the answers, never taken from the client.

- `POST /api/on-site/requests/{id}/warranty` — Role `['engineer']` (assigned, after starting work). Body: `{ saleDate: 'YYYY-MM-DD', warrantyMonths, exclusions: ('water_damage'|'physical_damage'|'high_voltage')[], noInvoice?, invoiceUrl?, evidencePhotos?: string[], notes? }`. An invoice photo is required unless `noInvoice`; at least one evidence photo when any exclusion is ticked. All photo URLs must come from `POST /api/upload` with `type: "onsite"`. Stored as `warranty` on the ticket. Refused once the office has priced a part or overridden the decision. Response: `{ success, decision, reasons, expiresOn }`.
- `POST /api/on-site/requests/{id}/warranty/override` — Role `['firmAdmin','employee']`. Body: `{ decision: 'in_warranty'|'out_of_warranty', reason (required) }`. Recorded as `warranty.override`; a priced part is recalculated (unless the office typed the amount) and the engineer is notified.
- `POST /api/on-site/requests/{id}/part-requests` — Role `['engineer']`. Body: `{ items: [{ name, quantity (1–99), notes? }] (1–20), notes?, photos?: string[] (max 5) }`. The warranty must be checked first. Ticket → `awaiting_part`; office notified. 201 `{ success, id }`.
- `POST /api/on-site/requests/{id}/part-requests/{partId}/quote` — Role `['firmAdmin','employee']`. Body: `{ partsCost, serviceCharge?, collectFromCustomer? (defaults from the warranty rule), notes? }`. Part → `quoted`; engineer told how much to collect. Can be repeated until the part is sent.
- `POST /api/on-site/requests/{id}/part-requests/{partId}/dispatch` — Role `['firmAdmin','employee']`. Body: `{ expectedAt?, notes? }`. Quoted → `sent`; engineer notified.
- `POST /api/on-site/requests/{id}/part-requests/{partId}/received` — Role `['engineer']`. Quoted or sent → `received`; ticket → `work_in_progress`; office notified.
- `POST /api/on-site/requests/{id}/part-requests/{partId}/cancel` — Roles `['engineer','firmAdmin','employee']`. Body: `{ reason }` (required for the office). The engineer can withdraw only before it is priced. The ticket goes back to `work_in_progress`.
- Related: a ticket that is `awaiting_part` can't be closed; if the office changes its status or it is escalated, the open part request is cancelled. `GET /api/on-site/requests` now also returns `suggestedWarrantyMonths` (from the firm's product catalogue, matched by name and model) and each ticket's `warranty` / `partRequests`.

---

### `profile`

#### `PUT /api/profile/update`
- Purpose: self-service profile edit for the logged-in user (any role).
- Role: `['firmAdmin', 'employee', 'customer', 'service-center', 'masterAdmin', 'engineer']` (all roles).
- Body: `{ name?, email?, phone?, phoneOtp?, password?, currentPassword?, address?, firmName?, firmAddress?, firmPhone?, firmWebsite? }` — all optional, only changed fields are written, all must be strings. **Changing `phone` requires `phoneOtp`** (the code sent to the new number by `POST /api/profile/phone-otp`): 400 `{ code: "PHONE_OTP_REQUIRED" | "PHONE_OTP_INVALID" }`. **Setting `password` requires `currentPassword`**: 400 `{ code: "CURRENT_PASSWORD_REQUIRED" | "CURRENT_PASSWORD_INVALID" }`. Neither can be changed in a master-override session (403). `firmName`/`firmAddress`/`firmPhone`/`firmWebsite` only apply if caller is `firmAdmin` and update the linked `firms` doc.
- Response 200: `{ message: "Profile updated successfully." }`.
- Response 409: `{ error: "Email already in use by another account." }`. Response 400: password too short.
- Note: sending the phone unchanged (same digits, any formatting) needs no OTP. Phone is NOT required to be unique (system supports shared phones across accounts for the login `select_user` flow).

#### `POST /api/profile/phone-otp`
- Purpose: step 1 of changing the phone number. Body `{ phone: <new number> }`. Sends a WhatsApp code to the NEW number (max 5/hour per user, 3/hour per number, 60s between sends). Response `{ message, maskedPhone }`. Step 2 is `PUT /api/profile/update` with `phone` and `phoneOtp`. All roles; 403 in master-override sessions.

---

### `whatsapp` (Meta webhook, signature-authenticated)

#### `GET /api/whatsapp/webhook`
- Meta's one-time verification. `hub.mode=subscribe` + `hub.verify_token` == `WHATSAPP_VERIFY_TOKEN` → 200 echoing `hub.challenge`; otherwise 403.

#### `POST /api/whatsapp/webhook`
- Purpose: Meta Cloud API events (incoming messages, delivery statuses). No login; authenticated by the `X-Hub-Signature-256` HMAC-SHA256 of the raw body keyed with `WHATSAPP_APP_SECRET` (timing-safe compare).
- Response: 200 `{ status: "ok" }` (even if storing fails, so Meta does not retry); 401 `Invalid signature` for a missing/invalid signature or unset secret in production; 400 if the signed body is not JSON.
- Health/diagnostics (collection `whatsapp_meta`, doc `_id: "webhook"`): OK calls set `lastOkAt`. Each rejected call increments `rejectedCount` (and `rejectedOtherCount` when it does not look like Meta) and pushes `{ at, reason, code (no_signature|bad_signature|no_secret), ip (getClientIp), userAgent (120 chars), contentType, bodyBytes, wabaShaped, looksLikeMeta }` onto `recentRejected`, capped at the last 20. `looksLikeMeta` = User-Agent contains `facebookexternalua` OR body is a `whatsapp_business_account` payload. Raw bodies and headers are never stored. Recording is capped per server process (30/min Meta-looking, 10/min other); beyond that a call only increments the counters (no list entry).
- The inbox banner (`GET /api/master-admin/whatsapp/conversations` → `webhook`, masterAdmin only) shows "being rejected" (`rejectingNow`) only if a Meta-looking rejection is newer than `lastOkAt`, or there was a rejection in the last 24h and no OK call in the last 24h. Extra fields: `diagnosis`, `ignoredUnknownCount`, `recentRejected` (newest first).

### `public` (no authentication)

#### `GET /api/public/firms`
- Purpose: list firms available for customer signup / pre-service-request selection.
- Role: none (public). No `withAuth`.
- Response: `[{ _id, name, address }]` — filtered to `subscriptionStatus: 'active'`. Note `_id` is not converted to string here.

#### `POST /api/public/inquiries`
- Purpose: submit a general inquiry or registration-request lead from a marketing/landing page.
- Role: none (public).
- Body: `{ name (required), email (required), phone (required), type (required: 'general_inquiry'|'registration_request'), message?, role?, firmName?, address?, website?, adminName?, adminEmail?, adminPhone? }`.
- Response 201: `{ message: "Inquiry submitted successfully", id }`.

#### `GET /api/public/service-requests`
- **Now requires a signed-in `customer`** (it used to answer for any phone number, unauthenticated). Returns the same list as `GET /api/customer/service-requests` for the caller's own phone; a `phone` query that is not the caller's own number is 403. Anonymous tracking is by RMA code only.
- (Old description) Purpose: customer-facing "track by phone" lookup (no login).
- Role: none (public).
- Query: `phone` (required) → 400 if missing.
- Response: array of `{ id, rmaCode, status, createdAt, updatedAt, servicedProducts: [{productName, model, items}], requesterInfo: {name, phone}, firmInfo: {name, address, phone} }`.

#### `GET /api/public/service-requests/{rma}`
- Purpose: customer-facing "track by RMA code" lookup.
- Role: none (public).
- Path param: `rma` (matched case-insensitively via `.toUpperCase()`). Rate limited per IP (429).
- Response (minimal on purpose): `{ rmaCode, status, createdAt, updatedAt, servicedProducts: [{ productName, model, items: [{ serialNumber (masked, last 4 shown), status }] }], firmInfo: { name } }`. No customer name/phone, problem text, charges, documents or firm contact details. 404 if not found (or malformed).
- New RMA codes are random (`YYYY-` + 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`), not derived from an ObjectId; existing codes are unchanged.

---

### `service-center`

#### `GET /api/service-center/find-by-serial`
- Purpose: service-center staff look up which RMA a physical unit belongs to.
- Role: `['service-center']`.
- Query: `serialNumber` (required) → 400 if missing.
- Scope: only items on a transport challan addressed to this service center (matched by phone, as for `/challans`) or already accepted by it. Anything else is 404.
- Response: `{ id, rmaCode, status, createdAt, updatedAt, servicedProducts: [{ productName, model, modelNo, items: [{ serialNumber, problemDescription, status, inWarranty, purchaseDate, acceptedByServiceCenterId (string|null) }] }], serviceCenterStatusUpdates: [{ id, status, updatedAt, details }], item }`. No firm, customer, payment, internal-note or OTP fields.

#### `GET /api/service-center/requests`
- Purpose: list all RMAs/items this service-center user has accepted.
- Role: `['service-center']`.
- Response: array in the same limited shape as `find-by-serial` (without `item`), `servicedProducts[].items` filtered to items where `acceptedByServiceCenterId === caller's user id`; `serviceCenterStatusUpdates` only this center's own entries.

#### `PUT /api/service-center/requests/{id}/items/{serialNumber}/accept`
- Purpose: service-center accepts custody of an item.
- Role: `['service-center']`.
- No body. 404 if the item was not sent to this center, 409 if another center already accepted it.
- Response: `{ message: "Product accepted successfully." }`.
- Side effects: sets `servicedProducts[].items[].acceptedByServiceCenterId` = caller id; appends a `serviceCenterStatusUpdates` log entry with status `in_for_service`.

#### `PUT /api/service-center/requests/{id}/items/{serialNumber}/status`
- Purpose: service-center updates their own status track for an item (separate log from the firm's own `statusUpdates`).
- Role: `['service-center']`.
- Body: `{ status: string (required, lowercase letters/underscore), details: object of short strings (required) }`. 404 if the item was not sent to / accepted by this center.
- Response: `{ message: "Item status updated successfully." }`.
- Side effects: pushes to `serviceCenterStatusUpdates` (does NOT touch the item's main `status` field or `statusUpdates` — this is a parallel/independent tracking log visible back to the firm via `serviceRequest.serviceCenterStatusUpdates` and per-item `serviceCenterStatus`).

---

### `stock`

#### `GET /api/stock`
- Purpose: firm's current physical inventory dashboard — what's in-house vs sent out for repair.
- Role: `['firmAdmin', 'employee']`.
- Response: `{ inStockItems: StockItem[], sentForServiceItems: StockItem[] }` where `StockItem = { _id (serviceRequestId), rmaCode, productId, productName, model, serialNumber, status, requesterName, lastStatusUpdateDate }`. `inStockItems` = statuses `in_for_service|in_house_repair|back_from_service`; `sentForServiceItems` = `gone_for_service`.

---

### `tally`

#### `GET /api/tally/billing-data`
- Purpose: search Tally-imported billing/voucher records (from a separate MongoDB database) by serial number, party name, voucher number, or reference.
- Role: `['firmAdmin', 'employee']`.
- Query: `q` (required, ≥3 chars) → 400 otherwise.
- Response 403 if `firm.accessibleTallyCollections` is empty/missing (master-admin controls which Tally collections a firm can search, via `PUT /api/master-admin/firms/{id}/subscription`).
- Response 200: array of `{ _id, voucher_number, date, party_name, reference, source_collection, items: [...filtered matching items...] }`. Capped at 100 results, sorted by `date` desc.

---

### `upload`

#### `POST /api/upload`
- Purpose: generic file upload to MinIO object storage (used for bill images etc. before attaching the returned URL to another create/update call).
- Role: `['masterAdmin', 'firmAdmin', 'employee', 'customer', 'engineer']`.
- Body: `multipart/form-data` with fields `file` (File, required) and `type` (string, required — must be one of `'bills' | 'slips' | 'delivery-challans' | 'onsite'`). For `onsite` (job photos) only JPG/PNG/WebP/HEIC images up to 12 MB are accepted.
- Response 200: `{ success: true, fileUrl: string }`.
- Response 400: `{ error }` if file missing or `type` invalid.
- Note: uploaded object name is `${type}/${Date.now()}-${sanitizedFilename}`; the returned `fileUrl` is a public MinIO URL (`https://storage.smarttcare.com/smart-care/<type>/<file>`) — no auth needed to fetch it afterward.


---

### `serial purchase-date anchor` (milestone WS)

One purchase date per serial per firm: the date typed the first time a serial is registered for service is remembered and reused on every later RMA or on-site job, a replacement inherits the date of the unit it replaces (the warranty never restarts), and only a firm admin can correct it. The same server rules apply to the web and Flutter apps; clients only display what the server returns.

**Mode.** `SERIAL_ANCHOR_MODE` = `off` (default) | `shadow` | `on`, with a per-firm override `firms.serialAnchorMode` (`off|shadow|on|inherit`).
- `off`: today's behaviour exactly; the new endpoints answer with `mode: "off"` and reveal nothing.
- `shadow`: anchors and replacement links are written; jobs keep the typed date; `locked` is always `false`; a difference is stored on the job (`anchorCheck`) and logged. Nothing is rejected.
- `on`: enforced. A real serial needs a purchase date (400 `PURCHASE_DATE_REQUIRED`); a known serial's job always stores the anchored date whatever was sent (the typed value is kept in `typedPurchaseDate`); closed items are never rewritten.

Serials are keyed by trim, collapse inner spaces, upper-case. Placeholders never get an anchor and behave as before. A serial is a placeholder when it has fewer than 3 characters, only zeros/dashes/spaces, is one of the built-in words (`NA`, `N/A`, `NIL`, `NONE`, `UNKNOWN`, `NOT KNOWN`, `NO SERIAL`, `NO SN`, `NO S/N`, `-`, ..., plus `CHANGE SN`, `CHANGE STOCK`, `SEM STOCK`, `CARD CHANGE`, `HOLD`), is a dummy number (one digit repeated such as `2222`; an ascending run of 5 or more digits from 0 or 1 such as `12345`; 4 or more zeros followed by at most 2 digits), or is in the firm's own list (`firms.anchorPlaceholderSerials`, see "Placeholder list" below). The list is checked before any anchor lookup everywhere (view, registration, links, new sales, correction, warranty check), so a serial added to the list is inert at once; its anchor stays in the database and comes back if the value is removed.

**Dates.** A typed purchase date is only valid as `YYYY-MM-DD` (an ISO date-time is accepted, its time is ignored). `2026-02-30` and `05/02/2026` are not dates. "Future" and "today" are the India (IST) day. In mode `on` an invalid, future or pre-2000 date is a 400 `PURCHASE_DATE_INVALID`. In `shadow` the job stores the typed value exactly as in `off` and the item gets `anchorCheck: { anchorDate, typedDate, invalidTyped?: true, typedRaw? }`. In `off` nothing is validated (unchanged).

#### `GET /api/serial-anchors?serial=&companyId=&jobKind=&jobId=`
- Role: `firmAdmin`, `employee` (module `service-requests` or `on-site`), `engineer`, `branchManager`. Always scoped to the caller's firm.
- Query: `serial` (required); `companyId` (the brand being registered, optional, to detect a serial first registered under another brand); `jobKind=rma|on_site` and `jobId` (the job being edited, optional, so `canEditOnThisJob` can be answered).
- Response 200: `{ anchor }`:
```json
{
  "serial": "C3003", "mode": "on",
  "state": "anchored",              // none | anchored | undated | placeholder | collision
  "kind": "replacement",            // root | replacement | null
  "purchaseDate": "2026-02-05",     // YYYY-MM-DD or null
  "locked": true, "lockedReason": "inherited",   // "anchored" | "inherited" | "grandfathered" | null
  "label": "Inherited from serial A1001 via B2002",
  "origin": "inherited",            // first_registration | dated_later | staff_correction | backfill | direct_sale | inherited | none  ("unknown" no longer exists)
  "root": { "serial": "A1001", "firstRegisteredOn": "2026-04-20", "firstJob": { "kind": "rma", "code": "2026-3F9A1C" }, "source": "first_registration" },
  "chain": ["A1001", "B2002", "C3003"], "replacedBy": [],
  "canEditOnThisJob": false,        // the first job of the serial may still fix its date (only job, still open, no replacement, not grandfathered)
  "canCorrect": false,              // mode on, caller is a firm admin and this serial is a root
  "correctOn": "A1001",             // the serial a correction must be made on
  "version": 4,
  "grandfathered": {                // only when the chain root keeps a longer-cover date from before the switch (D18)
    "firstRegistrationDate": "2024-03-02", "keptDate": "2024-11-20", "monthsLost": 8,
    "firstJobCode": "2024-AB12CD", "keptJobCode": "2024-EF34GH", "reviewed": false
  }
}
```
- A grandfathered root: `lockedReason: "grandfathered"`, `purchaseDate` is the kept date, `label` is `Cover kept from before the switch (job <keptJobCode>); first registered <date>`, and `canEditOnThisJob` is false. A replacement of a grandfathered root shows the same `grandfathered` block with `lockedReason: "inherited"` (replacements are never grandfathered on their own; they follow their root).
- `canEditOnThisJob` is false (and `locked` true) when the job named by `jobKind`/`jobId` is already closed (RMA item closed/rejected/replaced or request closed; on-site ticket closed/cancelled).
- `root.firstRegisteredOn`, the "First registered on ..." label and the "Dated on ..." / "Corrected on ..." labels use the India (IST) day of the moment. `purchaseDate` is a calendar day and is never shifted.
- An undated imported root (`state: "undated"`) has `origin: "none"` and the label `The purchase date is required: it is not on record yet.` The date is then mandatory; there is no "unknown" answer (the on-site warranty check refuses `noInvoice` without a date for a real serial in mode `on`, 400 `PURCHASE_DATE_REQUIRED`).
- Rate limit: 120 lookups per user per minute, then 429 `{ error }` with `Retry-After`.
- UI rule: when `locked` is true show the field read-only with `label`; when `state` is `none` or `undated` the date is mandatory (no "unknown", no "no invoice"); `collision` (`registeredFor` gives the brand) and `placeholder` leave the field as today; `mode` `off`/`shadow` means behave as before. `canEditOnThisJob` means the field stays editable on that job.
- Errors: 400 `{ error, code: "SERIAL_REQUIRED" }`, 401, 403, 429.

#### `POST /api/firm-admin/serial-anchors/correct`
- Role: `firmAdmin` only (employees get 403).
- Body: `{ serial, purchaseDate: "YYYY-MM-DD", reason, expectedVersion? }`. `reason` is 10 to 300 characters; the date is between 1 Jan 2000 and today (IST).
- Response 200: `{ success: true, anchor: <view>, correction: { serial, previousDate, newDate, affectedSerials: [...] } }`. Every unit of the chain follows (it reads its root's date); open RMA items (of the root's brand only) and open on-site tickets on those serials take the new date and get a log line that tells staff to check whether the job is still in warranty (the in/out-of-warranty flag is not recomputed); closed jobs keep theirs. An on-site log line carries the ticket's own status. The RMA line is in `statusUpdates[].details.note`. A correction clears the `grandfathered` flag (the old state stays in `history`). Audited in the anchor's `history` (who, when, before, after, reason).
- Only in mode `on`: otherwise 409 `ANCHOR_MODE_OFF` (mode off) or `ANCHOR_MODE_NOT_ON` (mode shadow); nothing is rewritten.
- Errors (`{ error, code, ... }`): 400 bad body; 401/403; 404 `ANCHOR_NOT_FOUND`; 409 `VERSION_CONFLICT` (`version` returned), `ANCHOR_MODE_OFF` or `ANCHOR_MODE_NOT_ON`; 422 `REASON_REQUIRED`, `DATE_INVALID`, `PLACEHOLDER_SERIAL`, `CORRECT_ROOT_SERIAL` (`rootSerial`: correct on the original serial instead), `CHAIN_ROOT_RE_ISSUED`.

#### `POST /api/firm-admin/serial-anchors/grandfathered/review`
- Role: `firmAdmin` (own firm) or `masterAdmin` (adds `firmId` to the body). Employees get 403.
- Body: `{ serial, expectedVersion?, note?, firmId? }` (`note` at most 300 characters). "Keep longer cover" on a grandfathered root: no date changes, `reviewedAt/By/Note` are recorded, history entry `grandfather_reviewed`, `version + 1`. "Use the first-registration date" is the normal `correct` call.
- Response 200: `{ success: true, anchor: <view>, version }`. Errors `{ error, code }`: 404 `ANCHOR_NOT_FOUND`; 409 `VERSION_CONFLICT` (`version` returned) or `ANCHOR_MODE_OFF` (allowed in shadow and on); 422 `NOT_GRANDFATHERED`; 400 `FIRM_REQUIRED` (master admin without `firmId`).

#### `GET /api/firm-admin/serial-anchors/exceptions`
- Role: `firmAdmin`, `masterAdmin` (`?firmId=`). Response 200: `{ grandfathered: [{ serial, firstRegistrationDate, keptDate, monthsLost, firstJobCode, keptJobCode, reviewed, version }] }`, unreviewed first. (Only the grandfathered list exists so far; the other exception lists of the architecture document are not built.)

#### Placeholder list: `GET` and `PUT /api/firm-admin/serial-anchors/placeholders`
- Role: `firmAdmin` (own firm; a `firmId` query is ignored) or `masterAdmin` (`?firmId=` required, 400 `FIRM_REQUIRED`, 404 `FIRM_NOT_FOUND`). Works in every mode (the list can be filled while the anchor is still off).
- `GET` -> `{ values: string[], builtIn: string[] }`. `builtIn` is the fixed word list in code, which a firm cannot switch off.
- `PUT { values: string[] }` -> `{ values, inertAnchors }`. At most 500 entries of 1 to 64 characters each; they are trimmed, space-collapsed, upper-cased and de-duplicated; a violation is 400 `PLACEHOLDER_LIST_INVALID`. `inertAnchors` is how many existing anchors of the firm are now inert because their serial is in the list. The change is appended to `firms.anchorPlaceholderAudit` (`{ at, byUserId, added[], removed[] }`, the last 200 kept) and logged (counts only). Other server processes may serve the old list for up to 60 seconds (in-process cache).

#### Intake endpoints (changed, additive)
- `POST /api/employee/service-requests` (RMA create): 201 now also returns `items: [{ serialNumber, purchaseDate, purchaseDateSource, anchored, typedPurchaseDate? }]`. `purchaseDateSource` is `first_registration | anchor | inherited | dated_later | typed`; `anchored` is true for `anchor`/`inherited`. In mode `on`: 400 `{ error, code: "PURCHASE_DATE_REQUIRED", serial }` for a real serial with no date (nothing is saved), 400 `PURCHASE_DATE_INVALID` for an invalid, future or pre-2000 date. These errors used to be a 500; every other error is unchanged.
- `PUT /api/employee/service-requests/{id}` (RMA edit): 200 now also returns `items` (same shape). An anchored item ignores a changed date (except the same-job fix of the serial's only open job, which moves the anchor); a closed item keeps its stored date; a new or renamed serial is registered like a new item. Same 400 codes for new serials.

- `PUT /api/employee/service-requests/{id}` (RMA edit) and serial corrections (T-136): items are matched to the stored ones by identity, not only by serial, so correcting a serial keeps the item's status, `closedAt`, charges, warranty flag, acceptance and history (all modes). Matching order, each stored item used once: (1) the optional `previousSerialNumber` on a submitted item (the serial the form loaded; recommended for clients that rename several items at once), (2) the same serial, (3) if exactly one item of a product is left unmatched on both sides (same `productId`), it is that item with a corrected serial. With several left over nothing is guessed and they start as `in_for_service`. Clients that send neither (today's web and Flutter forms) keep working: a single rename is detected by rule 3. Each correction adds a `statusUpdates` line `status: "informationUpdated"`, `details: { item: <new>, changes: "Serial corrected from X to Y by <user name>", serialCorrection: { from, to } }`; earlier lines naming the old serial follow the new one. Mode on: a renamed closed item keeps its stored purchase date (the form date is ignored), charge and warranty flag, and the new serial is registered in the anchor with that date (an already-anchored new serial gives its anchored date); the old serial's anchor is released if nothing else uses it.

#### `PATCH /api/on-site/requests/{id}/closed-correction` (T-136)
- Role: `firmAdmin` only (employee, engineer, branchManager get 403; 401 anonymous). Firm from the token; a ticket of another firm is 404.
- Purpose: fix the serial number and/or the purchase (billing) date of a CLOSED ticket. `PATCH /api/on-site/requests/{id}` still answers 400 "Completed requests cannot be edited." for everything else; nothing else on a closed ticket can change.
- Body (strict allow-list): `{ serialNumber?: string (1-120), purchaseDate?: "YYYY-MM-DD", reason: string (10-300 chars) }`; at least one of serialNumber/purchaseDate. Any other key is refused, not ignored.
- Response 200: `{ success: true, message, serialNumber, purchaseDate: "YYYY-MM-DD"|null, purchaseDateSource: string|null, locked: boolean, changes: [{ field: "serialNumber"|"purchaseDate", from, to }] }`. `locked` true means the anchor decided the date (it may differ from the one typed; the typed one is kept in `billingDetails.typedPurchaseDate`).
- Audit: one entry appended to the ticket's `logs`: `{ status: "closed", updatedByUserId, updatedAt, notes: "Closed ticket corrected by <name>: serial number A -> B; purchase date D1 -> D2. Reason: ...", metadata: { closedCorrection: true, reason, changes, byName } }`. The warranty decision and carry-over snapshot are not recomputed.
- Errors (`{ error, code }`): 403 not a firm admin; 404 ticket not found; 409 `NOT_CLOSED` (use the normal edit), `DATE_LOCKED` (mode on), `TICKET_CHANGED` (concurrent change); 422 `REASON_REQUIRED`, `FIELD_NOT_ALLOWED`, `NOTHING_TO_CORRECT`, `NO_CHANGE`, `SERIAL_INVALID`, `PURCHASE_DATE_INVALID` (only a date that is not a non-empty string), `BODY_INVALID`; 400 `PURCHASE_DATE_INVALID` in every anchor mode for a date that is not a real calendar day (`2026-02-30`, `05/02/2026`, garbage), is in the future (IST day) or is before 2000; 400 anchor codes on a serial change in mode on (`PURCHASE_DATE_REQUIRED`, `PURCHASE_DATE_INVALID`, collision codes as for a new ticket).
- Letter case: serials are stored as typed, so a case-only change (`abc-1` to `ABC-1`) is a real change in every mode: it is stored and logged, and `NO_CHANGE` is only for an identical serial (after trimming and collapsing spaces). In mode `on` the anchor key ignores case, so the anchor, its date and its history are untouched and the response is `locked: true`; only the ticket's display serial changes (a date sent with a case-only change on an anchored serial is still `DATE_LOCKED`).
- Anchor modes: off: the serial and date are stored as typed (date validated with the same rules as mode `on`). Shadow: same, and a changed serial is also registered in the anchor for comparison (never fails the request). On: a real serial goes through the anchor. Changing only the date of a serial that is anchored is refused with 409 `DATE_LOCKED`; use `POST /api/firm-admin/serial-anchors/correct`, which moves the chain's root date. Changing the serial registers the new serial (the date sent, else the ticket's current date, is its first registration, or the already-anchored date wins) and releases the old serial's anchor if this ticket created it and nothing else uses it. A placeholder serial has no anchor, so its date stays editable.
- Each stored RMA item gains `purchaseDateSource`, `anchorKey`, and when relevant `typedPurchaseDate` (mode on) or `anchorCheck` (shadow).
- `POST /api/on-site/requests` and `PATCH /api/on-site/requests/{id}`: now return `purchaseDate` (YYYY-MM-DD or null) and `purchaseDateSource` (and `locked` on PATCH). In mode `on` a ticket with a real serial needs `billingDetails.billingDate` unless the serial is already anchored: 400 `{ error, code: "PURCHASE_DATE_REQUIRED" }`. `billingDetails.billingDate` is always the anchored date; the ticket stores `billingDetails.purchaseDateSource | anchorKey | typedPurchaseDate | anchorCheck`. For a replacement unit `warrantyCarryOver` is still filled (from the anchor, whoever the customer is).
- On-site warranty check (`assessOnSiteWarranty`, engineer): in mode `on` an anchored serial's sale date is forced to the anchor, `noInvoice` is off and no invoice photo is required; the response also carries `purchaseDate` and `anchored`. For an undated serial the engineer's invoice date dates the root.
- `GET /api/on-site/serial-history`: `history.anchor` (the view above, absent in mode `off`); in mode `on` `history.carryOver` comes from the anchor.
- `GET /api/firm-admin/service-requests/replacement-lineage`: response gains `anchor` (view; absent in mode `off`; optional `?companyId=`). The "Use this purchase date" suggestion is unchanged and should be hidden in mode `on`.
- Replacements are recorded automatically (no client change): RMA same-day replacement (stock or typed, also when edited or the RMA is deleted), a serial rename through the item status route (`replacementDetails.newSerial`: the new serial becomes the replacement of the old one), service-centre swap on receive (links and unlinks happen after the receive/reversal is committed and can never fail it; in mode `on` the new serial is also written to the `back_from_service` status details as `newSerialNumber`; mode `shadow` writes nothing to jobs), on-site DOA when handed over, and a direct stock bill starts a new episode for the serial (the bill date). A loop or a serial replacing itself is refused silently; the job still saves.

#### Backfill and tests
- `npx tsx scripts/backfill-serial-anchors.ts --confirm=<db>` is a dry run (report in `.tmp/anchor-backfill/<runId>/report.json|csv`); `--apply` writes; `--rollback=<runId>` (plus `--apply` to delete). It refuses a non-confirmed database, a non-local host unless `--allow-remote`, a `--run-id`/`--rollback` id that is not `[A-Za-z0-9_-]{1,32}`, a database name longer than 40 characters and a scratch name that would be too long. The dry run copies no customer name or phone number into its scratch database (phones are replaced by a one-way hash, names are left empty) and drops the scratch database on exit, Ctrl-C or SIGTERM. `--repair` does not exist (dropped; a leftover anchor of a job that never saved is harmless).
- **Grandfathering (D18).** After the replay, each root whose first-registration date would cut 3 or more whole months of cover keeps the date of the job that gave the most cover: `purchaseDate` = that date, `source` stays `backfill`, `grandfathered` = `{ firstRegistrationDate, firstRegistrationJob, keptDate, keptFromJob, warrantyMonths, firstCoveredThrough, keptCoveredThrough, monthsLost, daysLost, runId, at, reviewedAt?, reviewedBy?, reviewNote? }`, history `grandfathered`, `version + 1`, and the whole chain follows. Roots only: replacements follow their root; `direct_sale` and `staff_correction` roots and re-issued (detached) roots are listed as `grandfather_skipped`. Cover is each job's date plus its own warranty months (RMA: the product's `warranty`; on-site: `warranty.warrantyMonths ?? billingDetails.warrantyMonths`; unknown months use the anchor's product months, else 12 for every job).
- **Report v2** (`summary.reportVersion: 2`, still no names, phones or addresses). Exceptions are objects `{ firmId, serial, jobCodes[], detail, typedDates? }`; `conflicting_dates` carries `typedDates: [{ jobCode, createdAt, date, valid }]`. New categories: `grandfathered`, `shrinks_under_3_months`, `grandfather_skipped`, `invalid_date`, `malformed_serial`, `skipped_runtime_anchor` (anchors made at run time that an apply would leave alone; a dry run reads them from the real database). A typed date is valid when it parses, is 2000 or later and is not after the IST day the job was created. `reissues[]` hops carry `ownRegistration`, `previous`, `event`, `dateShiftDays`, `direction`, `bigShift`, `closeDates`, `malformed` (plus the v1 fields `fromRoot/fromDate/toRoot/toDate`). Rows (JSON and CSV) gain `warrantyMonths, monthsAssumed, oldEndLatestJob, oldEndMax, newEnd, endShiftDays, direction (shrinks|extends|same|unknown), monthsLost, grandfathered (yes|no), firstRegistrationDate, keptDate, firstJobCode, keptJobCode, jobList (code@typedDate in creation order), malformed`; `jobs` stays the job count. `topPlaceholders` lists the 50 most used placeholder values per firm.
- `npx tsx scripts/seed-placeholder-lists.ts --file=<json outside the repo> --confirm=<db>` (local MongoDB only; add `--apply` to write) fills the firms' own placeholder lists on a restored copy. The file is `{ "<firmId>": ["VALUE", ...] }` and must not be inside the repository.
- Indexes created on first use in mode shadow/on (`ensureAnchorIndexes`): the anchor collection (including the partial `{firmId, "grandfathered.at"}`) and, for the "any other job mentions this serial" checks, collation (en, strength 2) indexes `ws_firm_item_anchorKey`, `ws_firm_item_serial_ci` (serviceRequests), `ws_firm_ticket_anchorKey`, `ws_firm_ticket_serial_ci` (onSiteRequests), `ws_firm_bill_serial_ci` (directStockBills). They are built in the background-safe default way on small collections; to create them before the first shadow request, call `ensureAnchorIndexes` once (any anchor request does). Jobs saved before anchoring have no `anchorKey`; they are matched case-insensitively on the serial as typed (leading/trailing or doubled spaces in a legacy serial are not matched).
- `scripts/dev/start-test-replset.sh` then `npm test` (vitest, database `smartcare_ws_test`, name must end in `_test`).
