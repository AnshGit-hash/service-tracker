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
