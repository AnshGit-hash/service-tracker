# Tasks

## In progress
T-001 | Security audit: web app + API (latest master) | code-reviewer | done (changes required: 2 Critical, 8 High) | report → docs/SECURITY_REVIEW_WEB.md
T-002 | Security + bug review: Flutter app (latest master) | code-reviewer | done (changes required: 3 High, 7 Medium) | report → docs/REVIEW_MOBILE.md

T-003 | Batch 1 urgent server security fixes (branch security/urgent-fixes) | backend-engineer | done, awaiting QA | C1,C2,H1-H6 fixed; tested on local throwaway DB
T-008 | Master-admin 'Pending sign-ups' approve/reject screen (web) | frontend-engineer | done, awaiting QA | not yet browser-tested
T-004 | Upgrade Next.js to 16.3.8 (H7) | devops-engineer | done | build passes; critical advisory closed; lint has 768 pre-existing errors
T-009 | Fix QA BUG-001..004 + review B1,B3-B7,B11 (+B9,B12,B14,B17) | backend-engineer | done | QA re-test GO (201 pass); BUG-005 fixed after
T-010 | Commit batch 1 locally + .env.example (no push) | devops-engineer | done | 4485c2e, a0667fd, 16c7c60; msg of 4485c2e over-claims L1/L2/M7 — correct before push
T-007 | Batch 2 mobile fixes (branch mobile/batch2-fixes) | mobile-engineer, devops | PR #65 merged by Founder (7875f67); test APK on Desktop | 578 tests pass, analyze clean; QA_REPORT_MOBILE.md, REVIEW_BATCH2.md
T-014 | WhatsApp webhook banner: record rejected-call source, only alarm on Meta-looking rejections (branch fix/whatsapp-webhook-diagnostics) | backend-engineer, devops | merged + deployed by Founder |
## Backlog
T-011 | PR #63 security fixes | devops-engineer | merged (2062846) and DEPLOYED by Founder | post-deploy checks pending
T-012 | Old public PDFs (B2) | Founder | deferred |
T-013 | ai-team branch (agent setup, Xcode team, pptx + design prototype) — push? | Founder | needs decision |

T-005 | QA + re-review of batch 1 | qa-engineer, code-reviewer | done: NO-GO until fixes | QA_REPORT.md, REVIEW_BATCH1.md
T-006 | Founder rotates leaked secrets (ChatMitra token, MinIO, MongoDB admin) | Founder | waiting |

## In review
## Done
## Blocked

## Milestone WS: serial purchase-date anchor (branch feature/serial-purchase-anchor; design: zoel-india-trace/docs/WARRANTY_ARCHITECTURE.md sec 15-16)
T-091 | Prepare ST repo, branch and local test replica set | devops-engineer | done |
T-092 | WS: data model + anchor resolution (purchase date/months per serial, replacement inheritance, shadow mode, per-firm off switch) | backend-engineer | todo |
T-093 | WS: API changes (mandatory purchase date, first-registration fix on same open job, admin-only corrections with 10-300 char reason, audit) | backend-engineer | todo |
T-094 | WS: web UI (purchase date input, correction dialog for firm admin) | frontend-engineer | todo |
T-095 | WS: Flutter app parity | mobile-engineer | todo |
T-096 | WS: QA + dry run against a mongodump of smart-care (Founder provides) + shadow-mode rollout checklist | qa-engineer, devops-engineer | todo |

## Milestone LIC: modular features, subscriptions and lifetime (single-firm) edition — intake 2026-12-10
T-100 | Founder answers intake questions | Founder | done 2026-12-10 | see DECISIONS.md
T-101 | Map every feature module (web, API, Flutter) + document system as-is (docs/ARCHITECTURE.md, docs/API.md) | architect | done | ARCHITECTURE.md, API.md, MODULES.md (36 modules)
T-102 | PRD for feature flags, plans, limits, licensing, single-firm mode (docs/PRD.md) | product-manager | done, awaiting Founder review (Gate 1) | 14 open questions
T-103 | Gate 1: Founder approves LIC scope, release order and open questions (PRD sec 12 + architect questions) | Founder | done 2026-12-10 | approved, see DECISIONS.md
T-104 | Fix deploy blockers for a 2nd install: hard-coded storage host (upload.service.ts:23), inverted MINIO_USE_SSL (upload.service.ts:17, pdf-utils.ts:27), no first-masterAdmin script | backend-engineer | backlog (R2) |
T-105 | Fact check: who calls /api/cron/reset-monthly-counts in production? (nothing in repo schedules it) | Founder | open |
T-106 | LIC technical design: module registry, entitlements, plans/limits, expiry states, single-firm mode, license format/signing/verification, mobile connect, packaging; PLAN.md milestones | architect | done | ARCHITECTURE Part 2, API.md L1-L5, PLAN.md (T-110..T-236)
T-107 | LIC UX: master-admin plan/feature screens, firm feature view, expiry banners/read-only, license issuer, setup wizard, master login, mobile connect screen; DESIGN.md + prototypes | ui-ux-designer | done; Manager opened all 8 prototypes over local server, no console errors | reconcile DESIGN.md sec 8 data needs + installation→engineers dependency with architect
T-108 | Update PRD with Gate 1 decisions | product-manager | done | Q10 recovery token kept (owner-requested, one-time; consistent with Q16 no standing access). NOTE: PRD US-008 "rollout repair" of staff deactivated by past expiries touches prod data and cannot tell deliberate vs expiry deactivations — needs Founder approval before any run
T-109 | Gate 2: Founder approves design + plan (R1 4-6 wks, R2 4-5 wks, R3 3-4 wks) and decisions D1-D8 + design D1-D5 | Founder | done 2026-12-11 | approved
T-110+ | R1 build tasks per docs/PLAN.md | team | backlog, starts after Gate 2 |

## R1 build (branch feature/lic-r1 from origin/master 11ac843; no upstream set — never push to master)
T-110 | Module registry, route table, access functions | backend-engineer | in progress (wave R1-A) |
T-130 | Web entitlements provider, error mapping, Not-included page | frontend-engineer | in progress (wave R1-A) |
T-140 | Flutter entitlements core | mobile-engineer | in progress (wave R1-A) |
T-160 | CI pipeline + commit planning docs on branch | devops-engineer | in progress (wave R1-A) |
T-111..T-120, T-131..T-135, T-141..T-142 | Waves R1-B..D per PLAN.md | team | backlog |
T-150, T-151, T-161 | R1 QA, mobile QA, rollout runbook | qa, devops | backlog |
