# Runbook: LIC Release 2 (single-firm edition) - SaaS deploy notes

Status: STUB. Only the SaaS deploy notes from the R2 security review are here; the full single-firm install, upgrade and recovery runbook is still to be written. Nothing in this file has been run against production.

## Storage: upload links now follow STORAGE_PUBLIC_URL / MINIO_PUBLIC_URL (review L12)

- Public links of uploaded files are now built from `STORAGE_PUBLIC_URL`, falling back to `MINIO_PUBLIC_URL`.
- Before deploying R2 to the SaaS, production must have `MINIO_PUBLIC_URL` either unset or equal to `https://storage.smarttcare.com`. Any other value changes the links of newly uploaded files. The Founder will confirm the production value. Older links keep working only if listed in `STORAGE_LEGACY_PUBLIC_URLS`.
- `MINIO_USE_SSL` is deprecated (its meaning is inverted) and is honoured only when `STORAGE_USE_SSL` is unset.

## Known advisory: archiver -> readdir-glob (moderate)

`npm audit --omit=dev` flags `archiver` through `readdir-glob` (moderate). It is not reachable: the data export only uses `archive.append(...)` and never calls `glob`/`directory`, so `readdir-glob` is never invoked. Do not take npm's suggested fix (a semver-major downgrade of archiver). Revisit if the export ever starts adding directories or globs.
