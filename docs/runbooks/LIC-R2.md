# Runbook: LIC Release 2 (single-firm edition) - reference notes

Status: STUB. The SaaS deploy notes now live in `GO-LIVE.md`. What is left here is reference for the single-firm edition: the advisory and the recovery notice template. The full single-firm install, upgrade and recovery runbook is still to be written. Nothing in this file has been run against production.

## SaaS deploy: moved to GO-LIVE.md

Releases 1, 2 and 3 went to smarttcare.com in one deploy on 17 December 2026. The SaaS notes that were here now live only in [`GO-LIVE.md`](GO-LIVE.md), so they cannot drift apart:

- Storage links (`STORAGE_PUBLIC_URL` / `MINIO_PUBLIC_URL`, review L12), the deprecated `MINIO_USE_SSL`: `GO-LIVE.md` section 2 item 2 and step A3, and Appendix 3.
- The private export bucket: the facts stay in the section "Private export bucket (SaaS)" below. `GO-LIVE.md` smoke test E9 tests it.

## Known advisory: archiver -> readdir-glob (moderate)

`npm audit --omit=dev` flags `archiver` through `readdir-glob` (moderate). It is not reachable: the data export only uses `archive.append(...)` and never calls `glob`/`directory`, so `readdir-glob` is never invoked. Do not take npm's suggested fix (a semver-major downgrade of archiver). Revisit if the export ever starts adding directories or globs.

## Owner-recovery notice: WhatsApp template (backend, review N2)

When a recovery token resets the owner's credentials, the install tells the OLD owner contact. WhatsApp only delivers business-initiated messages that use an approved template, so the firm must get this template approved on its own WhatsApp Business account:

- Logical name `recovery_notice` (default name `smartcare_recovery_notice`, language `en`; override it in the template map in the owner settings).
- Body variables: `{{1}}` date and time (UTC), `{{2}}` license id. Suggested body: "The owner sign-in of your SmartCare server was reset with a recovery token on {{1}} (license {{2}}). If you did not ask for this, contact your provider and check your server now."
- Without the template (or without WhatsApp), the install falls back to e-mail when SMTP is set up. With neither, the recovery still works and is audited, but the old owner is not told; the audit entry `recovery.notify` shows the outcome per channel (`accepted` means the provider took it, not that it was delivered).

## Private export bucket (SaaS)

- The export bucket is `<STORAGE_BUCKET>-private` (default `smart-care-private`), or `STORAGE_PRIVATE_BUCKET`. Create it before deploy if the storage key can't create buckets.
- It must stay private (no anonymous policy).
- Check with `mc anonymous get <alias>/<bucket>`, which must say private/none. The server log shows `[export] the export bucket "<name>" is private` on first export.
