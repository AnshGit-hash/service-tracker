# Runbook: LIC Release 2 (single-firm edition) - SaaS deploy notes

Status: STUB. Only the SaaS deploy notes from the R2 security review are here; the full single-firm install, upgrade and recovery runbook is still to be written. Nothing in this file has been run against production.

## Storage: upload links now follow STORAGE_PUBLIC_URL / MINIO_PUBLIC_URL (review L12)

- Public links of uploaded files are now built from `STORAGE_PUBLIC_URL`, falling back to `MINIO_PUBLIC_URL`.
- Before deploying R2 to the SaaS, production must have `MINIO_PUBLIC_URL` either unset or equal to `https://storage.smarttcare.com`. Any other value changes the links of newly uploaded files. The Founder will confirm the production value. Older links keep working only if listed in `STORAGE_LEGACY_PUBLIC_URLS`.
- `MINIO_USE_SSL` is deprecated (its meaning is inverted) and is honoured only when `STORAGE_USE_SSL` is unset.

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

## WhatsApp: owner recovery notices

WhatsApp: lifetime firms must have an approved template `smartcare_recovery_notice` (or the name set in the template map) for owner recovery notices; email is also sent.
