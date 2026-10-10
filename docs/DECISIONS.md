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
