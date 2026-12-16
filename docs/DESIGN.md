# DESIGN: LIC - Modular features, plans and lifetime single-firm edition

Status: Draft for Founder and architect review | Date: 2026-12-10 | Owner: Design
Inputs: `docs/PRD.md` (sections 5-7), `docs/MODULES.md`, `docs/DECISIONS.md` (2026-12-10), existing web UI (`components/ui`, `app/globals.css`, master and firm dashboards) and Flutter theme (`smart_care_flutter/lib/theme/app_theme.dart`).
Prototypes: open `design/index.html` in a browser. Each prototype has a dashed "Prototype" box that switches between states (loading, error, grace, read-only, and so on).

Prototype map

| # | Screen | File |
|---|---|---|
| 1 | Plans (list + edit template) | `design/1-plans.html` |
| 2 | Firm detail: Plan and features | `design/2-firm-plan.html` |
| 3 | License issuer (issue, issued list, add-on, recovery token) | `design/3-license-issuer.html` |
| 4 | Firm admin: Your plan, banners, off-module page, permission editor, blocked | `design/4-firm-plan-view.html` |
| 5 | First-run setup wizard | `design/5-setup-wizard.html` |
| 6 | Owner settings (License, Users, Branding, Connections, license problem) | `design/6-owner-settings.html` |
| 7 | Mobile connect screen (clickable) | `design/7-mobile-connect.html` |
| 8 | Mobile disabled modules, read-only, blocked (static gallery) | `design/8-mobile-modules.html` |

---

## 1. Design principles and brand feel

Brand feel: calm, dark and serious, like a control room. Web is dark gray with a single red accent. Mobile ("Nocturne") is near-black with red and grey. Copy is short and plain, written for a shop owner, not a developer.

1. **Absent beats greyed out.** A module the firm does not have disappears from navigation and menus. The only place it is named is the firm admin's "Your plan" page ("Not included. Contact your provider."). A deep link gets one friendly page, never a dead screen.
2. **Say what will change before it changes.** Every plan, feature or limit change goes through a confirmation that lists each item as "old -> new", including side effects (dependents turned off, limit now exceeded). Nothing is deleted, and the screen says so.
3. **Show where a value comes from.** Anything that differs from its plan template is marked "Differs from plan". In a lifetime copy, anything set by the license shows a lock and the words "set by your license".
4. **No selling inside the product.** No prices, upgrade buttons or purchase links on web firm screens or on mobile. Firms are told to "contact your provider". On mobile the only wording is the Apple-safe sentence: "This feature is not available for your organization. Please contact your administrator."
5. **Same rules, both clients.** Web and mobile use the same module names, the same state names (Active, Grace, Read-only, Blocked) and the same error words.

---

## 2. Design tokens

### 2.1 Web (matches `app/globals.css`, dark / master-admin palette)

The firm and master dashboards already run on the dark palette (`--background 0 0% 7%`, `--card 0 0% 10%`, `--primary 0 84% 60%`). New screens reuse these CSS variables, so shadcn components need no change. Hex equivalents are given for the prototypes and for non-shadcn use.

```css
/* app/globals.css additions. Existing shadcn variables stay as they are. */
:root {
  /* status colors (new) */
  --success: 152 38% 49%;      /* #4caf7d */
  --warning: 40 72% 56%;       /* #e0a63a */
  --info: 207 58% 60%;         /* #5b9bd5 */
  --readonly: 24 74% 57%;      /* #e07a3a  Read-only state */
  --primary-solid: 0 72% 51%;  /* #dc2626  filled buttons: white text 4.8:1 */
}
```

| Role | Dark (default) | Light (existing) | Usage |
|---|---|---|---|
| background | `#121212` (`0 0% 7%`) | `#ffffff` | page |
| card | `#1a1a1a` (`0 0% 10%`) | `#ffffff` | cards, modals |
| sidebar | `#0d0d0d` | `#fafafa` | navigation |
| muted / secondary / input | `#262626` | `#f5f5f5` | inputs, chips, switch off |
| border | `#333333` (`0 0% 20%`) | `#e5e5e5` | all 1px lines |
| foreground | `#fafafa` | `#0a0a0a` | text |
| muted-foreground | `#a6a6a6` | `#737373` | help text (7.1:1 on card) |
| primary (accent text, icons, ring) | `#ef4444` (`0 84% 60%`) | same | links, focus ring, active nav |
| primary-solid (filled button) | `#dc2626` | same | button fill; hover `#b91c1c` |
| success | `#4caf7d`, text `#74d3a2`, tint 14% | `#2f8a5b` | Active, included, connected |
| warning | `#e0a63a`, text `#ebbd62`, tint 14% | `#a8741a` | Grace, 80% usage, differs-from-plan |
| read-only | `#e07a3a`, text `#f5a56f` | `#b4551a` | Read-only state |
| danger | `#ef4444`, text `#ff8a8a`, tint 14% | `#dc2626` | Blocked, limit reached, errors |
| info | `#5b9bd5`, text `#86bbe8`, tint 14% | `#2b6aa3` | updates ended, tips |

State color mapping (same on every screen): Active = success, Grace = warning, Read-only = read-only orange, Blocked = danger, Licensed = success, License problem = danger, Updates ended = info (never alarming).

Typography: Inter (already loaded), system fallback. Mono for keys and codes: `ui-monospace, Menlo, Consolas`.

| Token | Size / line | Weight | Use |
|---|---|---|---|
| h1 | 24 / 32 | 600 | page title |
| h2 | 18 / 26 | 600 | section |
| h3 | 15 / 22 | 600 | card title |
| body | 14 / 21 | 400 | default |
| label | 13 / 18 | 500 | form labels |
| small / help | 12 / 17 | 400 | help, table sub-lines |
| mono | 12 / 19 | 400 | keys, domains, codes |

Spacing (4px grid): 4, 8, 12, 16, 20, 24, 32, 40. Page padding 24 (16 under 900px). Card padding 16. Gap between cards 16.
Radii: `--radius: 0.5rem` (8px) controls and cards use `lg` = 12px for cards, 8px for controls, 6px small, 99px for badges and chips.
Shadows: modal `0 24px 60px rgba(0,0,0,.6)`; toast and sticky bar `0 8px 24px rgba(0,0,0,.45)`. Cards use a 1px border, no shadow.
Control sizes: button and input height 40 (small 32), switch 40x24. Touch targets on web at least 40, and on mobile at least 44.

```ts
// tailwind.config.ts: extend colors (existing hsl(var(--x)) pattern)
success: 'hsl(var(--success))', warning: 'hsl(var(--warning))', info: 'hsl(var(--info))', readonly: 'hsl(var(--readonly))',
'primary-solid': 'hsl(var(--primary-solid))'
```

### 2.2 Mobile "Nocturne" (matches `lib/theme/app_theme.dart`; no new colors needed except one)

| Token | Value | Use |
|---|---|---|
| `AppColors.bg` | `#0C0C0C` | screen |
| `surface` | `#191919` | cards, sheets, inputs |
| `text` | `#CFCFCF` | body text (12.5:1 on bg) |
| headings | `#F5F5F5` / `#F0F0F0` | titles |
| `accent` | `#F52E2F` | active tab, links, FAB outline |
| button fill (use `accent600`) | `#CF2E2C` | filled buttons, white text 5.1:1 (accent `#F52E2F` with white is 4.0:1, so do not use it as a fill for body-size text) |
| `neutral500` / `600` | `#949494` / `#747474` | secondary text (6.4:1 / 4.2:1, use 500 for text, 600 only for non-essential hints) |
| `divider` | `#CFCFCF` at 16% | lines |
| `success` / `warning` / `info` | `#4CAF7D` / `#E0A63A` / `#5B9BD5` | pills, banners (tint 12%) |
| `dangerGround` / `dangerText` / `dangerLine` | `#490002` / `#FF877A` / `#D02C2A` | blocked and read-only banners |

Radii: sm 4, md 8, lg 14 (cards, sheets), buttons and inputs 12. Spacing: existing `AppSpace` (8.4 step) plus 16 and 20 screen padding. Type: Inter via `google_fonts`; title 30/500 (login), 20-26/600 (screen titles), body 15, help 12-13. Icons: Phosphor (as used today). Icons named in this doc: `cloud`, `buildings`, `qr-code`, `lock`, `shield-check`, `clock`, `warning`, `wifi-slash`, `magnifying-glass`.
Shadows: existing `AppShadows` (1px ring `neutral800`; md adds soft black blur).
No light theme for mobile (Nocturne is dark only).

---

## 3. Component inventory

"Exists" means the shadcn/ui component is already in `components/ui` or the Flutter equivalent is already in the app. "New" means a new composed component to build.

| Component | Exists / New | Variants | States |
|---|---|---|---|
| Button (`button.tsx`) | Exists | primary (use `primary-solid`), secondary, outline, ghost, danger (outline red), sm, lg, icon | default, hover, focus (2px ring), disabled (45% opacity, `aria-disabled`), loading (spinner, label stays) |
| Input, Textarea, Select, Date (`input`, `select`, `calendar`) | Exists | text, number (right aligned), password, mono (keys), readonly | default, focus, error (red border + message with icon), disabled |
| Switch, Checkbox, Radio | Exists | switch is used for modules, checkbox for "Unlimited" and permissions | on, off, disabled, focus |
| Card, Tabs, Table, Badge | Exists | badge: neutral, success, warning, info, danger, outline, "over limit" | table: loading skeleton, empty, error |
| Alert (`alert.tsx`) | Exists | info, success, warning, danger, "lock" (grey, padlock) | with action buttons on the right |
| Dialog / AlertDialog | Exists | confirm (diff list), dependency prompt, form | open, submitting, error |
| Toast (`sonner`) | Exists | success (green edge), error (red edge) | auto-hide 4s, `role="status"` |
| Progress (`progress.tsx`) | Exists | usage bar: normal (green), warn at 80% (amber), full at 100% (red) | has `aria-valuenow`, text beside it |
| Skeleton | Exists | lines, card | - |
| **ModuleChecklist** | New | edit (switch rows), view (tick or lock rows), grouped by area with "n of m on" | row: on, off, "Differs from plan" (amber left edge + badge), disabled |
| **DependencyPrompt** | New | "needs" (turning on) and "also turns off" (turning off) | each has a primary action "Turn on all N" or "Turn off all N" and Cancel |
| **LimitRow / UsageRow** | New | number input + Unlimited checkbox + plan value + usage bar | unlimited, over limit (badge), differs from plan |
| **StateTrack** | New | 4-step strip Active, Grace, Read-only, Blocked with dates, current step highlighted | per state |
| **PlanBanner** | New | page-top full-width Alert: limit 80%, limit reached, grace, read-only, license warning | dismiss not allowed for read-only and limit reached; grace banner returns daily |
| **DiffList** | New | "Item  old -> new" rows inside confirm dialog | with extra warning rows |
| **StatusChip** | New | Active, Grace period, Read-only, Blocked, Licensed, Problem | - |
| **KeyBox** | New | mono, selectable, Copy and Download buttons | copied (toast) |
| **Stepper** | New | numbered steps, done = tick | current, done, upcoming |
| **NotIncludedPage** | New | centered padlock, title, 1 paragraph, 2 buttons | - |
| **LockNote** | New | padlock + "Set by your license" caption | - |
| **SavingBar** | New | sticky bar: "n unsaved changes", Discard, Review and save | disabled until a change |
| Empty state | Exists pattern | icon, one line, optional action | e.g. "No licenses issued yet." |
| Mobile: Option card, Sheet, Banner, Pill, Snackbar, Tab bar | Exists (Nocturne patterns) plus new `m-banner` | banner: info, warn, danger | tab bar items are built from the module list, so removed items leave no gap |

Rule for hidden things: when a module is off, do not render its tab, button, KPI card, menu item, filter or shortcut. Do not render a disabled version.

---

## 4. User flows

### F1. Founder tailors a firm (US-001, 003, 004, 005, 006, 011)

```mermaid
flowchart TD
  A[Firms list] --> B[Open firm, tab Plan and features]
  B --> C[Pick plan template]
  C --> D[Features and limits fill from template]
  D --> E{Change anything?}
  E -->|Toggle a module| F{Has dependencies?}
  F -->|Needs others off| G[Prompt: Turn on all N / Cancel]
  F -->|Others need it| H[Prompt: Turn off all N / Cancel]
  F -->|No| I[Row marked Differs from plan]
  G --> I
  H --> I
  E -->|Change limit or date| I
  I --> J[Review and save]
  J --> K[Confirm dialog lists every change, over-limit warnings, optional note]
  K --> L[Saved, toast, row added to history]
  L --> M[Firm sees change within 60 seconds]
```

### F2. Founder edits a plan template (US-005)
Plans list -> Edit (or New plan) -> change modules, limits, grace and read-only days -> Save -> confirm lists changes and the choice "Only apply to new firms" (default) or "Also update firms with no overrides" with the count -> toast "Plan saved". Legacy opens read-only with a lock note.

### F3. Firm hits a limit or expiry (US-007, 008)
```mermaid
flowchart LR
  A[Use under 80%] --> B[80%: amber banner to firm admin, alerts on mobile]
  B --> C[100%: red banner, Add refused with message, existing records still editable]
  D[Expiry date passes] --> E[Grace 5 days: daily banner, all works]
  E --> F[Read-only 30 days: view and export, Add and Edit refused]
  F --> G[Blocked: sign-in refused, data kept]
  G --> H[Founder sets a new date: Active at once]
  E --> H
  F --> H
```

### F4. Firm admin sees their plan and sets staff permissions (US-002, 010)
Sidebar -> Your plan (usage, features, expiry, provider contact). Employees -> pick employee -> permission editor lists only modules the firm has. Opening a link to an off module -> "Not in your plan" page -> Go to Service Requests or See your plan.

### F5. Founder issues a lifetime license (US-012, 015, 016)
```mermaid
flowchart TD
  A[Licenses, New license] --> B[Firm, hosting, domains, features, limits, options]
  B --> C[Review license: full summary]
  C -->|Back| B
  C --> D[Create license key]
  D --> E[Result: key, Copy, Download .lic, what to tell the firm]
  E --> F[Appears in Issued licenses with version]
  F --> G[Later: Add-on key makes version 2, or Recovery token]
```

### F6. Lifetime firm first run (US-013, 014, 015)
```mermaid
flowchart TD
  A[Open site first time] --> B[Paste key, Check key]
  B -->|Changed or malformed| X1[Invalid key page text, stay on step]
  B -->|Wrong address| X2[Wrong domain text, stay on step]
  B -->|Updates ended| C[Info note, can continue]
  B -->|Valid| C
  C --> D[Your firm: name, address, phone, logo]
  D --> E[Owner login: name, mobile, password]
  E --> F[Connections: storage, WhatsApp, with Test connection]
  F -->|Skip WhatsApp| G
  F --> G[Done: still-to-do list, mobile QR, Open SmartCare]
```
The wizard never appears again after step 5. If a key problem appears later, the owner reaches Settings, License to paste a new key.

### F7. Owner adds a feature later (US-016)
Founder: Licenses -> Add-on or upgrade key -> choose license -> turn on modules or raise limits -> Create add-on key (version n+1). Owner: Settings -> License -> paste key -> Apply -> "New key accepted" and the new modules appear within a minute.

### F8. Mobile connect (US-020)
```mermaid
flowchart TD
  A[First launch] --> B{Choice}
  B -->|SmartCare cloud, default| L1[Sign-in with cloud chip]
  B -->|My company's own SmartCare| C[Company options]
  C -->|Scan QR code| D[Camera]
  C -->|Type code or address| E[Connect]
  D --> F[Connecting: checks genuine server, secure connection, valid license]
  E --> F
  F -->|OK| L2[Sign-in showing company name and logo]
  F -->|Not found| X1[We could not find that company]
  F -->|Not secure| X2[This connection is not secure]
  F -->|License invalid| X3[Not available right now]
  F -->|No internet| X4[No internet connection]
  L2 --> S[Switch company at any time, signs out and clears cached data]
```

### F9. Mobile reads modules (US-002, 008)
After sign-in the app loads the module list and state (Active, Grace, Read-only, Blocked) and the limits flags. Tabs and More menu are built from it. The list is cached for offline use and refreshed on launch and when the app returns to the foreground. Old links to off modules show the neutral "Not available" page.

---

## 5. Screen specs

Common to all web screens: dark theme, left sidebar 240px (collapses to a top row under 900px), page header with title, one-line description and the main action on the right, content max width 1180px.

### 5.1 Screen 1: Plans (master admin, SaaS)

Purpose: create and edit plan templates (Basic, Pro, Enterprise, plus locked Legacy).
Route: Master admin, sidebar "Plans". Prototype: `design/1-plans.html`.

**List view, top to bottom**
1. Header: "Plans" / "Plan templates are starting points. After you give a plan to a firm, you can still change any single feature or limit for that firm." Button "New plan".
2. Table: Plan (name + short description), Firms on it, Modules ("8 of 21"), Employees, Requests / month, Storage, Grace + read-only ("5 + 30 days"), action "Edit" ("View" for Legacy).
3. Legacy row has a left grey edge and a badge "System" with a lock. Its text: "Every firm that existed before plans. Cannot be deleted." Limits show "100 or 200, as today".
4. Footnote: "Archived plans (1) stay attached to the firms already using them. Show archived".

States: loading (skeleton rows), error ("Could not load plans. Check your connection and try again." + Try again), empty cannot happen (Legacy always exists). Success: none needed.

**Edit view, top to bottom**
1. Breadcrumb "Plans / Pro". Title "Edit plan: Pro", sub "Used by 4 firms." Right: Duplicate, Archive.
2. For Legacy: lock Alert "Legacy is locked. It keeps every existing firm exactly as it was before plans. You can look, but not change it. To change one firm, open the firm and change it there." All fields read-only, no save bar.
3. Two cards: Plan name + short description; "When a plan ends": Grace days (default 5, help "Everything works, admins see a banner.") and Read-only days (default 30, help "View and export only. Then blocked.").
4. "Features": ModuleChecklist grouped by area (Repairs and service, Field work, Products and stock, Billing and reports, Messaging and access, Team and records). Each group header shows "n of m on". Each row: switch, name, one-line description, "Needs: ..." line. Collapsible "Which module needs which?" table.
5. "Limits": six rows (Employees, Engineers, Service requests per month, Products, File storage in GB, Branches). Each has a number box and an "Unlimited" checkbox. Help: "0 means none allowed". Service requests help: "Resets on the 1st of each month".
6. "When you save": radio "Only apply to new firms" (default, "The 4 firms already on Pro stay as they are.") or "Also update firms with no overrides" ("3 of 4 firms have no overrides and will change. 1 firm has overrides; only its non-overridden items change.").
7. Sticky bar: "n unsaved changes" - Cancel - "Save plan" (disabled until a change).

**Dependency behavior** (US-003)
- Turning ON a module whose requirements are off: switch stays off and a dialog opens. Title "<Module> needs other modules". Body "To turn on <Module>, these must also be on: <list>." Buttons "Turn on all N" (primary) and "Cancel". After confirming, a toast "Also turned on: ...".
- Turning OFF a module others need: dialog title "Turning off <Module> also turns off other modules". Body "These modules need <Module> and would stop working: <list>. Nothing is deleted; their data comes back if you turn them on again." Buttons "Turn off all N" and "Cancel".
- Dependencies are followed all the way (transitive). The server also refuses a bad combination; if it does, show the same wording as an inline error on the save bar.

**Save confirmation dialog**: "Save changes to this plan?" + DiffList ("Stock  On -> Off", "Employees limit  10 -> 15") + one line saying who is affected. Buttons "Keep editing", "Save plan". Success toast: "Plan saved. It was written to the audit log."
Responsive: limit rows stack on narrow screens; the sidebar becomes a top row.

### 5.2 Screen 2: Firm detail, "Plan and features" (master admin, SaaS)

Purpose: give a firm a plan, tune it, set its end date, see its state and usage, and see who changed what. Prototype: `design/2-firm-plan.html`.

Top to bottom:
1. Breadcrumb "Firms / Sharma Electronics Pvt Ltd"; title; admin contact line; StatusChip at right (Active, Grace period, Read-only, Blocked).
2. Tabs: Details, **Plan and features**, Staff, Payments.
3. **Access state card.** StateTrack of four steps with dates: Active "Until 14 Mar 2027", Grace "5 days, to 19 Mar 2027", Read-only "30 days, to 18 Apr 2027", Blocked "After 18 Apr 2027". Current step highlighted and labelled "(now)". Line under it explains the current state, for example Grace: "The plan ended on 08 Dec 2026. Everything still works until 13 Dec 2026. Admins see a banner every day." Read-only: "The firm can view and export only. Creating or changing anything is refused until 25 Dec 2026, then sign-in is blocked." Blocked: "Sign-in has been refused since 05 Nov 2026. All data is kept and comes back when you set a new date." For Grace, Read-only and Blocked an amber note: "Setting a new expiry date in the future makes this firm Active again straight away. Staff the firm switched off on purpose stay switched off." Dates are end of day India time.
4. **Plan and expiry card:** Plan select (Pro, Basic, Enterprise, Legacy) with text "Matches Pro exactly." or "3 items differ from Pro."; "Plan ends on" date; "Reset to plan" button ("Removes every override on this firm."). Choosing a plan fills all features and limits but does not save; a toast says "Plan applied. Features and limits now match Pro. Review before saving."
5. **Features:** ModuleChecklist in edit mode with base = the plan. Rows that differ get an amber left edge and a badge "Differs from plan: on" or "...: off". Heading shows a count badge "2 overrides".
6. **Limits and usage:** column headings Limit / This firm / Plan value / Used now. Each row: number input, Unlimited checkbox, "Plan: 50 GB", usage bar and "412 of 500". Bar turns amber from 80%, red at 100%. A limit below usage shows an "Over limit" badge. Help: "A limit set below current use is allowed. The firm is then over its limit: nothing is deleted, but it cannot add more until it is under again."
7. **Change history:** table When / Who / What changed ("Employees limit 10 -> 15") / Note. Read-only. "Export CSV". Caption "Read-only. Kept for 2 years."
8. Sticky bar: "n unsaved changes", Discard, "Review and save".

**Save confirmation** (dialog "Save these changes for <Firm>?"): DiffList of every change (plan, end date, module on/off, limit values), then Alert info "Takes effect for the firm's users within 60 seconds. Nothing is deleted. Turned-off modules keep their data and come back if you turn them on again.", an amber alert when any limit is now below usage ("Over limit after saving: Employees (12 used, limit 10). The firm keeps its records but cannot add more."), optional note field "Why are you changing this?". Buttons "Keep editing" and "Confirm and save". Success toast "Saved. The firm sees the change within 60 seconds."

States: loading (skeleton card), error ("Could not load this firm's plan. Nothing was changed. Try again."), save error (toast "Could not save. Nothing was changed." and the bar stays), conflict (another admin changed it: "This firm was changed by <name> a moment ago. Reload to see the latest.").
Responsive: three-column cards stack; limits grid becomes one column.

### 5.3 Screen 3: License issuer (master admin, Founder only, SaaS install)

Purpose: issue and manage lifetime licenses. Only on the Founder's own install. Prototype: `design/3-license-issuer.html`. Page title "Lifetime licenses" / "A license is a signed key that unlocks features for one firm on its own domain. Only this screen can make keys."

Tabs: **New license**, **Issued licenses** (count), **Add-on or upgrade key**, **Recovery token**.

**New license** (three steps in one tab):
1. *Form*, cards 1 to 5:
   1. Firm: legal name, contact person, contact email, address.
   2. Where it runs: Hosting radio ("On the firm's own server" / "Hosted by us"); Domain names (input, "Add domain", removable chips). Help "The key only works on these addresses. Add a test address now if they need one; changing it later means a new key." Error "Add at least one domain." Invalid text: "That does not look like a web address. Use the form service.firm.com".
   3. Features: "Start from" select (Pro, Basic, Enterprise, Nothing) then ModuleChecklist with dependency prompts. Note: "Multi-firm features (firms list, sign-ups, subscriptions) are always off in a lifetime copy. They are not listed here."
   4. Limits: six rows with Unlimited.
   5. Options: "Updates included until" (default today + 12 months; help "After this date the software keeps working; new versions are not provided."); White-label checkbox "Hide 'Powered by SmartCare'" (off, "This is a paid option."); internal notes (not in the key).
   Bottom bar "Next you will see exactly what the key unlocks." - "Review license".
2. *Summary*: warning Alert "Check this before you make the key. A key cannot be edited. To change anything later you issue a new version." Then firm, contact, hosting, domains, updates-until, white-label; "Modules it will unlock" as green badges with count and a "Not included" line; limits. Buttons "Back and edit", "Create license key".
3. *Result*: success Alert "License created: LIC-2026-0004 (version 1). It was added to Issued licenses and the audit log." KeyBox with the key; "Copy key", "Download .lic file", help "You can download it again any time from Issued licenses." Card "What to tell the firm": install on the domain, open it and paste the key, follow setup steps (about 15 minutes). Buttons "Issue another", "Go to issued licenses".

**Issued licenses:** table License (number + version + date), Firm, Domain, Modules ("14 of 21"), Updates until, Status (Active, Replaced by v2, Revoked, plus White-label badge), Download. Footnote "Revoking only reaches copies that check in. A copy that never connects keeps working." Empty: "No licenses issued yet. Create the first one in New license."

**Add-on or upgrade key:** select a license; info Alert shows current modules and limits; two cards "Add modules" (new ones marked "New") and "Change limits" (raised ones marked "Raised from 25"); warning Alert if anything is lowered ("This lowers what the firm already has. Reducing a license is unusual. Confirm with the firm first."); bar "Version 3 will unlock 2 more modules and raise 2 limits." - "Create add-on key". The old key stays valid until the new one is pasted.

**Recovery token:** info Alert "The token works once, only on that firm's domain, and stops working after 48 hours." License select, "How did you check it is really the owner?" text field, required checkbox "I have checked that I am speaking to the firm's owner.", button "Create recovery token" (disabled until ticked). Result card: token in KeyBox, "Valid until 12 Dec 2026, 4:30 pm (48 hours). Works once." Copy token. "Give it to the owner by phone. Logged in the audit log."

States: loading (button spinner "Create license key", min 0.7s so it feels deliberate), error ("Could not create the key. Nothing was saved. Try again."), signing key unavailable ("The signing key is not set up on this server. Contact the developer." with no retry).
Responsive: card grids stack, table scrolls sideways.

### 5.4 Screen 4: Firm admin web (SaaS firm): Your plan, banners, off modules, permissions

Prototype: `design/4-firm-plan-view.html` (banner switcher, "/on-site" deep-link button, Blocked button).

**Navigation.** Built from the firm's modules, then the person's permissions. Off modules have no entry at all. A caption under the sidebar in the prototype explains this; the real app shows no caption. "Account > Your plan" is always present for firm admins (not for employees).

**Your plan page**, top to bottom:
1. Title "Your plan" / "What your firm can use and how much you have used. Your provider sets this."
2. Three stat cards: Plan ("Pro", "Set by SmartCare"), Plan ends on ("14 Mar 2027", "in 94 days"), Status (StatusChip + one line such as "Everything is on.").
3. Usage card: a UsageRow per limit with bar and "412 of 500 (82%) - nearly full". Limits that are 0 show "Not in your plan". Caption "Updated when you open this page."
4. Features: ModuleChecklist in view mode: included rows show a green tick and badge "Included"; others show a padlock, the words "Not included. Contact your provider." and badge "Not included". Count on the right "16 included, 5 not included".
5. "Need something changed?" card: "Contact your provider. They can change features and limits for you." with support email and phone. No prices, no buttons to buy.
6. Plan history table (When, What changed), no internal notes.

**Banners** (full width, directly under the top of the page, above the sidebar layout):

| Banner | When | Style | Copy |
|---|---|---|---|
| Limit warning | any limit at 80% or more | warning | "You have used 412 of 500 service requests this month (82%). You can keep adding requests. If you need more, ask your provider." Action "See usage". |
| Limit reached | a limit at 100% | danger | "You have reached your limit of 500 service requests this month. You can still view, update and close existing requests. New requests can be added from 1 January, or when your provider raises the limit." Action "See usage". The Add button is disabled with a note above the list. Deleting something frees a slot. |
| Grace | expiry passed, within grace | warning | "Your plan ended on 08 Dec 2026. Everything keeps working until 13 Dec 2026. After that you can only view and export. Please contact your provider to renew." Action "See my plan". Shown on every page, every day. |
| Read-only | after grace, within read-only | danger with padlock | "View and export only. Your plan ended on 20 Nov 2026. You can view and download your records, but you cannot add or change anything. Sign-in stops on 25 Dec 2026. Please contact your provider." Cannot be dismissed. All Add and Edit buttons are disabled (`aria-disabled`, tooltip "View only"); Export and PDF buttons stay. |
| Blocked | after read-only | full page | see below |

Banners are shown to firm admins on web. Employees see the same banner text for grace and read-only (their buttons are disabled), but not the limit banners.

**Read-only behaviour on a list screen** (example Service Requests): "Export to Excel" stays; "New service request" is disabled; an info Alert above the table says "View only. Your plan ended, so you cannot add or change requests."

**"Not in your plan" page** (deep link or bookmark to an off module): centered padlock, h1 "<Module> is not in your plan", text "Your firm does not have this feature. Your records are safe and nothing has been lost. Please contact your provider if you need it.", buttons "Go to Service Requests" (first available module) and "See your plan", small line with support contact. HTTP status 403 with the stable code; the page is rendered by the client from that code. A record that refers to an off module (for example an old challan) still opens; the link shows as plain text.

**Blocked screen** (sign-in is refused, or an open session hits the block): centered card with the firm's name and logo, padlock, h1 "Your plan has ended", "Sign-in is paused for your firm. Your records are safe and are kept. Please contact your provider to start again.", buttons "Email support", "Call +91 ...". Line "Customers can still track their repairs with a code."

**Employee permission editor** (Employees > person > "What can he use?"): title "<Name>: what can he use?" / "Switch on the parts of SmartCare this employee may open." Lock Alert "Only features in your plan are shown. On-Site Service and Tally Billing are not in your plan, so they cannot be given to anyone." A switch row per available permission key (Service Requests, Contacts, Products, Companies, Stock, Installation, Transport Challans) filtered by the firm's modules. Help "If a feature is later removed from your plan and added back, Rahul's earlier choices are still here." Buttons Cancel, Save; toast "Saved. Rahul's access is updated."

States: Your plan loading (skeleton), error ("Could not load your plan. Try again."), empty not applicable. Responsive: stat cards stack; the usage row becomes label above bar.

### 5.5 Screen 5: First-run setup wizard (lifetime web)

Prototype: `design/5-setup-wizard.html` (buttons fill sample keys: Valid, Changed key, Wrong domain, Updates ended, Empty). Centered single column, no sidebar, Stepper "License, Your firm, Owner login, Connections, Done". Runs only once.

**Step 1: License.** Title "Welcome. Paste your license key." Help "You received this key from SmartCare when you bought the software. It starts with SCL1." Large mono textarea, primary button "Check key", caption "Nothing is sent to SmartCare. Checking happens on this computer."
- Empty: "Paste your license key to continue."
- Checking: spinner "Checking your key. This works offline."
- Valid: green "Key checked. This is what you bought." then a summary card: Firm, Web address, Features (count + green badges), Limits, Updates until, License number. Button changes to "Continue".
- Updates ended (still runs): the same summary plus info Alert "Your free updates ended on 10 Dec 2026. The software still works fully, with everything listed below. You just will not receive new versions unless you renew support." Continue enabled.
- Invalid or changed: danger "This key is not valid. It may have been changed or copied wrongly. Copy it again from the email you received, with no spaces at the start or end. If it still fails, contact SmartCare and quote LIC-SIGNATURE." Continue stays hidden.
- Wrong domain: danger "This key is for a different web address. It is made for service.acmeappliances.in, but this copy is running at localhost:3000. Open the software at the right address, or ask SmartCare for a key for this address. Quote LIC-DOMAIN."

**Step 2: Your firm.** "About your firm" / "This shows on your screens, printed papers and WhatsApp messages." Firm name (prefilled from the license, help "Filled in from your license. You can shorten it."), Address, Phone for customers, GST number (optional), Logo (square drop box, "Choose picture", help "PNG or JPG, square, at least 256 px."). Back, Continue. Logo too large: "That picture is too big. Use one under 2 MB."

**Step 3: Owner login.** "Create the owner login" / "This is the main login for your firm. It adds staff, sets roles and manages settings. It cannot change which features you have." Fields: Your name, Mobile number ("Used to sign in."), Email (optional), Password with strength meter (help "At least 12 characters, with letters and numbers." then "Good password." when strong), Type it again. Errors: "Use at least 12 characters.", "Use both letters and numbers." and "The two passwords are not the same." (Single-firm rule for the owner and firm admins, DECISIONS 2026-12-11: at least 12 characters with letters and digits. It also applies wherever an owner or firm-admin password is set later: owner-created and reset firm-admin passwords, profile change, forgot password and recovery.) Info Alert "If you forget this password: Call SmartCare. After they check it is you, they give you a code that works for 48 hours on your address only. Write this down and keep it safe." Button "Create login".

**Step 4: Connect your services.** "You can finish these later from Settings. Only connect what you have now."
- File storage: radio "This server's disk" (recommended to start, "Nothing to set up. Make sure the server is backed up.") or "My own file storage (S3, MinIO)" which reveals Address, Folder name (bucket), Access key, Secret key and "Test connection" (green "Connected" or red "Could not reach it. Check the address and keys.").
- WhatsApp Business (badge "Optional now"): lock Alert with link "Open the step-by-step guide", Phone number ID (help "A long number from your Meta dashboard. It is not your phone number."), Access token (password field, help "Stays on your server. Never shown again."), "Test connection". Loading "Testing...". Success: "Connected to +91 731 555 0142. Message templates found:" then a list with Approved / Waiting for Meta approval / Not found, and help "Missing templates can be added later. Messages that need them will not send until then." Failure: "WhatsApp did not accept these details. Check the phone number ID and token, then try again. Meta said: <message>."
- "Skip WhatsApp for now" shows: "If you skip WhatsApp: Automatic messages will not be sent and WhatsApp Notifications will show 'Setup needed'. You can still sign in with your password. Sign-in by WhatsApp code and 'forgot password' by code will not work until you connect it."
- Skippable only where safe: WhatsApp is skippable; storage defaults to local disk so it never blocks.

**Step 5: Done.** Green tick, "<Firm> is ready", "Sign in with the number you just set up.", button "Open SmartCare". "Still to do" list (Connect WhatsApp, Add your staff, Save your recovery note). Card "Connect the mobile app" with QR and company code ("Staff install SmartCare from the app store, then scan this code. Or type the company code ACME-4821. You can find this again in Settings.").

Responsive: single column at every width; max width 680px.

### 5.6 Screen 6: Owner (master login) settings (lifetime web)

Prototype: `design/6-owner-settings.html` (switchers: license state, white-label). Top-level nav shows only licensed modules plus "Settings". No Firms, Plans, Billing, Sign-ups, subscription or expiry UI anywhere. Footer and sidebar foot read "Powered by SmartCare" unless the license is white-label; then they show only the firm's name.

Tabs: **License**, **Users and roles**, **Branding**, **Service connections**.

**License tab** (default)
1. Lock Alert "Your features are set by your license. You can see them here but not change them. To add features or raise a limit, ask SmartCare for a new key and paste it below."
2. Stats: Status ("Licensed" / "Problem"), Updates until ("10 Dec 2027", "Then it still works"), Software version ("3.4.1", "Up to date").
3. Details card: License number and version, Web address, Issued to, Issued on, Branding ("Shows 'Powered by SmartCare'" or "White-label: your name only").
4. Usage and limits: bars (employees, engineers, requests this month, storage, products). No edit controls.
5. Features: ModuleChecklist view mode; off modules read "Not in your license. Contact SmartCare to add it."
6. "Add features or raise a limit": textarea "New license key", "Apply key". Success: "New key accepted (version 2). Branches and Transfers will appear within a minute. Nothing needs restarting and no data changes." Errors: empty "Paste your new key first."; wrong firm or older: "This key is for a different firm, or is older than your current key. Your features did not change. Quote LIC-MISMATCH to SmartCare." (Other codes use the same wording as the wizard.)
7. License states: Updates ended: info Alert "Free updates ended on 10 Dec 2026. Everything you bought keeps working. New versions are not included. Contact SmartCare if you want updates again." (no banner anywhere else, no mention on mobile). Problem with grace left (7 days by default): danger banner on every page for admins "There is a problem with your license. This copy is running at an address your license does not cover. Everything works for 5 more days, until 15 Dec 2026. Paste a new key in Settings, License, or contact SmartCare. Code LIC-DOMAIN." After grace: the **License problem page** (full page, no business screens): padlock-key, "License problem", "This copy of SmartCare cannot start because its license does not match this web address. Your data is safe and has not been touched.", Reason code, "License is for", "Running at", button "Contact SmartCare", and an owner sign-in that opens only the License page.

**Users and roles tab:** title with "Add user". Table Name, Role, Mobile, Status, "Permissions". Owner row has badge "You" and no actions. Switched-off users show "Switch on". Caption "21 of 25 employees used." plus a link "Need help from SmartCare? Create a support user" (temporary user, no remote access: decision Q13). Add user dialog: Name, Mobile number, Role (Employee, Firm admin, Engineer, Branch manager; roles for unlicensed modules are not offered; help "Branch manager is shown only because Branches and Transfers is in your license."). Permissions dialog: lock Alert "Only features in your license are listed. These cannot be added here." plus a checkbox per licensed permission key. At the employee limit: Add user disabled with "You have reached your limit of 25 employees. Switch someone off, or ask SmartCare for a bigger limit."

**Branding tab:** Firm name, Logo (Change logo), live preview card (logo, name, footer line), Alert "'Powered by SmartCare' is part of your license. Ask SmartCare if you want to remove it." or "Your license removes 'Powered by SmartCare'." Save toast "Branding saved."

**Service connections tab:** cards for File storage (Connected, where, used; Test connection; Change), WhatsApp Business ("Setup needed" badge or "Connected"; phone number ID, token; Test connection, Save, guide link), Message templates table (name, used for, status), Mobile app (QR, company code, "Download QR").

States: loading skeleton on each tab, error alert "Could not load settings. Try again.", saving toast, license problem states above.
Responsive: tabs scroll sideways; sidebar becomes a top row.

### 5.7 Screen 7: Mobile connect screen (Flutter, iOS and Android)

Prototype: `design/7-mobile-connect.html` (clickable; jump buttons for every state). Nocturne style: black ground, surface cards with a 1px grey ring, red accent outline for the selected option, filled buttons `#CF2E2C`. No price, plan, purchase, subscription or registration wording on any state (App Store 3.1.1).

**First launch** (only when no server is saved): centered logo, "SmartCare", "Where do you sign in?". Two option cards (min height 64, whole card tappable, `aria-pressed` equivalent via `Semantics(selected)`):
- "SmartCare cloud" / "Your firm uses SmartCare online." (selected by default)
- "My company's own SmartCare" / "Scan a QR code or type a company code."
Button "Continue". Note "You can change this later from the sign-in screen."
Cloud choice -> the current sign-in screen with an added chip "SmartCare cloud - Change". Company choice -> Company options.

**Company options:** back button, title "Connect to your company", "Ask your administrator for the QR code or company code." Filled button "Scan QR code"; divider "or"; field "Company code or web address" (placeholder "ACME-4821 or service.acmefirm.com", no autocapitalize); outline button "Connect". Note "Only connect to a company you work for."

**Scan QR:** full-screen camera with red corner frame; hint "Point at the QR code in your company's SmartCare, under Settings."; text button "Type a code instead". If camera permission is refused: "Camera access is off. You can type the code instead, or allow the camera in Settings."

**Connecting:** spinner "Connecting..." / "Checking the company. This takes a few seconds." with Cancel. The app checks: reachable, genuine SmartCare server, secure connection, valid license. Timeout 15 seconds -> offline error.

**Company sign-in:** logo (company logo, fallback initials tile) and company name as the title ("Acme Appliances"); chip "Secure connection - service.acmeappliances.in"; Mobile number and Password fields; "Sign in"; links "Sign in with WhatsApp code" and "Forgot?"; at the bottom "Not your company? Switch company" and, unless the license is white-label, "Powered by SmartCare". Company branding applies from this screen on (name and logo replace "SmartCare" in headers). If WhatsApp is not connected on that server, "Sign in with WhatsApp code" and the reset code option are hidden.

**Switch company** (also in Profile after sign-in): bottom sheet "Switch company?" / "You will be signed out of Acme Appliances. Saved data from that company is removed from this phone." Buttons "Switch company", "Cancel". If the offline queue holds unsent changes, add "N changes have not been sent yet and will be lost." and make the primary button "Send first" when online.

**Errors** (icon in a dark-red tile, title, one sentence, primary button, text button "Use SmartCare cloud instead"):
| State | Title | Text | Button |
|---|---|---|---|
| Not found | We could not find that company | Check the code or web address and try again. Ask your administrator if you are not sure. | Try again |
| Not a SmartCare server | That is not a SmartCare address | Check the address with your administrator. | Try again |
| Not secure | This connection is not secure | For your safety, SmartCare will not connect. Ask your administrator to check the company's web address. | Go back |
| License problem | Not available right now | This company's SmartCare is not available right now. Please contact your administrator. | Go back |
| Offline | No internet connection | Connect to Wi-Fi or mobile data, then try again. | Try again |

There is no "continue anyway" for insecure connections. Saved server persists across launches. Old app versions without this screen keep working against SmartCare cloud.
Platform conventions: iOS back chevron and swipe-back, bottom sheet with grab handle; Android system back closes the sheet or goes back; QR scanner via the existing `scan_screen.dart` camera plumbing; large tap areas of 44pt or more everywhere.

### 5.8 Screen 8: Mobile, disabled modules, read-only and blocked

Prototype: `design/8-mobile-modules.html` (static gallery of 8 phones; spec-only requirement exceeded).

1. **Tabs follow what the firm has.** The tab bar (`NavShell`) is built from enabled modules AND the person's permissions. A missing tab leaves no gap and no placeholder. Always: Home, Alerts, More. If a person has only one or two modules, the bar still shows Home, those modules and More.
2. **More menu lists only what exists.** Items for off modules are not rendered. Footer rows (Profile, Switch company) always stay. On iOS the existing `hideBusinessSubscriptionUi` already removes Billing; the same switch hides any plan wording on Android too.
3. **Old link or alert to an off module:** page "Not available" / "This feature is not available for your organization. Please contact your administrator." button "Go to Home". Alerts about off modules are not created, and old ones are hidden.
4. **Limit reached:** tapping the + button opens a sheet "Limit reached" / "Your organization has reached its limit of 500 service requests this month. Existing requests can still be updated. Please ask your administrator." button "OK". At 80%, admins get an alert in the Alerts list: "Your organization has used 80% of its service requests this month." No other text, no buttons to buy.
5. **Grace:** info/warn banner at the top of Home for everyone: "Access ends soon. Your organization's access ends on 13 Dec 2026. Please contact your administrator." (no price, no renew button).
6. **Read-only:** persistent red banner "View only. Your organization's access is limited right now. You can view and share, but not add or change." The FAB and all create buttons are removed. Edit and status actions that are still visible show a snackbar "View only. This action is not available right now." Viewing, search, PDFs, sharing and export still work. The offline queue holds writes and does not send them; they are kept and sent if access returns.
7. **Blocked at sign-in:** company name and logo, red banner "Access has ended. Your organization's access has ended. Please contact your administrator." buttons "Switch company" and "Track a repair with a code". An already signed-in session that becomes blocked is returned to this screen at next foreground.
8. **Lifetime license problem:** "This company's SmartCare is not available right now. Please contact your administrator." with "Try again" and "Switch company". No reason codes on mobile.

Rules: the state wording on mobile is identical on iOS and Android and never includes plan names, prices, "upgrade", "subscribe", "renew" or links to buy. The module list, state and limit flags come from the server after sign-in and are cached; the server remains the real gate (older app builds simply get the same neutral error).

---

## 6. Shared copy bank (strings ready for translation)

| Key | Text |
|---|---|
| `notIncluded.title` | "{module} is not in your plan" |
| `notIncluded.body` | "Your firm does not have this feature. Your records are safe and nothing has been lost. Please contact your provider if you need it." |
| `notIncluded.mobile` | "This feature is not available for your organization. Please contact your administrator." |
| `limit.reached` | "You have reached your limit of {n} {resource}. You can still view, update and close existing records." |
| `limit.refused` (action refused, web and API) | "Your firm has reached its limit of {n} {resource}. Ask your administrator to contact the provider." |
| `state.readonly.refused` (action refused) | "View only. Your plan ended, so you cannot add or change anything. Please contact your provider." |
| `state.blocked.signin` | "Your plan has ended. Please contact your provider." |
| `license.invalid` | "This key is not valid." |
| `license.domain` | "This key is for a different web address." |
| `license.updatesEnded` | "Your free updates ended on {date}. The software still works fully." |
| Reason codes | `LIC-SIGNATURE`, `LIC-DOMAIN`, `LIC-MISMATCH`, `LIC-MALFORMED`, `LIC-EXPIRED-CLOCK` (shown on web only, to the owner) |

Words to avoid for non-technical owners: "signature", "entitlement", "tenant", "token" (use "code" except for the 48-hour recovery token where the Founder says "token"), "domain" (say "web address" in firm-facing copy; the Founder issuer screen may say "domain").

---

## 7. Accessibility

- **Contrast (WCAG AA).** Body text `#fafafa` on `#121212`/`#1a1a1a` is above 15:1. Help text `#a6a6a6` on `#1a1a1a` is 7.1:1. White on `primary-solid #dc2626` is 4.8:1 (the lighter `#ef4444` is used only for text and icons on dark, at 5.0:1 on `#121212`, never as a fill under white body text). Status text colors are the lighter tints (`#74d3a2`, `#ebbd62`, `#ff8a8a`, `#86bbe8`) on 14% tinted backgrounds, all above 4.5:1. Mobile: `#CFCFCF` on `#0C0C0C` is 12.5:1, white on `#CF2E2C` is 5.1:1, secondary text uses neutral500 `#949494` (6.4:1).
- **Never color alone.** Every state has a word ("Grace period", "Over limit", "Included") and an icon (tick, padlock, warning). Usage bars always have the numbers beside them and `role="progressbar"` with `aria-valuenow`.
- **Touch and click targets.** Mobile at least 44pt (buttons 52, option cards 64, tab bar items 48). Web controls are 40px high (small buttons 32px are for dense tables only and have 8px spacing); chip remove buttons are 24px with padding.
- **Focus.** Every interactive element shows a 2px `#ef4444` outline with 2px offset on keyboard focus. Dialogs trap focus, focus the first control, close on Escape, and return focus to the trigger.
- **Labels.** Every input has a visible `<label>`; switches in module lists carry `aria-label` with the module name; icon-only buttons have `aria-label` ("Remove service.acmeappliances.in", "Back"). Errors are linked with `aria-describedby` and announced (`role="alert"` for banners that appear, `role="status"` for toasts).
- **Disabled controls** use `aria-disabled` and a tooltip or nearby sentence that says why ("View only"). Never rely on hover only.
- **Keyboard.** Tabs follow the ARIA tabs pattern (arrow keys), the wizard can be completed with keyboard only, tables scroll horizontally with focusable wrapper.
- **Motion.** Only spinner and skeleton shimmer; both stop under `prefers-reduced-motion`.
- **Mobile.** Dynamic Type / font scale up to 200% must not clip the connect screen (it scrolls); Semantics labels on QR frame ("Camera view. Point at the QR code."); screen reader announces banners when they appear.

---

## 8. Data each screen needs (for the architect to reconcile)

Names are suggestions. "Module catalogue" below means one server list used by every screen so the UI never hardcodes modules.

**Shared**
- Module catalogue: `key`, `name`, `description`, `group` (area), `requires[]` (keys), `tier` (feature | core | platform), `permissionKey?` (employee permission key such as `service-requests`), `sellable` (boolean). PRD's M1-M21 vs MODULES.md's 36 keys must be reconciled; the UI groups by `group` and only lists `sellable` modules.
- Limit catalogue: `key` (employees, engineers, requests-per-month, products, storage-gb, branches), `name`, `unit`, `resetsMonthly`.
- Firm entitlements: `modules{key:boolean}`, `limits{key: number | null}` (null = unlimited), `usage{key:number}`, `state` (active | grace | readonly | blocked), `expiresAt`, `graceEndsAt`, `readOnlyEndsAt`, `planId`, `planName`, `overriddenKeys[]`, `serverTime`. Same payload (trimmed) is sent to web and mobile after sign-in and cached.
- Standard error codes with HTTP 403: `FEATURE_NOT_INCLUDED` (+ `module`), `LIMIT_REACHED` (+ `limit`, `max`), `READ_ONLY`, `FIRM_BLOCKED`, `LICENSE_*` reason codes.

**Screen 1 (Plans)**
- List: plan `id`, `name`, `description`, `isSystem`, `archived`, `firmCount`, `moduleCount`, key limits, `graceDays`, `readOnlyDays`.
- Edit: full `modules{}`, `limits{}`, `firmsWithoutOverridesCount`, firm count; save with `applyToExistingFirms` flag; server-side dependency validation error listing the offending modules; audit entry written.

**Screen 2 (Firm: Plan and features)**
- Firm basics (name, admin name and phone), `planId`, `planBase{modules, limits}` (for "differs from plan"), firm `modules{}`, `limits{}`, `usage{}`, `expiresAt`, derived `state` and dates, history list (`when`, `actorName`, `field`, `oldValue`, `newValue`, `note`) with CSV export. Save request: the changes list and an optional note; response with the resulting state; list of limits now below usage; conflict check (`updatedAt`/etag).

**Screen 3 (License issuer)**
- Issue: firm legal name, contact name, email, address, hosting, `domains[]`, `modules[]`, `limits{}`, `updatesUntil`, `whiteLabel`, notes. Response: `licenseId`, `version`, `key` (text), file download.
- Issued list: `licenseId`, `version`, issued date, firm, domains, module count, `updatesUntil`, status (active | superseded | revoked), whiteLabel, download key.
- Add-on: current license (modules, limits) and new version request.
- Recovery token: `licenseId`, verification note; response `token`, `expiresAt`.
- Issuer availability flag (signing key present).

**Screen 4 (Firm admin web)**
- Entitlements above; provider contact (support email and phone, editable by Founder in settings); firm plan history without internal notes; for the permission editor: the employee's permission keys, the firm's enabled permission keys.
- Banner inputs: per-limit `usage` and `limit`, `state`, dates.

**Screen 5 (Setup wizard)**
- Key check result: `valid`, `reason` (INVALID | DOMAIN | MALFORMED | CLOCK), `firmName`, `domains`, `runningDomain`, `modules[]`, `limits{}`, `updatesUntil`, `updatesEnded`, `licenseId`, `version`.
- Submit: firm name, address, phone, GST, logo upload; owner name, mobile, email, password; storage choice and credentials; WhatsApp `phoneNumberId`, `accessToken`; test endpoints returning pass/fail, error text, and template list with status per template; `setupCompleted` flag; company code and QR payload.

**Screen 6 (Owner settings)**
- License view: status, `licenseId`, `version`, issuedTo, issuedAt, domains, `updatesUntil`, `whiteLabel`, software version, modules, limits, usage; apply-new-key endpoint with result or reason; license problem state with `graceEndsAt` and reason code.
- Users list (name, role, mobile, status), roles available for the licensed modules, permission keys available, employee limit and count; WhatsApp and storage status, template statuses; company code and QR.

**Screen 7 (Mobile connect)**
- Server probe response from an address or company code: `isSmartCare`, `secure`, `companyName`, `logoUrl`, `licenseValid`, `whiteLabel`, `apiBaseUrl`, `whatsappLoginAvailable`. For typed company codes, a resolver (directory) that maps a code to an address (PRD Q7).
- QR payload format (address + code) is defined by the architect.

**Screen 8 (Mobile modules)**
- After sign-in: enabled module keys, user's permission keys, `state` plus dates, limit flags (`atWarning`, `atLimit` per resource), `whiteLabel`, cache `fetchedAt`. No plan names, prices or purchase links are sent to mobile.

---

## 9. Assumptions

1. Module names and grouping follow PRD section 5.2 (M1-M21) because they are Founder-facing words; if the architect's catalogue differs, only the data changes, not the screens. Grouping labels are in the catalogue as `group`.
2. Starting plan contents in the prototype are examples only (Basic 8 modules, Pro 18, Enterprise 21; numbers like 10 employees or 500 requests are placeholders). The Founder sets real values.
3. The "Billing and History" module (M13) means a firm's own payments and bills. The subscription receipts shown to SaaS firms today belong to the platform and do not appear in a lifetime copy.
4. Wizard connections cover file storage and WhatsApp as asked. Email/SMS sender (PRD step 5) is left out because no email channel exists today (MODULES.md section 1); it can become a third card.
5. The owner role and "support user" idea follow decisions 2026-12-10: no remote backdoor, recovery by 48-hour token.
6. Dates use `DD Mon YYYY` and India time; "5 days" grace and "30 days" read-only are template defaults.
7. Light theme is not designed for the new screens (the master-admin and firm dashboards run dark today); tokens above include light values for later.
8. Web banners do not include a dismiss button for limit reached and read-only; grace returns daily.
9. Prototype copy for the Founder's support contact (email, phone) is placeholder text.
10. The mobile Phosphor icon names are suggestions; the prototype uses simple line icons.

## 10. Open questions (recommended answers)

| # | Question | Recommendation |
|---|---|---|
| D1 | Should a firm admin on SaaS see the provider's phone and email on "Your plan"? | Yes, set once by the Founder in master settings. No prices. |
| D2 | Should read-only firms still see the "New request" button disabled, or hidden? | Disabled with a one-line reason; users understand why, and fewer support calls. (Opposite of module-off, which is hidden.) |
| D3 | Can the Founder see a firm's plan-change history on the firm list as well as inside the firm? | Yes, add a global Audit log screen (nav item exists in the prototype but is not designed here; filter by firm, person, date, export CSV). |
| D4 | In lifetime mode, should the owner be able to hide a licensed module from staff? | Yes, through employee permissions only. Hiding for the whole firm is not allowed (that would be switching features). |
| D5 | Company code format and who runs the directory (PRD Q7). | Format `NAME-1234`. QR is the main route; code works only for Founder-hosted copies unless a directory is built. |
| D6 | Should the issuer warn when a key lists a module whose dependency is missing? | Not needed: the checklist forces dependencies, and the server rejects bad combinations. |
