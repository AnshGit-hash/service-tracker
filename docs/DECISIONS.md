# Decisions (date | decision | why | decided by)
2026-10-09 | Firm/service-center self sign-up becomes pending until masterAdmin approves | Audit C1: anyone could create active admin accounts | Manager (recommended default; Founder asked to proceed with urgent fixes)
2026-10-09 | Production = Founder VPS behind Cloudflare proxy; MongoDB + MinIO on same VPS, exposed via mongo.zoelindia.com / storage / console.storage subdomains | Hosting facts for CLIENT_IP_HEADER=cf-connecting-ip | Founder
2026-10-09 | Secret rotation (H8) deferred | Founder plans to rotate later; Manager flagged risk given internet-exposed MongoDB/MinIO | Founder
2026-10-09 | Old guessable public PDFs (B2) deferred | Revisit later | Founder
2026-10-09 | Push security/urgent-fixes + unpushed local branches and open PRs | Founder approval | Founder
2026-10-09 | Add .gitguardian.yaml ignoring tests/security/** | GitGuardian flagged dummy test passwords (false positives) | Founder
2026-10-09 | Push ai-team branch incl. presentation pptx + design prototype | Founder: "upload all three" (overrides earlier never-commit rule for these files) | Founder
2026-10-09 | Delete outdated local feat-mobile-rma-excel-export | Superseded by xlsx export in master | Founder
2026-10-09 | Keep MongoDB port open to internet for now; block later | Founder choice; Manager advised blocking 27017 given leaked admin password | Founder
2026-10-09 | Batch 1 security server update deployed to production by Founder | Founder reported live site runs it | Founder
2026-10-09 | #65 and #66 merged; master 3603143 deployed | Founder reported | Founder
2026-10-10 | Serial purchase-date anchoring applies to all firms (shadow mode first, per-firm off switch) | WS milestone | Founder
2026-10-10 | Purchase date is mandatory; no 'unknown' option | WS milestone | Founder
2026-10-10 | A replacement takes the original's purchase date and months, even with its own production record or a later scan | WS milestone | Founder
2026-10-10 | Latest replacement event wins: a unit re-issued to another customer takes that customer's replaced unit's date | WS milestone | Founder
2026-10-10 | The first-registration date is fixable on the same open job if it is the serial's only job | WS milestone | Founder
2026-10-10 | Corrections only by firm admin with a 10-300 char reason, audited | WS milestone | Founder
2026-12-10 | One codebase, two editions: multi-firm subscription (SaaS) and single-firm lifetime; every feature switchable per firm by master admin | Founder business model: subscriptions with per-firm features, plus one-time lifetime sale | Founder
2026-12-10 | Lifetime copies can run on the firm's own server (install package) OR be hosted by the Founder; firm chooses | Flexibility per deal | Founder
2026-12-10 | Lifetime delivery = compiled package (no source) + signed license key locking features and domain; only Founder can issue keys | Protect against copying/reselling; enables add-on sales | Founder
2026-12-10 | Lifetime firm's master login manages users/roles/settings only; features locked by license; add-ons via new key | Paid features stay paid | Founder
2026-12-10 | Mobile: same store app for all; lifetime firm staff connect via company code / QR to their server | Avoid per-firm store builds | Founder
2026-12-10 | Assumed: editable plan templates + per-firm overrides of features/limits; renewals stay manual (expiry set by master admin) for now | Low-stakes default, Founder may change | Manager
2026-12-10 | Gate 1 approved: LIC scope + release order R1 (SaaS module switches, plans, limits, Legacy plan = all on for existing firms, audit) → R2 (single-firm mode, license issue/verify, setup wizard, master login, add-on keys) → R3 (mobile company code/QR, install package, updates) | PRD docs/PRD.md | Founder
2026-12-10 | PRD recommended defaults accepted: Q1-Q3, Q6-Q14 (templates Basic/Pro/Enterprise + Legacy; limits on employees/engineers/monthly requests/products/storage/branches, numbers set later from usage report; no required phone-home, optional revocation check that never locks; QR primary + Founder directory for codes; Founder-run SaaS→lifetime migration; firm branding + "Powered by SmartCare" unless white-label flag; full data export; signed 48h recovery token; no remote backdoor; end customers not limited) | PRD sec 12 | Founder
2026-12-10 | SaaS expiry: 5-day grace → 30 days read-only (view/export) → blocked; never change users' own active/inactive status on expiry or renewal | Today's lockout deactivates all users and renewal reactivates deliberately disabled staff | Founder
2026-12-10 | Lifetime updates: first 12 months included, then optional yearly AMC; security fixes always offered; software keeps running without AMC | Recurring income without locking customers | Founder
2026-12-10 | Lifetime WhatsApp: firm's own Meta WhatsApp Business number/templates (guide provided); Founder's number available as a paid hosted option | Truly standalone install | Founder
2026-12-10 | Architect defaults adopted: master-password override exists in lifetime only for the firm's master login (no Founder access); service centers need separate accounts per server; service-center orgs get free accounts (no plans) | Low-stakes, consistent with no-backdoor decision | Manager
2026-12-11 | Gate 2 approved: design (ARCHITECTURE Part 2, API.md LIC, DESIGN.md) and PLAN.md R1→R2→R3; start R1 on a new branch | Founder | Founder
2026-12-11 | Recommended defaults accepted: architect D2 (monthly count from real requests per calendar month), D3 (expired Legacy firms get 30-day read-only), D5 (no auto-reactivation; Founder picks per firm at renewal), D6 (Founder WhatsApp add-on only for Founder-hosted copies), D7 (Tally not sold to lifetime until sync tool exists), D8 (no new accounts); "Billing and History" non-switchable (20 modules); design D1-D5 (disabled Add buttons with reason in read-only, provider contact on plan page without prices, global audit log screen, lifetime owner cannot hide licensed modules firm-wide, company code NAME-1234 with QR primary) | Gate 2 | Founder
2026-12-11 | Legacy basic employee cap = 2 (today's server-enforced value); UI fixed to show 2 | No behavior change for existing firms | Founder
2026-12-11 | Closing MongoDB port + rotating leaked secrets deferred again; Founder accepts risk (incl. forged licenses if server breached). Manager will re-raise before first real license is issued (R2) | Founder choice | Founder
2026-12-11 | Mobile shows no expiry dates (grace banner neutral, no date); blocked text says "contact your administrator" | PRD US-002 + App Store 3.1.1 safety over DESIGN 5.8 | Manager
2026-12-11 | System-generated PDFs (RMA, challan, invoice, report) are never blocked by the storage limit (bytes still counted); only user uploads are refused at the limit | A firm must always be able to produce its paperwork | Manager
2026-12-11 | ENTITLEMENTS_ENFORCEMENT defaults to shadow when unset/unknown (architecture said on) | A missing env var on deploy must never start refusing requests | Manager
2026-12-11 | Review H1: rules that exist in production today must never be relaxed by shadow mode. New env LIMITS_ENFORCEMENT (on|shadow|off, default on) governs all limits AND lifecycle (grace→read-only→blocked); ENTITLEMENTS_ENFORCEMENT (default shadow) governs only module/feature gating | "Legacy firms see zero behaviour change" must hold during the shadow week | Manager
2026-12-11 | Review H2: entitlement/lifecycle infrastructure errors fail OPEN with a loud error log (never 500 for users); BUSINESS_TIMEZONE validated with fallback Asia/Kolkata; invalid stored expiry dates treated as no expiry + logged (matches today's behaviour) | A config typo or one bad record must not take down all firms | Manager
2026-12-11 | Review M2: offline writes held during read-only that are older than 72 h are not auto-replayed; the user reviews and sends or discards them | Stale writes landing weeks later is surprising | Manager
2026-12-11 | Review L: account deletion stays allowed for read-only/blocked firms (data-protection request) | Legal/app-store requirement | Manager
2026-12-11 | Push feature/lic-r1 to GitHub and open a PR to master (no merge, no deploy) so CI runs the full suite incl. PDF/canvas | Founder review + CI coverage the Mac can't give | Founder
2026-12-11 | Start R2 (license key + single-firm edition) now, in parallel with the Founder's R1 rollout | Speed; separate code areas | Founder
2026-12-11 | Test license key may only be trusted when NODE_ENV=test (inlined at build); never via a runtime env var; test key material lives only in tests/ fixtures; CI fails if its kid or marker is in a build | A lifetime firm controls its own server env; a runtime switch would let it forge licenses | Manager
2026-12-11 | Single-firm owner/admin password rule = 12+ chars with letters and digits (API/ARCH), DESIGN's 10 is superseded | Consistency; stronger for the master login | Manager
2026-12-11 | Locked-out License-problem page may show the provider (Founder) contact from the license before sign-in | Locked-out firm needs to reach the seller; it is the Founder's business contact, not firm data | Manager
2026-12-11 | A damaged newest license key does NOT fall back to an older stored key; install becomes unlicensed until the owner re-pastes | Fallback would let a firm damage the newest key to get an older, more generous one back | Manager
2026-12-11 | Install nodemailer (+@types) and archiver (+@types) from npm | Email OTP fallback (T-177) and one-zip data export (T-179) | Founder
2026-12-11 | Phone-number change OTP is WhatsApp-only to the NEW number; no email fallback (single-firm without WhatsApp: admin changes it) | Phone is a login identity; must prove ownership of the new number | Manager
2026-12-11 | Tally collections "all" stored literally = no filter (not a snapshot) | New collections should appear without re-saving | Manager
2026-12-11 | Wizard steps before an owner exists are audited as system:setup | Every change audited; no fake user | Manager
2026-12-11 | SETUP_REQUIRED gate fails CLOSED on DB error in single-firm (exception to fail-open) | Before setup there is no owner; an open API on a fresh install is riskier than a 503 | Manager
2026-12-11 | Recovery token stays remote (master-admin issued), but add owner notification on redemption, re-auth (password re-entry) + rate limit on issuing | Founder prefers being able to recover remotely; residual risk: a compromised master-admin account/DB can still take over lifetime installs | Founder
2026-12-11 | WhatsApp media XSS fix ships as separate hotfix PR off master, ahead of R1/R2 | Live SaaS exposure | Founder
2026-12-11 | Owner recovery notice is dismissible per browser session (reappears on next sign-in session) | Visible enough without blocking work; API.md to be aligned | Manager
2026-12-11 | GitGuardian 7 'Generic Password' hits on PR #75 are false positives (dummy passwords for throwaway test users, fixed or generated per run); no code change, no history rewrite | All in tests/**, local _test DBs only | Manager (Founder to mark resolved in GitGuardian)
