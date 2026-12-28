# PRD: LIC - Modular features, subscription plans and lifetime single-firm edition

Status: Approved 2026-12-10 (Founder, Gate 1) | Date: 2026-12-10 | Updated 2026-12-11 to match R2 Founder/Manager decisions (see DECISIONS.md, 2026-12-11; changes marked "R2 update") | Owner: Product
Companion doc: `docs/MODULES.md` (architect's technical module map; the module names below will be reconciled with it).

---

## 1. Overview

**Pitch.** SmartCare today is one web app plus a mobile app that many firms share, sold on subscription. This initiative turns it into one codebase that ships in two editions:

- **Edition A, SaaS (multi-firm subscription).** The Founder (master admin) switches every feature on or off per firm, sets usage limits, and sets the plan expiry. Plan templates (Basic/Pro/Enterprise) give fast starting points.
- **Edition B, Lifetime (single firm).** The Founder picks the features a firm bought, issues a signed license key, and hands over a compiled package (no source code). The firm runs it on its own server, or the Founder hosts it. Subscriptions, plan expiry, and all multi-firm functionality are switched off. The firm gets one top-level "master" login that manages users, roles and settings, but cannot switch features. Extra features later mean a new key.

**Problem.** Every firm wants a different set of features. Today the only levers are two tiers (basic/advanced), a WhatsApp switch and a Tally-collection list. Everything else is visible to every firm. There is no way to sell a one-time, stand-alone copy to a single firm, and no protection against a delivered copy being copied or unlocked.

**Target users.** The Founder (operator and seller), firm admins on a SaaS plan, lifetime firm owners, and the staff, engineers and customers who use the web and mobile apps.

---

## 2. Personas

1. **Founder / master admin ("Raj the operator").** Runs SmartCare as a business. Needs to onboard a firm, tick the features it pays for, set limits and expiry, and see who changed what. Also issues lifetime licenses. Not a developer; wants simple screens and zero surprise breakage.
2. **Firm admin on a SaaS plan ("Meera").** Runs a distributor or service business on SmartCare. Wants to see what her plan includes, see how close she is to limits, and manage her staff and their permissions. Should never see another firm's data.
3. **Lifetime firm owner ("Sunil").** Bought the software once. Wants it to just work on his server (or hosted by the Founder), with his own WhatsApp, email and storage accounts, his own branding, and no mention of plans or other firms. Has a master login to manage staff and settings.
4. **Staff, engineers and customers on the mobile app ("Imran, field engineer").** Installs one app from the store and needs to log in to whichever backend his employer uses (SaaS or a lifetime server) with minimal typing. Must never see purchase or plan screens.

---

## 3. Current state (brief)

What exists today, from the code:

- **Plans.** Each firm has a tier, `basic` or `advanced`, a subscription status, an expiry date, a monthly request counter, a WhatsApp on/off flag and a list of accessible Tally collections. The master admin edits these (plus payment receipts) in the "Manage Subscription" dialog on web, and in the mobile master-admin screens.
- **Limits actually enforced.** Monthly service requests: 100 on basic, 200 on advanced; counter reset by a monthly job. An employee limit (5) and product limit (50) are written in code for basic but are **not enforced** (the check is commented out). No limits exist for branches, storage, engineers, etc.
- **Expiry.** At login, a firm past its expiry date gets a 5-day grace period (login works, a warning is shown). After that, login is blocked and all the firm's users are set inactive; a later renewal reactivates staff, including ones the firm had deactivated on purpose (a defect to be fixed, see US-008).
- **Features are not switchable.** Every firm sees every tab: Service Requests, On-Site Service (Active Tasks, Schedule, Engineers, Service Centers, Transfers), Installation, Stock, Transport Challans, Billing & History, Collections, Employees, Contacts, Products, Companies, Tally Billing, Deletion Log. Only WhatsApp and Tally collections are gated.
- **Employee permissions.** Firm admin can grant each employee any of 9 module keys (service-requests, on-site, installation, contacts, products, companies, stock, tally-billing, transport-challans). No stored list means full access (legacy).
- **Multi-firm functions** all live in one deployment: master-admin dashboard (Pending Sign-ups, Inquiries, Firms, Service Centers, Firm Admins, Customers, WhatsApp inbox), public firm list and firm self sign-up (pending until approved), service-center users who can serve several firms, customers across firms.
- **Mobile.** One Flutter app for all roles, pointed at the production site. Apple guideline 3.1.1 already forced removal of business registration and subscription/plan UI from the iOS app.

---

## 4. Goals and success metrics

| Goal | Metric / target |
|---|---|
| Founder can tailor a firm without a developer | A firm's features and limits can be changed in under 2 minutes, with the change live for that firm's users within 60 seconds |
| No surprise breakage at rollout | 0 existing firms lose any feature or exceed a new limit on rollout day; verified by a before/after feature-usage report |
| Lifetime edition is sellable | A lifetime copy can be issued, installed and used by a firm in under 1 working day (Founder time under 30 minutes) |
| Paid features stay paid | In lifetime mode, a feature not in the license cannot be turned on by editing business data, settings or `.env` (tested). A license is a contract and deterrence control, not DRM; honest limits in `docs/ARCHITECTURE.md` P2.13.3 |
| Safe to operate | Zero cross-firm data leaks; every feature change audited with who/when/before/after |
| Low overhead | Feature/limit check adds under 5 ms median per request (cached); no extra round trip to the Founder's servers in lifetime mode |

---

## 5. Feature module catalogue (user-facing)

Names and descriptions are for the Founder and designers. "Always on" items cannot be switched off in any edition.

### 5.1 Always on (platform basics)
- **Sign-in and accounts**: login, OTP login, forgot password, profile.
- **Users and roles**: add or disable staff, reset passwords, set per-employee module permissions (limited to enabled modules).
- **Firm profile and settings**: name, address, logo, contact details.
- **Notifications bell and alerts**.
- **Audit log of feature/plan changes** (see US-011).

### 5.2 Switchable modules

| # | Module | What it does for the firm | Needs (dependencies) |
|---|---|---|---|
| M1 | **Service Requests (RMA)** | Log, track and close repair/RMA jobs; status timeline; PDFs; Excel export | none |
| M2 | **Customer Portal** | Customers raise pre-service requests and track their jobs | M1 |
| M3 | **Public Tracking and Inquiry Pages** | Public page where anyone tracks a job or sends an inquiry | M1 |
| M4 | **On-Site Service** | Field tickets, check-in, daily schedule, parts requests, warranty check, dead-on-arrival requests | M7 Products |
| M5 | **Engineers** | Engineer accounts and assignment of on-site jobs | M4 |
| M6 | **Branches and Transfers** | Branch managers, branch stock, transfers between branches | M4, M9 Stock |
| M7 | **Products** | Product catalogue, serials | none |
| M8 | **Companies** | Brands/companies and their common details | none (M7 uses it if on) |
| M9 | **Stock** | Replacement stock, direct stock bills, issue from stock | M7 |
| M10 | **Installation** | Installation jobs, items, assignment, billing, payment, completion | M7, M8 |
| M11 | **Service Centers** | External repair partners; service-center logins | M1 |
| M12 | **Transport Challans** | Create, send, receive, reverse and print delivery challans to service centers | M11, M9 |
| M13 | **Billing and History** (ALWAYS ON, not switchable; Gate 2, Founder 2026-12-11) | Transactions, bills, payment records, history | M1 |
| M14 | **Collections and Reports** | Daily and collections reports | M13 |
| M15 | **Tally Billing** | Pull billing data from Tally (per-collection access) | M13 |
| M16 | **Contacts** | Customer/service contacts address book | none |
| M17 | **Deletion Log** | Recover or review deleted records | none |
| M18 | **WhatsApp Notifications** | Automatic WhatsApp messages to customers/staff; for SaaS, via Founder's account; for lifetime, via the firm's own Meta WhatsApp Business number (Founder's number only as a paid hosted option) | none |
| M19 | **Serial Purchase-Date Tracking** | Warranty anchoring from serial history, corrections, exceptions | M1, M7 |
| M20 | **Mobile App Access** | Staff, engineers and customers can log in on the mobile app | none |
| M21 | **Employees** | Employee accounts (limit applies); the permission screen itself is always on | none |
| M22 | **Brand Warranty** | A brand registers its products and serial numbers; anyone checks a unit's warranty on `/warranty`. Off until switched on (`docs/BRAND_WARRANTY.md`) | none |

Notes:
- The module list is built from the dashboards, permission keys, API areas and the mobile app. The architect may split or merge items; the Founder-facing wording should stay.
- Today's 9 employee permission keys map to M1, M4, M10, M16, M7, M8, M9, M15, M12. Keys for the other modules (billing, collections, deletion log) do not exist today and stay admin-only (see Assumptions).

### 5.3 Limits (usage caps per firm)

Employees, engineers, products, companies, branches, service centers, new service requests per month, file storage (GB), WhatsApp messages per month. Each limit is a number or "unlimited". Today only the monthly request limit is enforced. Which limits are price-relevant is an open question (Q3).

### 5.4 Plan templates

Named bundles of (features + limits + default grace/read-only rules). Editable by the Founder. Starting set: **Basic, Pro, Enterprise** plus a system template **Legacy (grandfathered)** used for every existing firm at rollout. A template is a starting point: after applying it, the Founder can override any feature or limit on a single firm. Changing a template later does not silently change firms already using it, unless the Founder chooses "apply to firms still on template defaults" (see US-005).

---

## 6. User stories

### A. Feature modules and switching (SaaS)

**US-001: As the Founder, I want to turn any module on or off for a specific firm, so that each firm pays only for what it needs.**
- Given a firm detail screen, then every switchable module (M1-M21 except M13 Billing and History, which is always on; 20 modules) is listed with an on/off switch and a one-line description.
- When I switch a module off and save, then within 60 seconds that firm's users no longer see it anywhere (web tabs, buttons, mobile screens, shortcuts, notifications about it).
- API calls for that module by that firm (any role, including firm admin) return a clear "feature not included in your plan" refusal (HTTP 403 with a stable error code), not a 404 or a crash.
- Nothing is deleted: all records created earlier remain in the database and in reports that aggregate data the firm still has access to.
- When I switch the module back on, then everything reappears exactly as before, including old records and settings.
- Switching one firm never affects another firm.

**US-002: As a firm user, I want a module that is off to be absent or clearly explained, so that I am not confused by dead screens.**
- Off modules are hidden from navigation on web and mobile (not greyed out), except that the firm admin's "My plan" page lists them as "Not included. Contact your provider."
- A deep link or bookmark to an off module shows a friendly "Not included in your plan" page with the contact details of the provider (no purchase flow, no price).
- On iOS and Android, no screen mentions plans, prices, upgrading or buying (Apple 3.1.1). The only wording allowed is "This feature is not available for your organization. Please contact your administrator."
- A job or record that references an off module (e.g. a service request with an old challan) still opens; the link to the off module is shown as plain text.

**US-003: As the Founder, I want module dependencies enforced, so that no firm ends up with a broken combination.**
- Given M12 Transport Challans needs M11 Service Centers and M9 Stock, when I try to switch M12 on while M11 is off, then the screen auto-suggests turning M11 on (one-click "enable required") or blocks saving with the reason.
- When I try to switch off M7 Products while M9 Stock is on, then the screen lists the dependants and offers "turn these off too" or cancel.
- The server rejects any saved combination that breaks a dependency (not only the screen).
- The dependency table is visible to the Founder on the same screen.

**US-004: As the Founder, I want to see what a firm currently has at a glance, so that I can answer support questions fast.**
- The firm list shows plan template name, expiry, status and a count "N of 20 modules on" (Billing and History is always on and not counted), with an "overridden" marker when the firm differs from its template.
- A firm's detail screen shows features, limits with current usage (e.g. "Employees 4/10"), and the audit trail.

### B. Plans, templates and overrides

**US-005: As the Founder, I want editable plan templates and per-firm overrides, so that I can onboard quickly yet still tailor deals.**
- I can create, rename, edit and archive templates (features + limits + grace/read-only days). Archived templates stay attached to existing firms.
- Applying a template to a firm sets its features and limits; I can then change any single item (override). Overridden items are marked.
- When I edit a template, the screen shows how many firms use it and asks: "Update firms with no overrides" or "Only apply to new firms". Default is "Only apply to new firms".
- A firm with overrides is never changed by a template edit for those overridden items.
- The system "Legacy" template cannot be deleted.

**US-006: As the Founder, I want to set limits per firm, so that heavy users are billed fairly.**
- Each limit accepts a whole number or "Unlimited"; 0 means "none allowed".
- Usage is shown beside each limit and refreshed on page load.
- A limit lower than current usage can be saved; the firm is then "over limit": nothing is deleted, existing records keep working, only new creation is blocked (US-007).

### C. Limits at runtime

**US-007: As a firm user, I want a clear message when I hit a limit, so that I know what to do.**
- Given limit L and usage U >= L, when anyone tries to add one more of that resource (web, mobile, API, bulk import), then the action is refused with a message naming the resource, the limit, and "Ask your administrator to contact the provider". No partial records are created.
- Viewing, editing, closing, exporting and deleting existing records still works. Deleting one frees one slot.
- At 80% and 100% of a limit, the firm admin sees a banner on the dashboard (web) and in the alerts list (mobile). No upsell wording on mobile.
- The monthly request counter resets on the 1st of each month using the existing monthly job; jobs already open are never blocked from progressing.
- Concurrency: two users creating the last slot at the same moment cannot both succeed.
- The Founder is notified (master-admin inbox) when a firm first reaches 100% in a period.

### D. Expiry, grace and read-only (SaaS only)

**US-008: As the Founder, I want predictable behavior when a plan expires, so that firms are nudged to renew without losing data.**
- Decided behavior (Q4):
  1. **Active** until the expiry date.
  2. **Grace period** (default 5 days, as today, editable per template): everything works; admins see a daily banner with the end date; mobile shows a neutral "Your organization's access ends on <date>".
  3. **Read-only period** (default 30 days): users can sign in, view and export records and download PDFs; every create/update action is refused with "Subscription ended; contact your provider". Customers can still track jobs.
  4. **Blocked**: sign-in refused with "Your subscription has ended; please contact support". Data retained.
- Expiry and renewal never change any user's own active/inactive status. Expiry is enforced by the firm's plan state alone, not by deactivating users. (Today, expiry deactivates all staff and a renewal reactivates staff the firm had deliberately deactivated; this must stop.) Rollout includes a one-off repair: users deactivated only by an expiry are restored where the firm's records allow telling them apart; if not, the Founder gets a per-firm list to review.
- When the Founder sets a new expiry date in the future, the firm returns immediately to Active and every user keeps exactly the status they had before; users the firm admin deactivated stay deactivated.
- Expiry is evaluated on the server, in one consistent timezone (default IST), not on the user's device clock.
- Renewals stay manual: the Founder edits the expiry date (and records payment receipts as today). No online payment in this release.
- Lifetime edition has no expiry screens, banners or states at all (see section 8).

### E. Existing firms at rollout

**US-009: As the Founder, I want every current firm to keep working exactly as today, so that no customer is disrupted.**
- Before release, a report lists for each firm which modules it has data in. After release, every existing firm is on template "Legacy": all modules ON, limits equal to today's real enforcement (Basic firms: 100 requests/month; Advanced: 200; everything else Unlimited, including employees and products where code today does not enforce).
- Status, expiry date, grace period (5 days), WhatsApp flag and Tally collection list are carried over unchanged. The decided expiry behavior (5-day grace, 30 days read-only, then blocked; users' own status never changed) applies to them too from release.
- Acceptance test: for a sample of production-like firm data, a before/after comparison of visible tabs, API access by role, and counts shows zero difference.
- Rollback: the Founder can set any firm back to "Legacy" in one action; and the release can be rolled back without data migration problems (new data is additive).
- Mobile apps already in users' hands (older versions) keep working: if the app does not know about modules, the server still enforces them, and the old app gets a normal "not available" error, not a crash.

### F. Employee permissions inside enabled modules

**US-010: As a firm admin, I want employee permissions to work inside what my plan includes, so that access stays simple.**
- Effective access to a module = the module is ON for the firm AND the employee has the permission (or has no stored list = legacy full access, as today).
- The permission-grant screen lists only enabled modules. Off modules are not shown.
- If a module is switched off and later back on, employees' previous permissions are intact.
- Granting a permission for an off module is impossible via the screen and rejected by the API.
- Firm admin keeps full access to all enabled modules; engineers, branch managers, service-center users and customers are governed by their roles plus module state (e.g. engineers lose On-Site if M4 is off).
- Test matrix: 4 roles x on/off x permission yes/no behaves as the rule above.

### G. Audit

**US-011: As the Founder, I want an audit log of feature and plan changes, so that I can answer "who changed this and when".**
- Every change to a firm's modules, limits, template, expiry or status, and every license issued or revoked, records: who, when (server time), firm, item, old value, new value, optional note.
- The log is read-only (no edit or delete in the UI or API), filterable by firm, date and person, and exportable to CSV.
- Firm admins can see a read-only "plan history" for their own firm (no internal notes).
- Failed attempts (e.g. refused dependency break) are not logged as changes but the server logs them.

### H. Lifetime edition: issuing a license

**US-012: As the Founder, I want to generate a lifetime license, so that I can sell a stand-alone copy.**
- On an issuer screen (Founder-only, available only on the Founder's own SaaS installation), I enter: firm legal name, contact person and email, firm address, domain(s) the copy will run on (e.g. `service.acmefirm.com`), hosting choice (own server / hosted by Founder), modules ON, limits (or unlimited), "updates included until" date, optional white-label flag, optional notes.
- The dependency rules (US-003) apply. The summary page lists exactly what the key will unlock before I confirm.
- On confirm, a signed license key (a single copyable text/file) is produced, the license is recorded in an issued-licenses register (id, firm, date, features, domain, status), and the audit log records it.
- The key contains no secrets other than what it unlocks, and is tamper-evident: changing any character makes it invalid.
- I can revoke or re-issue a key (new key replaces old; old one is listed as superseded). Revocation cannot reach a fully offline copy (see Q6). The optional online revocation check is set per license (`revocationCheck`). It is on by default for new licenses and can be switched off, for example for an offline copy; existing licenses and re-issues keep their stored value (Founder, 2026-12-12). When on, "revoked" starts the warning window and then locks; "superseded" only warns and never locks. A revoked license gets fixes for its own version only, no newer feature releases.
- Only the Founder's private signing credential can create keys; no screen in a delivered copy can create or edit keys.

### I. Lifetime edition: installing a copy

**US-013: As a lifetime firm owner (or the Founder installing for them), I want a guided setup, so that the system is ready in one sitting.**
- The install package (compiled, no source) starts with a first-run wizard. Steps: (1) paste license key, (2) confirm the domain, (3) create the master login (name, email/phone, password of 12+ characters with letters and digits, recovery method), (4) firm profile and logo, (5) connect the firm's own services: WhatsApp, email/SMS sender, file storage (or use local storage), (6) health check, (7) done.
- Step 1 validates the key offline (no internet needed to the Founder's servers). A bad key stops the wizard with a plain-language reason (US-015).
- Step 5: WhatsApp uses the firm's own Meta WhatsApp Business number and message templates; the package includes a step-by-step guide for creating them. Using the Founder's number is a paid, hosted option only (Q15). Each integration has a "Test connection" button with a pass/fail result; skipping is allowed for non-essential ones, and the related module shows "Setup needed" until configured.
- The wizard runs only once; after completion it cannot be re-run to create another master login (recovery process in Q10).
- After setup: web, mobile login (via company code, US-020), WhatsApp, PDFs, file storage and reports all work using the firm's own accounts. The firm's data never goes to the Founder's servers.
- A "founder-hosted" lifetime firm skips step 5 hosting parts: the Founder performs the install and hands over the master login credentials, forcing a password change on first login.

**US-014: As the lifetime master user, I want to manage users, roles and settings, but not features, so that I run my business without unlocking things I did not buy.**
- Master login can: add/disable users, reset passwords, assign roles and per-employee permissions (within licensed modules), edit firm profile/branding, set integration keys, view the license page (read-only: licensed modules, limits and usage, domain, updates-until, key id).
- Master login cannot: switch modules, change limits, edit the license, or see any subscription, plan, billing or expiry UI.
- The "feature switches" API refuses in lifetime mode even for the master login; no hidden screen exists.
- The master-password override in a lifetime install belongs to the firm's master login. The Founder has no standing access and no override. The one exception is owner recovery (Q10/Q16, R2 update, Founder 2026-12-11): the Founder's master admin can issue a 48-hour recovery token that resets the owner's password.
- Owner recovery (R2 update, Founder, 2026-12-11):
  - Issuing requires the Founder to re-enter his own master-admin password, state how the owner was verified, and stay within rate limits (3 tokens per license and 10 per master admin per 24 hours; 5 wrong password attempts per hour). A revoked license gets no token.
  - Every issue and redemption is audited. All the owner's existing sessions end when the password is reset.
  - After redemption the previous owner is notified on both channels where available: a WhatsApp approved template and/or email (email is the practical fallback until the firm's template is approved), plus a banner for the owner. The banner can be dismissed per browser session and stops showing 14 days after the recovery.
  - Residual risk, in plain words: anyone who gets into the Founder's master-admin account or the SaaS database could use this to take over the owner account of any lifetime install and so see all of that firm's data. The owner is told afterwards but cannot stop or undo it. The Founder accepted this risk (see Q10 and ARCHITECTURE P2.13.3 (b)).
- Owner and firm-admin passwords in single-firm mode: at least 12 characters, with letters and digits (Manager, 2026-12-11; supersedes the 10 in DESIGN).
- The owner can always export the firm's full data (Q11), including while the license is broken, in a warning window or locked out.

### J. Invalid, tampered or wrong-domain license

**US-015: As the Founder, I want a bad license to fail safely and clearly.**
- Cases: missing key, malformed key, signature invalid (tampered), key for a different domain, key revoked (when reachable), key superseded by a newer one (warning only), "updates-until" passed (see US-018: updates stop, product keeps working), clock rolled far back.
- Missing/invalid/tampered/wrong-domain key at startup: the app shows a single "License problem" page with a reason code and a Founder contact; the business screens and APIs are not available; data is not touched or deleted.
- A copy already running when a key problem is found (e.g. a changed domain or a revoked key): a 7-day warning banner for admins first, then the lockout page (periods editable in license issuer; default 7). Master login can still reach the license page to paste a new key.
- Only a revoked license locks (after its warning). A superseded (older) license shows a warning and never locks, so a firm that has not yet pasted its renewal is not stopped (Manager, 2026-12-11).
- The wrong-domain warning window clears after 72 hours with no mismatch (Manager, 2026-12-11), so one mistaken visit does not lead to lockout.
- The owner can always export the firm's full data, even while the license is broken or locked (Q11, Founder 2026-12-10; made explicit R2). Data is never deleted.
- A damaged newest key does not fall back to an older stored key; the install stays unlicensed until the owner pastes a valid key again (Manager, 2026-12-11).
- A valid key only unlocks what it names; unknown module names in a key are ignored safely.
- Editing business data (e.g. setting a module flag, changing limits or expiry) has no effect on what is unlocked in lifetime mode: the license is the only source of entitlements, and a mismatch is logged as a tamper event. This does not cover a firm that edits the install's internal license records or the program itself (ARCHITECTURE P2.13.3 (a), (e)).
- Every failure case has an automated test.

### K. Upgrading a lifetime license (add-ons)

**US-016: As the Founder, I want to sell add-on features later, so that a firm can grow without a new install.**
- I open the firm's existing license in the issuer, add modules or raise limits, and generate a new key (never lower unless explicitly reducing; reductions are rare and warned).
- The firm's master pastes the new key on the license page; modules appear within a minute without restarting or reinstalling, and no data changes.
- The new key supersedes the old; the install refuses an older key than the one it has seen (a license serial number only moves forward).
- Reductions on re-issue (R2 update, Manager 2026-12-11): a superseded older key only produces a warning and never locks. A firm determined to go back to an older, more generous key by editing its own database can do so; the optional revocation check only warns. Reductions are therefore protected by the sale contract, not by the software (ARCHITECTURE P2.13.3 (a)).
- The issued-licenses register shows the history (v1, v2...).

### L. Updates and maintenance

**US-017: As a lifetime firm, I want to receive fixes, and as the Founder I want a sustainable support model.**
- The Founder publishes versioned install/upgrade packages. A copy shows its version number on the license page.
- Applying an upgrade preserves data and settings, runs migrations safely, and can be rolled back from a backup taken automatically before the upgrade.
- Options and recommendation are in Q5.
- Packaging (Decided 2026-12-11 by Founder):
  - Object storage in the lifetime package is Silo, an unmodified, MinIO-compatible AGPL component.
  - Each release bundles all third-party images, so install needs no pulls from the internet.
  - `THIRD_PARTY.md` (third-party components and licenses) ships inside the package.
  - The install refuses to run on CPUs without AVX (MongoDB 8 requirement), with a plain-language message naming the cause, before changing anything.

**US-018: As a lifetime firm whose update period ended, I want to keep using what I bought.**
- When "updates included until" has passed, the software continues to run fully with all licensed modules; only new-version packages are not provided. No lockout, no banner on mobile; an informational note on the license page.

### M. Moving an existing SaaS firm to a lifetime copy

**US-019: As the Founder, I want to hand a SaaS firm's history over to its new lifetime copy.**
- Product requirement: a firm-scoped data export (all records, files, users, settings, billing transactions) from SaaS, and an import step in the install wizard.
- Not in MVP as self-service; it is delivered as a Founder-run service (Q8). After import, record counts per module match the export report.
- Decided 2026-12-11 by Founder:
  - [ ] Only customer accounts that the firm's own records reference are carried over, with minimal fields: name, phone, email, status. Unreferenced customers are left behind.
  - [ ] No customer passwords are carried. On first login a customer sets a new password through "Forgot password" (OTP).
  - [ ] Staff keep their existing passwords.
  - [ ] Billing transactions travel with the firm.
  - [ ] The import respects the target license's limits (e.g. user and record caps). If a limit would be exceeded, it stops with a clear message and changes nothing.
  - [ ] If the move is interrupted, `--undo` restores the target to its state before the import.
  - [ ] Setting the SaaS firm to read-only after hand-over stays a manual, audited Founder step; the tool never does it automatically.

### N. Mobile app, SaaS vs lifetime server

**US-020: As a staff member, I want to connect the mobile app to my firm's system, so that I do not need a special app.**
- First launch shows "Sign in" with a small "Using a company server?" link. Choices: scan the QR code shown on the web admin page, or type a company code. The default (nothing entered) is the SaaS backend.
- A company code resolves to the server address through a lookup the Founder controls for hosted copies and, for self-hosted copies, through the QR code itself (the QR carries the address; a code alone is also supported where the Founder runs a directory, Q7). The app verifies the server is a genuine SmartCare server with a valid license before showing the login form, and shows the firm name/logo.
- The app remembers the server; "Switch company" is in the login screen and settings. Changing server signs out and clears cached data.
- Connections use secure transport only; an invalid certificate stops the connection with a clear message.
- The app downloads the firm's enabled-module list after login and hides off modules; the list is cached so the existing offline queue and screens work without a network, and is refreshed on each launch or foreground.
- On a lifetime server, the app shows no plan, expiry, purchase or upgrade UI whatsoever; on SaaS it shows no purchase UI either (iOS rule 3.1.1 applies to both stores).
- Old app versions that do not know the company-code flow continue to work against SaaS.
- Decided 2026-12-11 by Founder:
  - [ ] The "Connect the mobile app" QR/code card appears only on lifetime (single-firm) servers: in the owner's Integrations tab and the firm-admin's Employees tab. smarttcare.com (SaaS) is unchanged and shows no such card.
  - [ ] The `/connect` landing page shows App Store and Google Play links. Until the Founder supplies the real URLs these are placeholders.
  - [ ] If the server stops matching its license, the app signs staff out with the message "This company's server has changed — Reconnect". Reconnect returns to the server-connect step.
  - [ ] The app keeps working offline (cached modules and offline queue) when the server is unreachable; the sign-out above applies only when the server answers and does not match.

---

## 7. Single-firm (lifetime) behavior of each multi-firm thing

| Multi-firm thing today | Behavior in lifetime edition |
|---|---|
| Master-admin firm management (Firms, Firm Admins tabs, subscription dialog, receipts) | Removed from UI and API (404). The firm has exactly one firm record, created by the wizard. The top-level "master" login replaces master admin but only for users/roles/settings. |
| Firm self sign-up and pending approvals | Off. Registration page and endpoints removed; users are added only by the master login or admins. |
| Public firm lists (firm picker on sign-up/customer screens) | Off. Not shown; the firm is implicit everywhere. |
| Service centers | Kept as module M11 but they are partner companies of this firm only. A service-center user belongs to exactly one firm (this one); the "serves multiple firms" selector is removed. A service center that works with several servers needs a separate account on each server. Service centers are free in all editions: no plans or limits apply to their accounts (Q17). |
| Customers across firms | Customers belong to the single firm. Same phone number in two firms is no longer a concern. |
| Master-admin WhatsApp inbox | Becomes the firm's own WhatsApp inbox, available to the master login and admins if M18 is licensed, using the firm's own WhatsApp account. |
| Public tracking and inquiry pages | Kept if M3 is licensed, showing the firm's branding. Inquiries go to the firm's own admins (not a Founder inbox). |
| Subscription UI, plan expiry, grace period, payment receipts, monthly request counter reset by plan | Fully off. Limits (if any) come from the license, shown read-only. |
| Pending sign-ups and Inquiries tabs in the master dashboard | Off, except Inquiries moves into the firm's own dashboard as above. |
| Branding | The firm's name and logo replace "SmartCare" in headers, emails, PDFs, WhatsApp templates and the mobile login screen once the firm connects. A small "Powered by SmartCare" mark is shown unless the license has the white-label flag (Q9). |
| Mobile app | Same store app; connects via QR/company code (US-020). |
| Reports across firms, firm filters, firm columns in exports | Removed; single-firm reports only. |

---

## 8. MVP scope

Principle: the smallest set that lets the Founder (1) tailor SaaS firms without a developer and (2) deliver one lifetime copy safely. Ranked:

**Must**
1. Module catalogue with on/off per firm, enforced in web, mobile and API; data kept (US-001, 002).
2. Dependency rules (US-003).
3. Limits for: employees, products, monthly requests, plus storage and branches if confirmed in Q3 (US-006, 007).
4. Plan templates + per-firm overrides, Legacy template for existing firms (US-005, 009).
5. Expiry behavior: 5-day grace, 30 days read-only, then blocked; users' own status never altered (US-008).
6. Employee permissions limited to enabled modules (US-010).
7. Audit log (US-011).
8. Single-firm mode switch: subscription UI and all multi-firm functions off (Section 7).
9. License issuer + signed license + offline verification + tamper/wrong-domain handling (US-012, 015).
10. Install wizard and master login (US-013, 014).
11. Mobile company code / QR connection and module-aware mobile UI (US-020).
12. Install package (compiled, no source) with a basic upgrade path (US-016, 017).

**Should**
- Customer-facing "My plan" page for firm admins (read-only) with usage bars.
- 80% limit banners and master-admin alerts when a firm hits a limit.
- CSV export of audit log.
- Integration "Test connection" buttons (WhatsApp, email, storage).
- Automatic pre-upgrade backup (US-017).
- License revocation via optional online check, per license, on by default for new licenses (Q6). Only "revoked" locks (after the warning window); "superseded" only warns.

**Later**
- Online payment/auto-renewal for SaaS; invoices; reminders by email/WhatsApp before expiry.
- Self-service SaaS-to-lifetime data export/import (US-019 as a button).
- Company-code directory service for self-hosted copies.
- White-label theming beyond name/logo (colors, domain emails).
- Per-module usage analytics for pricing.
- Per-user (seat) licensing and multi-site lifetime copies (several firms under one owner).

### Suggested release order

- **R1: Feature switches and plans in SaaS.** Catalogue, per-firm switches, dependencies, limits, templates, Legacy rollout, employee permission filtering, audit log, mobile reading the module list. Value on its own: the Founder can start selling tailored plans immediately.
- **R2: Single-firm mode and license.** "Single-firm" runtime mode (multi-firm off), license format and issuer, offline verification, tamper handling, install wizard, master login, license page, add-on upgrade key.
- **R3: Mobile company code and install package.** QR/company code connection, compiled and packaged delivery (self-hosted and Founder-hosted recipes), upgrade packages and backups, install documentation. First paying lifetime customer goes live here.
- **Later:** online payments, migration button, white-label extras.

---

## 9. Platforms

| Platform | Needs |
|---|---|
| Web (firm users) | Navigation built from enabled modules; "Not included" page; limits banners; "My plan" (SaaS only); in lifetime: license page, setup wizard, no plan UI |
| Web (master admin / Founder) | Module switches, templates, limits, expiry, audit log, issued-licenses register, license issuer |
| Web (lifetime master login) | Users, roles, settings, integrations, license view (read-only) |
| iOS | Module-aware navigation; company code/QR; no purchase/plan/registration UI (3.1.1) |
| Android | Same as iOS (keep behavior identical across stores) |
| Server/API | Every endpoint checks module and limit; edition switch (SaaS vs lifetime) |

---

## 10. Non-functional requirements

**Security of the license**
- Keys are digitally signed by a private key that exists only on the Founder's issuing system; delivered copies hold only the public part. Any edit invalidates the key.
- In lifetime mode, entitlements come from the verified license only. Editing business data, config files or the browser cannot unlock a module or raise a limit (automated test: flip DB flags, expect no change).
- The license is bound to the firm's domain(s); a copy on another domain fails (US-015).
- Honest limit (R2 update): a license is a contract and deterrence control, not DRM. Someone with full control of their own server and enough skill can patch a compiled package or roll back to an older key by editing internal records. The design makes casual copying and unlocking impractical and tampering detectable; the sale contract is the final protection. No source code is delivered. The full honest list of what is and is not protected is `docs/ARCHITECTURE.md` P2.13.3.
- Revocation of a fully offline copy is not possible; see Q6.
- Remote owner recovery is the one Founder-side path into a lifetime install, with the residual risk described in US-014 and Q10.
- Owner and firm-admin password policy (single-firm): 12+ characters, letters and digits; lockout/throttle after repeated failures; no default passwords in the package.

**Performance**
- Module/limit check under 5 ms median server-side overhead using in-memory caching, refreshed within 60 seconds of a change (or immediately on the changing node).
- Module list sent to web/mobile in a single small payload at login.

**Availability and offline**
- A lifetime copy works with no connection to the Founder's servers: license verification is local; no feature depends on a Founder service (except where the firm chose Founder hosting or optional checks, Q6).
- Mobile keeps its existing offline queue; the cached module list lets screens work offline.

**Privacy and data**
- Firm data stays on the firm's own server (self-hosted) and never goes to the Founder unless the firm chose Founder hosting. The license check sends no business data.
- SaaS firm isolation unchanged: every query scoped by firm.
- Audit log retained at least 2 years and cannot be edited.

**Accessibility and localization**
- New screens meet the same accessibility level as existing screens (keyboard use, labels, contrast). Texts for "not included", limits and license errors are plain-language and stored as strings ready for translation. English only for now (Assumption).

**Compatibility**
- Rollout must not break existing mobile app versions (server tolerant, US-009).

**Testing**
- Automated tests for: every module off/on across web/mobile/API, every dependency, each limit, each license failure case, permission matrix, Legacy rollout comparison.

---

## 11. Out of scope

- Online payment, auto-renewal, invoicing automation, dunning.
- Self-service SaaS-to-lifetime migration button (Founder-run service only for now).
- Per-firm store builds of the mobile app.
- Handing source code to any firm.
- Multi-firm functionality inside a lifetime copy (several firms under one install).
- Changing what features do (this initiative changes who can see them, not how they behave).
- New pricing/billing logic or fixed prices (see Q3).
- Hosting automation for firms' own servers beyond an install guide and package.

---

## 12. Decisions (all former open questions closed at Gate 1, 2026-12-10)

| # | Question | Status | Decision |
|---|---|---|---|
| Q1 | Plan templates and per-firm overrides; how many templates? | Decided | Yes. Start with Basic, Pro, Enterprise plus the system "Legacy" template for existing firms. |
| Q2 | Existing firms at rollout? | Decided | All modules on under "Legacy". The Founder moves firms to new plans deliberately, one by one. |
| Q3 | Which limits to charge on? | Decided | Employees, engineers, monthly service requests, products, storage (GB), branches. Companies, contacts and service centers unlimited at first. Actual numbers are set after reviewing a per-firm usage report. |
| Q4 | What happens when a SaaS plan expires? | Decided (changed from default wording) | 5-day grace, then 30 days read-only (view/export only), then blocked. Users' own active/inactive status is never changed on expiry or renewal. Today's behavior (renewal reactivates staff the firm had deactivated) is a defect and must stop (US-008). |
| Q5 | Update policy for lifetime copies? | Decided | First 12 months of updates and fixes included, then an optional yearly AMC. Security fixes are always offered to every copy. The software keeps running after that (US-018). Founder-hosted copies include updates in the hosting fee. |
| Q6 | License "phone home"? | Decided | No required phone-home (must work offline). Optional silent monthly revocation check, set per license (`revocationCheck`): on by default for new licenses, can be switched off; existing licenses and re-issues keep their stored value (Founder, 2026-12-12). It never locks the app if the Founder's server is unreachable. Only "revoked" locks (after the warning window); "superseded" only warns. A revoked license gets fixes for its own version only, no newer feature releases. |
| Q7 | How "company code" finds a self-hosted server? | Decided | QR code (carries the address) is the main route; typed code works for Founder-hosted copies through a small Founder-run directory. Self-hosted staff can also type the web address. |
| Q8 | SaaS to lifetime migration? | Decided | Founder-run paid service for the first few deals (export/import scripts). Build a button only after 3+ migrations. |
| Q9 | Branding? | Decided | Firm's name and logo everywhere; a small "Powered by SmartCare" mark unless the firm buys the white-label option (license flag). |
| Q10 | Master-login recovery? | Decided; R2 update (Founder, 2026-12-11) | Remote recovery is kept. The Founder's master admin can issue a signed one-time recovery token (works only on that firm's domain, valid 48 hours) after verifying the owner. Hardened with master-admin password re-entry, rate limits, owner notification (WhatsApp template and/or email, plus a dismissible banner) and an audit log. This is the ONE exception to "the Founder has no access to a lifetime install". Residual risk: a compromised master-admin account or SaaS database could be used to take over any lifetime install's owner account; the owner is told afterwards but cannot prevent it. Founder accepted (DECISIONS 2026-12-11; ARCHITECTURE P2.10.7, P2.13.3 (b)). |
| Q11 | Data export? | Decided; made explicit R2 | Full export (Excel/CSV plus files) available to the master login in both editions, always, including while the license is broken or locked. |
| Q12 | Founder-hosted lifetime? | Decided | Same license mechanism; a separate instance per firm, not in the shared SaaS database. |
| Q13 | Founder support override in lifetime copies? | Decided; R2 update (Founder, 2026-12-11) | No general remote access or support override. Day-to-day support is by the owner temporarily creating a support user. The only Founder-side path is the owner recovery token (Q10), with its hardening and accepted residual risk. |
| Q14 | Do end customers count toward limits? | Decided | No. Limit staff and volume instead. |
| Q15 | WhatsApp in lifetime copies (new) | Decided | The firm uses its own Meta WhatsApp Business number and message templates; we provide a setup guide. Using the Founder's number is a paid, Founder-hosted option only. |
| Q16 | Master-password override in a lifetime install (new) | Decided | It exists for the firm's own master login; the Founder has no standing access to it and no override. Exception, R2 update (Founder, 2026-12-11): the owner recovery token (Q10) can reset the owner password, which is also the install's master password. |
| Q17 | Service centers across servers and pricing (new) | Decided | Service centers need a separate account on each server (no cross-server login). Service centers are free: no plans, limits or subscription apply to them. |

---

## 13. Assumptions

1. Plan templates + per-firm overrides, and manual renewals, as assumed in the Founder decisions log (2026-12-10); Founder may change.
2. "Master" login in lifetime mode is a new top-level role distinct from masterAdmin (Founder); the exact role design is the architect's call.
3. Employee permission keys stay as in `lib/permissions.ts` (9 keys). Modules without a key (Billing, Collections, Deletion Log, Employees, Customer Portal, etc.) are admin-only as today.
4. Module list of 21 entries (20 switchable, M13 Billing and History always on) is a starting point; the architect's `docs/MODULES.md` may differ and will be reconciled.
5. Timezone for expiry: IST. Dates are whole days.
6. Language: English only.
7. The Founder's own SaaS installation remains the only place where licenses can be issued.
8. The 80% warning threshold, 60-second propagation target, 7-day license warning and 30-day read-only are defaults and can be changed.
9. A lifetime firm has one domain by default; extra domains (e.g. staging) can be added to the key at issue time.
10. Existing monthly request limits (100 basic / 200 advanced) are carried over as is for Legacy firms.
11. No fixed prices or amounts are specified in this document; price-relevant choices are in Q3 and Q5.

---

## Appendix A: Competitor and market notes

No web research was performed for this draft (scope was internal). Common patterns in comparable products (module toggles per tenant, tiered plans, perpetual licenses with annual maintenance) are referenced from general market practice and should be checked before pricing decisions.
