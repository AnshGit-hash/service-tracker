# Third-party components in the SmartCare single-firm package

Each release bundles these images unmodified (`docker save` tarballs next to the compose file; see `docs/install/README-draft.md`). They are pinned by tag and digest in `docker/docker-compose.yml`. Digests were supplied by the Founder's decision (ARCHITECTURE P2.13.5) and have not been re-resolved here.

| Component | Image (pinned) | Role | Licence | Modified? |
|---|---|---|---|---|
| Silo | `pgsty/silo:RELEASE.2026-12-07T07-00-00Z@sha256:03a0c8c4...f293` | S3-compatible object storage (compose service name `minio`) | GNU AGPLv3 | No |
| Silo client (`mc`) | `pgsty/mc:RELEASE.2026-12-07T07-00-00Z@sha256:a06865b0...e6b9` | bucket setup, backup and restore (tools only) | GNU AGPLv3 | No |
| MongoDB Community | `mongo:8.0.40@sha256:a41c17ab...3908` | database (single-node replica set) | SSPL v1 (server); drivers and tools Apache-2.0 | No |
| Caddy | `caddy:2.11.9@sha256:ba5419d5...4ab7` | reverse proxy, automatic HTTPS | Apache-2.0 | No |
| SmartCare app | `smartcare/app:<version>-single-firm` | the product | Proprietary (per the sale licence) | n/a |

The full digests are in `docker/docker-compose.yml`.

## Source of the exact pinned versions

AGPLv3 and SSPL ask that the source of the version you run is available to those who receive it over a network or in a package. Because the images are unmodified, the upstream source for the pinned version is the corresponding source.

| Component | Where the source for the pinned version is | Status |
|---|---|---|
| Silo `RELEASE.2026-12-07T07-00-00Z` | https://github.com/pgsty/silo, tag `RELEASE.2026-12-07T07-00-00Z` (releases: https://github.com/pgsty/silo/releases; predecessor repo https://github.com/pgsty/minio) | repo and tag confirmed read-only via `gh api` |
| `mc` `RELEASE.2026-12-07T07-00-00Z` | https://github.com/pgsty/mc, tag `RELEASE.2026-12-07T07-00-00Z` | repo and tag confirmed read-only via `gh api` |
| MongoDB 8.0.40 | https://github.com/mongodb/mongo, tag `r8.0.40` | upstream |
| Caddy 2.11.9 | https://github.com/caddyserver/caddy, tag `v2.11.9` | upstream |
| Founder-hosted source mirror (optional, recommended) | `<FOUNDER: URL of a mirror holding the source archives of the pinned versions>` | placeholder |

Licence texts: ship the licence files of each component with the release (`licenses/` folder in the tarball, T-231). Keep the notices that the images already contain.

## Naming in customer documents

Silo is "MinIO-compatible object storage". Do not call it MinIO in customer-facing guides, the installer output or the wizard. Internal names stay `minio` (service name, volume, `MINIO_*` variables) so nothing in the app changes.

## Notes

- MongoDB 8 needs a CPU with AVX (x86-64) or ARMv8.2-A (ARM). `smartcare install` checks this.
- The SaaS (smarttcare.com) does not ship any of this to customers; it runs its own copies. The move of its storage to Silo is planned in `docs/runbooks/SAAS-STORAGE-MIGRATION.md` and is not approved to start.
- Not legal advice: have the licence obligations (AGPLv3 network clause for Silo, SSPL section 13 for offering MongoDB as a service) reviewed before the first Founder-hosted copy.
