#!/bin/sh
# Creates the public and private buckets and sets their policies. Idempotent. Runs inside the mc image.
set -eu
BUCKET="${STORAGE_BUCKET:-smart-care}"
PRIVATE="${BUCKET}-private"

# Only shell builtins and mc are used here: the mc image has no grep, awk or sed (a grep-based check once failed silently with "grep:
# not found" and so never fired).
# anonymous_access BUCKET: prints the access value mc reports ("private", "download", "custom", ...). Returns 1 when mc fails or says
# nothing, so a caller can never mistake an error for "private". The value is the LAST backquoted word of mc's last line ("Access
# permission for `local/b` is set to `private`"), so a bucket name that contains a word like "public" cannot be mistaken for it.
anonymous_access() {
  _out="$(mc anonymous get "local/$1" 2>&1)" || { echo "$_out" >&2; return 1; }
  _last="${_out##*
}"
  case "$_last" in
    *\`*) _v="${_last%\`*}"; _v="${_v##*\`}" ;;
    *) _v="${_last##* }"; _v="${_v%.}" ;;
  esac
  [ -n "$_v" ] || { echo "mc printed no access value for $1: $_out" >&2; return 1; }
  printf '%s' "$_v"
}
# assert_private BUCKET: succeeds only when mc succeeds AND reports exactly "private". Anything else (an anonymous policy, an mc error,
# output in a form this does not understand) is an error. Read-only, so it can run on its own: `minio-init.sh --check-private-only`.
assert_private() {
  _acc="$(anonymous_access "$1")" || { echo "[minio-init] ERROR: could not read the access of $1; it is NOT known to be private" >&2; return 1; }
  if [ "$_acc" != private ]; then echo "[minio-init] ERROR: $1 has anonymous access '$_acc'" >&2; return 1; fi
  return 0
}
if [ "${1:-}" = --check-private-only ]; then assert_private "$PRIVATE"; exit $?; fi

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

echo "[minio-init] $BUCKET: access $(anonymous_access "$BUCKET" || echo UNKNOWN)"
echo "[minio-init] $PRIVATE: access $(anonymous_access "$PRIVATE" || echo UNKNOWN)"
# Fail loudly (and closed) if the private bucket is not private.
assert_private "$PRIVATE" || exit 1
