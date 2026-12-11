# Runbook: move smarttcare.com storage from MinIO to Silo (PLAN ONLY)

Status: PLAN. Nothing in this file has been run. **Nothing touches the live server without the Founder's go-live approval** (sign-off box 1). Every command marked READ-ONLY changes nothing; everything else is listed under the path that uses it. Never run any of it against production while a step is unclear: stop and ask.

Why: the lifetime package ships Silo (ARCHITECTURE P2.13.5). Running the same storage on the SaaS keeps one thing to learn and support. It is not urgent and has no customer-visible benefit, so it can wait for a quiet window or be dropped.

Placeholders for the Founder: `<DATA_DIR>` (MinIO data folder on the VPS), `<MINIO_CONTAINER_OR_SERVICE>`, `<BUCKETS>` (default `smart-care`, plus `smart-care-private` if it exists), `<TOTAL_SIZE>`, `<OBJECT_COUNT>`, `<MAINT_WINDOW>`, `<OFFSITE_BACKUP_TARGET>`.

## 0. Facts to collect first (READ-ONLY, on the VPS)

```
# How MinIO is run and where the data is
docker ps --format '{{.Names}}\t{{.Image}}' | grep -i minio      # or: systemctl status minio
docker inspect <MINIO_CONTAINER_OR_SERVICE> --format '{{json .Mounts}}'   # find <DATA_DIR>

# The on-disk format. This decides the path.
sudo cat <DATA_DIR>/.minio.sys/format.json

# Size and object count per bucket (mc must already be configured with a read-only user, or use the MinIO console)
mc du local/smart-care ; mc ls --recursive local/smart-care | wc -l
df -h <DATA_DIR>
```

Read `format.json`:
- `"format":"fs"` (a small file with an `fs` block): legacy single-disk **fs** mode. Objects are plain files. Go to **Path B**.
- `"format":"xl-single"` or `"format":"xl"` (with an `xl` block listing the disk set): erasure-code layout, objects are folders holding `xl.meta`. Go to **Path A** only if the checks below pass.
- Anything else, or the file is missing: stop, send the output to the architect.

Record: MinIO release (`minio --version` or the image tag): `<FILL>`; format: `<FILL>`; size: `<TOTAL_SIZE>`; objects: `<OBJECT_COUNT>`.

Path A is allowed only if: format is `xl`/`xl-single`; the Silo release notes state compatibility with data written by the running MinIO release `<FILL, architect to confirm>`; and the test in step 1 passes on a COPY of the data.

## 1. Rehearse on a copy (no production impact)

On a different machine or the VPS with spare disk (check `df`), copy the backup from step 2 into a scratch folder and start Silo on it with a throwaway port and credentials. For Path A: `docker run ... pgsty/silo:<pinned> server /scratch`, list the bucket, read 20 objects. For Path B: do the full copy (below) into the scratch instance. Do not continue if any object is missing or unreadable. Record the result: `<FILL>`.

## 2. Backup first (required for both paths)

1. Announce the window. Stop writes if possible (maintenance page or stop the app container).
2. Mirror both buckets to a second disk: `mc mirror --preserve local/smart-care <BACKUP_DIR>/smart-care` (and `-private`). This copy is independent of MinIO's on-disk format and is the rollback source for both paths.
3. Stop MinIO and take a filesystem copy of `<DATA_DIR>` (`rsync -a` or a VPS snapshot). A snapshot is the quickest and is the real rollback for Path A.
4. Copy the backup off the VPS: `<OFFSITE_BACKUP_TARGET>`.
5. Verify the backup: object counts and sizes equal the source; open 20 random files.

Sign-off box 2: backup verified.

## Path A: in-place image swap (format xl / xl-single, compatibility confirmed)

Downtime: about 2-5 minutes of storage unavailability (stop, change image, start, readiness). Uploads and file links fail in that time; the app itself stays up.

1. Backup done (section 2), including the snapshot.
2. Change the storage service's image to the Silo pin from `docker/docker-compose.yml` (tag and digest). Keep the data folder, the credentials, the port and the proxy (Cloudflare to `storage.smarttcare.com`) exactly as they are. Silo reads the same `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`.
3. Start it. Wait for `silo healthcheck ready`.
4. Run the verification (section 4).
5. The private bucket policy must still be private (`mc anonymous get local/smart-care-private` shows no policy).

Rollback (any failure): stop Silo, put the old image back, restore the snapshot of `<DATA_DIR>` taken in step 2.3 (Silo may have rewritten metadata, so do not just swap the image back), start, verify. Expected: 5-15 minutes plus snapshot restore time.

## Path B: copy across with `mc mirror` (legacy fs format, or Path A not allowed)

Idea: run Silo beside MinIO on a new data folder, copy, then switch the proxy. MinIO stays untouched until the end, so rollback is trivial.

Downtime: none for the first copy (it runs while MinIO serves). Cut-over about 5-10 minutes: stop writes, run a final delta `mc mirror --overwrite`, repoint, start writes. The first copy time is roughly `<TOTAL_SIZE>` divided by a measured disk and network speed on the VPS (a planning figure is 20-50 MB/s locally; measure on the copy in step 1 and write the number here: `<FILL>`).

1. Backup done (section 2).
2. Start Silo with a new data folder `<NEW_DATA_DIR>` on another port (for example 9100), new root credentials, no public exposure.
3. Create the buckets and policies exactly like the package does (`docker/minio-init.sh` pattern): public bucket gets an anonymous GetObject-only policy (the SaaS bucket is publicly readable today; keep what it has now, check with `mc anonymous get`), private bucket gets none.
4. First copy while live: `mc mirror --preserve --overwrite old/smart-care new/smart-care` (and the private bucket).
5. Cut-over in `<MAINT_WINDOW>`: stop writes (maintenance page or stop the app), final `mc mirror --overwrite --remove old/<bucket> new/<bucket>` then verify (section 4) against the NEW instance on its test port.
6. Switch: change the app's `MINIO_ENDPOINT`/`MINIO_PORT` and credentials (or move Silo to the old port after stopping MinIO), keep `STORAGE_PUBLIC_URL`/`MINIO_PUBLIC_URL` at `https://storage.smarttcare.com` (links stored in the database must not change), update the proxy upstream. Start the app.
7. Keep the old MinIO container and data folder, stopped, for at least `<FOUNDER: 14>` days.

Rollback: point the app and the proxy back at the old MinIO (it was not modified), start it, and re-copy anything uploaded to Silo since the cut-over with `mc mirror` in the other direction (list `mc diff new old` first). Expected: under 10 minutes if nothing new was written.

## 4. Verification (both paths, before declaring done)

- Object counts and total size per bucket equal the source: `mc ls --recursive --summarize <alias>/<bucket>`. Record: before `<FILL>`, after `<FILL>`.
- 30 random objects: download from Silo and compare checksums with the backup (`mc cat ... | sha256sum`).
- Public URLs through Cloudflare: open 10 stored file links from real records (logo, a PDF, an uploaded photo): `curl -sI https://storage.smarttcare.com/smart-care/<object>` returns 200 and the right `Content-Type`. A made-up object returns 404, not a listing. `curl -sI https://storage.smarttcare.com/smart-care-private/<any>` returns 403/404, never 200.
- Bucket listing is not anonymous: `curl -s https://storage.smarttcare.com/smart-care/` must not list keys.
- In the app: upload a test photo and a PDF, open them, generate a service-request PDF with the barcode, create and download a data export (private bucket), check `[export] the export bucket ... is private` in the log.
- `GET /api/health` shows `storage: ok`. Watch the app log for storage errors for one hour.
- Cloudflare: purge cache for `storage.smarttcare.com` if any old error response was cached.

## 5. Sign-off

- [ ] 1. Founder approves the go-live window and the path (date/time: `<FILL>`)
- [ ] 2. Backup verified, off-server copy made, snapshot taken
- [ ] 3. Rehearsal on a copy passed (section 1)
- [ ] 4. Cut-over / swap done, verification (section 4) all green
- [ ] 5. Old MinIO data kept until `<FILL date>`, then removed by the Founder
- [ ] 6. Runbook updated with the real numbers (format, size, timings)

Open points: confirm Silo's compatibility statement for data from the MinIO release in production (architect); decide whether the SaaS should be moved at all before the first lifetime install is live.
