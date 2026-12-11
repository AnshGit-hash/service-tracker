#!/bin/sh
# Creates the public and private buckets and sets their policies. Idempotent. Runs inside the mc image.
set -eu
BUCKET="${STORAGE_BUCKET:-smart-care}"
PRIVATE="${BUCKET}-private"

# The alias "local" comes from MC_HOST_local (set in compose), so no password is on a command line here.
mc mb --ignore-existing "local/$BUCKET"
mc mb --ignore-existing "local/$PRIVATE"

# Public bucket: anonymous GET of a single object, nothing else (no ListBucket, so file names cannot be enumerated).
cat >/tmp/public-read.json <<JSON
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::${BUCKET}/*"]}]}
JSON
mc anonymous set-json /tmp/public-read.json "local/$BUCKET"

# Private bucket: no anonymous policy at all.
mc anonymous set none "local/$PRIVATE"

# App service user (least privilege, DECISIONS/REVIEW_LIC_R3 M2): object get/put/delete and multipart on the two buckets only.
# No bucket creation, no policy changes (it may READ the bucket policy so the app's own "export bucket is private" check works), no admin.
cat >/tmp/app-policy.json <<JSON
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject","s3:AbortMultipartUpload","s3:ListMultipartUploadParts"],
  "Resource":["arn:aws:s3:::${BUCKET}/*","arn:aws:s3:::${PRIVATE}/*"]},
 {"Effect":"Allow","Action":["s3:ListBucket","s3:GetBucketLocation","s3:ListBucketMultipartUploads","s3:GetBucketPolicy"],
  "Resource":["arn:aws:s3:::${BUCKET}","arn:aws:s3:::${PRIVATE}"]}
]}
JSON
mc admin policy create local smartcare-app /tmp/app-policy.json
mc admin user add local "$MINIO_APP_USER" "$MINIO_APP_PASSWORD"
if ! out="$(mc admin policy attach local smartcare-app --user "$MINIO_APP_USER" 2>&1)"; then
  case "$out" in *[Aa]lready*) ;; *) echo "$out" >&2; exit 1 ;; esac
fi

echo "[minio-init] $BUCKET: $(mc anonymous get "local/$BUCKET" 2>&1 | tail -n1)"
echo "[minio-init] $PRIVATE: $(mc anonymous get "local/$PRIVATE" 2>&1 | tail -n1)"
# Fail loudly if the private bucket is not private.
if mc anonymous get "local/$PRIVATE" 2>&1 | grep -qiE 'download|upload|public|readonly|writeonly|custom'; then
  echo "[minio-init] ERROR: $PRIVATE has an anonymous policy" >&2
  exit 1
fi
