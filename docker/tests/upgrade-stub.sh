#!/usr/bin/env bash
# shellcheck disable=SC2016  # the backquotes in the fake mc output (group 32) are literal text
# Tests the risky shell logic of docker/smartcare (upgrade, rollback, interruption, refusal, install checks) with a fake `docker`.
# No Docker needed:   bash docker/tests/upgrade-stub.sh
# What it cannot prove: real Docker, Compose, MongoDB or Silo behaviour. That is what the CI smoke-up is for.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI="${CLI_UNDER_TEST:-$HERE/../smartcare}"   # CLI_UNDER_TEST: run the same tests against another version of the script
ROOT="$(mktemp -d)"
[ -n "$ROOT" ] && [ -d "$ROOT" ] || { echo "no temp dir" >&2; exit 1; }
trap 'rm -rf "${ROOT:?}"' EXIT
pass=0; fail=0
case "$(uname -m)" in x86_64|amd64) HOSTARCH=amd64 ;; *) HOSTARCH=arm64 ;; esac
ok() { pass=$((pass+1)); echo "  ok   $1"; }
bad() { fail=$((fail+1)); echo "  FAIL $1"; if [ -n "${VERBOSE:-}" ] && [ -f "${OUT:-}" ]; then sed 's/^/        | /' "$OUT" | tail -n 8; fi; }
check() { # check NAME COMMAND...
  local n="$1"; shift; if "$@"; then ok "$n"; else bad "$n"; fi
}
has() { grep -qF -- "$2" "$1"; }          # has FILE TEXT
hasnt() { ! grep -qF -- "$2" "$1" 2>/dev/null; }
SHA256=(sha256sum); command -v sha256sum >/dev/null || SHA256=(shasum -a 256)
mode_of() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }   # GNU first: its `stat -f` means "filesystem" and prints text before failing

mkimage() { # mkimage NAME VERSION LINE DATE PATCH
  local f; f="$S/images/$(printf '%s' "$1" | tr '/:@' '___')"
  { echo "id=sha256:id-$(printf '%s' "$1" | tr '/:@' '___')-$RANDOM$RANDOM"; echo "arch=${ARCH:-$HOSTARCH}"; echo label.edition=single-firm
    echo "label.version=$2"; echo "label.featureLine=$3"; echo "label.featureLineDate=$4"; echo "label.securityPatch=$5"; } > "$f"
}

setup() { # a fresh pretend server: install folder H, release folder P, stub state S
  rm -rf "${ROOT:?}"/*; S="$ROOT/state"; H="$ROOT/home"; P="$ROOT/pkg"; B="$ROOT/bin"
  mkdir -p "$S/images" "$H/secrets" "$H/caddy-global.d" "$P" "$B"
  cp "$HERE/stub-docker.sh" "$B/docker"; chmod +x "$B/docker"
  printf '#!/bin/sh\n/bin/sleep 0.05\n' > "$B/sleep"; chmod +x "$B/sleep"
  cp "$CLI" "$H/smartcare"; chmod +x "$H/smartcare"; echo "# old-cli" >> "$H/smartcare"
  local f
  for f in docker-compose.yml Caddyfile minio-init.sh mongo-entrypoint.sh mongo-init-app-user.sh mongo-health.js THIRD_PARTY.md VERSION; do
    echo "v1 $f" > "$H/$f"; echo "v2 $f" > "$P/$f"
  done
  printf 'name: smartcare\n' >> "$H/docker-compose.yml"; printf 'name: smartcare\n' >> "$P/docker-compose.yml"
  cp "$CLI" "$P/smartcare"; chmod +x "$P/smartcare"; echo "# new-cli" >> "$P/smartcare"
  cat > "$H/.env" <<ENV
COMPOSE_PROJECT_NAME=smartcare
SMARTCARE_IMAGE=smartcare/app:old
SMARTCARE_VERSION=2027.1.0
SMARTCARE_DOMAIN=localhost
SETTINGS_ENCRYPTION_KEY=k
MINIO_ROOT_PASSWORD=abc
MINIO_APP_USER=smartcare-app
MINIO_APP_PASSWORD=pw
ENV
  chmod 600 "$H/.env"; echo "keyfile" > "$H/secrets/mongo-keyfile"
  mkimage smartcare/app:old 2027.1.0 2027.1 2027-01-15 false
  mkimage smartcare/app:fix 2027.1.1 2027.1 2027-01-15 false
  mkimage smartcare/app:bad 2027.1.3 2027.1 2027-01-15 true
  mkimage smartcare/app:next 2027.2.0 2027.2 2027-06-01 false
  printf 'users\njobs\nci_marker\n' > "$S/colls.smartcare"; printf 'tally\nAcme Electronics Pvt Ltd\n' > "$S/colls.smartcare_tally"
  echo "customer-record-1" > "$S/db.smartcare"; echo "tally-1" > "$S/db.smartcare_tally"; echo "file-1" > "$S/files"; echo "data-1" > "$S/appdata"
  local svc
  for svc in mongo minio minio-init app caddy; do touch "$S/running.$svc" "$S/seen.$svc"; echo healthy > "$S/health.$svc"; done
  echo smartcare/app:old > "$S/appimg"
  : > "$S/calls.log"
}
run() { # run ARGS...  -> OUT, RC   (runs the installed CLI with the fake docker first on PATH)
  OUT="$ROOT/out.txt"
  ( cd "$H" && PATH="$B:$PATH" STUB_DIR="$S" SMARTCARE_UPGRADE_WAIT="${WAIT:-6}" SMARTCARE_START_WAIT=6 ./smartcare "$@" ) > "$OUT" 2>&1 < /dev/null
  RC=$?
}
envimg() { sed -n 's/^SMARTCARE_IMAGE=//p' "$H/.env"; }
clean_after() { [ ! -e "$H/.upgrade-state" ] && [ ! -e "$H/.smartcare.lock" ]; }
before() { # before LOGFILE A B: the first line containing A comes before the first line containing B
  local a b; a="$(grep -nF -- "$2" "$1" | head -n1 | cut -d: -f1)"; b="$(grep -nF -- "$3" "$1" | head -n1 | cut -d: -f1)"
  [ -n "$a" ] && [ -n "$b" ] && [ "$a" -lt "$b" ]
}
COVER_ACTIVE='{"status":"active","updatesUntil":"2027-12-31"}'

echo "1. coverage rule (pure function, both ways)"
if (
  # shellcheck source=/dev/null
  source "$CLI"
  rc=0
  t() { # t EXPECT STATUS UNTIL TODAY OLD_LINE OLD_DATE NEW_LINE NEW_DATE PATCH
    local want="$1" got=refused; shift
    if coverage_decision "$@"; then got=covered; fi
    if [ "$got" = "$want" ]; then echo "  ok   $want: $*"; else echo "  FAIL expected $want, got $got: $*"; rc=1; fi
  }
  t covered active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.2 2027-12-31 false   # release date equal to the end of the period
  t refused active 2027-12-31 2027-05-01 2027.1 2027-01-15 2028.1 2028-01-01 false   # one day after the end
  t refused active 2027-12-31 2028-03-01 2027.1 2027-01-15 2028.1 2028-01-01 false   # lapsed
  t refused none "" 2027-05-01 2027.1 2027-01-15 2027.2 2027-06-01 false             # unlicensed, newer line
  t covered none "" 2027-05-01 2027.1 2027-01-15 2027.1 2027-01-15 false             # same line and date, unlicensed
  t covered active 2027-01-01 2028-05-01 2027.1 2027-01-15 2027.1 2027-01-15 false   # same line and date, lapsed
  t covered none "" 2027-05-01 2027.1 2027-01-15 2027.1 2027-01-15 true              # a tag build (no patch label needed)
  t covered active 2027-01-01 2028-05-01 2027.1 2027-01-15 2027.1 2027-02-01 true    # patch on an existing line
  t refused active 2027-01-01 2028-05-01 2027.1 2027-01-15 2027.2 2027-06-01 true    # patch label on ANOTHER line, lapsed
  t covered none "" 2027-05-01 "" "" 2027.1 2027-01-15 true                          # installed line unknown: patch accepted
  t() { local want="$1" got=refused; shift; if coverage_decision "$@"; then got=covered; fi; if [ "$got" = "$want" ]; then echo "  ok   $want: $*"; else echo "  FAIL expected $want, got $got: $*"; rc=1; fi; }
  # revoked license (Founder decision D9): fixes only
  t refused active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.2 2027-06-01 false REVOKED   # newer line, within the period: refused
  t covered active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.1 2027-01-15 false REVOKED   # same line and date: installs
  t covered active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.1 2027-02-01 true REVOKED    # patch on the installed line: installs
  t covered active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.2 2027-06-01 false WRONG_DOMAIN   # not refused for a wrong domain
  t covered active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.2 2027-06-01 false SUPERSEDED     # nor for a superseded key
  coverage_decision active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.2 2027-06-01 false REVOKED || true
  case "$COVERAGE_WHY" in "This license is no longer active for new versions. Fixes for your current version can still be installed. Please contact your provider.") echo "  ok   revoked message" ;; *) echo "  FAIL revoked message: $COVERAGE_WHY"; rc=1 ;; esac
  coverage_decision none "" 2027-05-01 "" "" 2027.1 2027-01-15 true; [ -n "${COVERAGE_WARN:-}" ] || { echo "  FAIL expected a warning for an unknown installed line"; rc=1; }
  t refused none "" 2027-05-01 "" "" 2027.2 2027-06-01 false                         # unknown line, no patch, unlicensed
  exit "$rc"
); then ok "coverage table"; else bad "coverage table"; fi

echo "2. success: package upgrade"
setup
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "exit 0" [ "$RC" -eq 0 ]
check "new image in .env" [ "$(envimg)" = smartcare/app:fix ]
check "new release files installed" has "$H/docker-compose.yml" "v2 docker-compose.yml"
check "new CLI installed last" has "$H/smartcare" "# new-cli"
check ".env keeps mode 600" [ "$(mode_of "$H/.env")" = 600 ]
check "state and lock removed" clean_after
check "site closed BEFORE the backup" before "$S/calls.log" "stop caddy app" "mongodump smartcare"
check "caddy opened only after the app was started" before "$S/calls.log" "STARTED app" "STARTED caddy"
bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
check "backup holds the OLD release files" has "$bk/support/docker-compose.yml" "v1 docker-compose.yml"
check "backup holds the old .env" has "$bk/env" "SMARTCARE_IMAGE=smartcare/app:old"
check "backup folder is 0700" [ "$(mode_of "$bk")" = 700 ]

echo "3. refusal changes nothing"
setup
ARCH=otherarch mkimage smartcare/app:wrongarch 2027.1.5 2027.1 2027-01-15 false
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:wrongarch --yes
check "an image for another CPU type is refused before any change" bash -c "[ $RC -ne 0 ] && grep -q 'built for otherarch' '$OUT' && ! grep -q 'stop ' '$S/calls.log'"
STUB_COVERAGE='{"status":"none","updatesUntil":null}' run upgrade --package "$P" --image smartcare/app:next --yes
check "exit non-zero" [ "$RC" -ne 0 ]
check "says why" has "$OUT" "no valid license"
check "says nothing was changed" has "$OUT" "Nothing was changed"
check ".env unchanged" [ "$(envimg)" = smartcare/app:old ]
check "release files unchanged" has "$H/docker-compose.yml" "v1 docker-compose.yml"
check "site never stopped" hasnt "$S/calls.log" "stop "
check "no backup" test ! -d "$H/backups"
check "no state, no lock" clean_after
STUB_CONFIG_FAIL=1 STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "a compose file that does not fit .env is refused before any change" bash -c "[ $RC -ne 0 ] && grep -q 'needs settings' '$OUT' && ! grep -q 'stop ' '$S/calls.log'"
STUB_COVERAGE="$COVER_ACTIVE" WAIT=300s run upgrade --package "$P" --image smartcare/app:fix --yes
check "SMARTCARE_UPGRADE_WAIT=300s is refused up front" bash -c "[ $RC -ne 0 ] && grep -q 'whole number' '$OUT'"
run upgrade --package "$H" --image smartcare/app:fix --yes
check "the package must not be the install folder" has "$OUT" "OWN folder"

echo "4. new version never becomes healthy: full rollback, data and files back"
setup
echo "customer-record-2 (saved before the upgrade)" >> "$S/db.smartcare"
STUB_BAD_IMAGE=smartcare/app:bad STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:bad --yes
check "exit non-zero" [ "$RC" -ne 0 ]
check "reports a rollback" has "$OUT" "was rolled back"
check ".env image back to the old one" [ "$(envimg)" = smartcare/app:old ]
check "OLD release files back (compose)" has "$H/docker-compose.yml" "v1 docker-compose.yml"
check "old CLI untouched" has "$H/smartcare" "# old-cli"
check "database restored to the backup (marker back)" has "$S/db.smartcare" "customer-record-2"
check "the failed migration's change is gone" hasnt "$S/db.smartcare" "junk-from-new-migration"
check "the bad image was never exposed through caddy" hasnt "$S/calls.log" "STARTED caddy appimage=smartcare/app:bad"
check "the old app is running again, then caddy" has "$S/calls.log" "STARTED caddy appimage=smartcare/app:old"
check "state and lock removed" clean_after
check "a collection the failed migration created is gone" hasnt "$S/colls.smartcare" "ci_newcoll"
check "extra collections were dropped only after the restore" before "$S/calls.log" "mongorestore smartcare" "drop-extra smartcare"
check "says nothing was lost, because the site stayed closed" has "$OUT" "nothing was lost"

echo "5. the restore fails during the rollback: never reported as rolled back"
setup; touch "$S/restore-may-fail"
STUB_RESTORE_FAIL=1 STUB_BAD_IMAGE=smartcare/app:bad STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:bad --yes
check "exit non-zero" [ "$RC" -ne 0 ]
check "says the rollback ALSO failed" has "$OUT" "ALSO failed"
check "does not claim a rollback" hasnt "$OUT" "was rolled back"
check "state kept so it can be resumed" has "$H/.upgrade-state" "step=rolling-back"
run status
check "status warns about the unfinished upgrade" has "$OUT" "did not finish"
run start
check "start refuses until it is resolved" has "$OUT" "upgrade --recover"
rm -f "$S/restore-may-fail"
check "extra collection NOT dropped when the restore failed" has "$S/colls.smartcare" "ci_newcoll"
run upgrade --recover
check "--recover without --yes and without a terminal does not act" has "$OUT" "need a terminal"
run upgrade --recover --yes
check "--recover exits 0 when the install is back" [ "$RC" -eq 0 ]
check "--recover finishes the rollback" has "$OUT" "rolled back"
check "database clean again after recover" hasnt "$S/db.smartcare" "junk-from-new-migration"
check "state and lock removed" clean_after

echo "6. interrupted (SIGTERM, like a lost SSH session) after the new app started"
setup
( cd "$H" && PATH="$B:$PATH" STUB_DIR="$S" STUB_BAD_IMAGE=smartcare/app:bad STUB_COVERAGE="$COVER_ACTIVE" SMARTCARE_UPGRADE_WAIT=100000 exec ./smartcare upgrade --package "$P" --image smartcare/app:bad --yes > "$ROOT/out6.txt" 2>&1 < /dev/null ) &
pid=$!
for _ in $(seq 1 100); do if grep -q 'STARTED app image=smartcare/app:bad' "$S/calls.log" 2>/dev/null; then break; fi; /bin/sleep 0.1; done
kill -TERM "$pid" 2>/dev/null
wait "$pid"; RC=$?
check "exit non-zero" [ "$RC" -ne 0 ]
check "rolled back after the interruption" has "$ROOT/out6.txt" "was interrupted and was rolled back"
check ".env back to the old image" [ "$(envimg)" = smartcare/app:old ]
check "old release files back" has "$H/docker-compose.yml" "v1 docker-compose.yml"
check "state and lock removed" clean_after

echo "7. interrupted during the backup: the old site is started again, nothing changed"
setup
( cd "$H" && PATH="$B:$PATH" STUB_DIR="$S" STUB_DUMP_SLEEP=3 STUB_COVERAGE="$COVER_ACTIVE" SMARTCARE_UPGRADE_WAIT=6 exec ./smartcare upgrade --package "$P" --image smartcare/app:fix --yes > "$ROOT/out7.txt" 2>&1 < /dev/null ) &
pid=$!
for _ in $(seq 1 100); do if grep -q 'stop caddy app' "$S/calls.log" 2>/dev/null; then break; fi; /bin/sleep 0.1; done
/bin/sleep 0.5
# a real Ctrl-C reaches the whole foreground process group: the backup process and the upgrade
pkill -TERM -P "$pid" 2>/dev/null; kill -TERM "$pid" 2>/dev/null
wait "$pid"; RC=$?
check "exit non-zero" [ "$RC" -ne 0 ]
check "says nothing was upgraded" has "$ROOT/out7.txt" "Nothing was upgraded"
check ".env unchanged" [ "$(envimg)" = smartcare/app:old ]
check "release files unchanged" has "$H/docker-compose.yml" "v1 docker-compose.yml"
check "the old site is open again" test -f "$S/running.caddy"
check "no partial backup is left" bash -c "[ -z \"\$(ls '$H/backups' 2>/dev/null)\" ]"
check "state and lock removed" clean_after

echo "8. an app that cannot start can still be upgraded; an older .env (no storage user, no final line break)"
setup; echo unhealthy > "$S/health.app"; rm -f "$S/running.app"
printf 'COMPOSE_PROJECT_NAME=smartcare\nSMARTCARE_IMAGE=smartcare/app:old\nSMARTCARE_VERSION=2027.1.0\nSMARTCARE_DOMAIN=localhost\nSETTINGS_ENCRYPTION_KEY=k\nMINIO_ROOT_PASSWORD=abc' > "$H/.env"
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "upgrade works with the app down" [ "$RC" -eq 0 ]
check "storage user added" has "$H/.env" "MINIO_APP_USER=smartcare-app"
check "the last value was not glued to the new key" has "$H/.env" "MINIO_ROOT_PASSWORD=abc"
check "backup used a one-off container, not exec" has "$S/calls.log" "tar-data"

echo "9. dry run changes nothing"
setup
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --dry-run
check "dry run ok" bash -c "[ $RC -eq 0 ] && grep -q 'Nothing was changed' '$OUT'"
check "nothing touched" bash -c "! grep -q 'stop ' '$S/calls.log' && [ ! -d '$H/backups' ]"
check ".env unchanged" [ "$(envimg)" = smartcare/app:old ]

echo "10. a second upgrade at the same time is refused (lock)"
setup; mkdir "$H/.smartcare.lock"; echo $$ > "$H/.smartcare.lock/pid"; echo upgrade > "$H/.smartcare.lock/what"; ps -o lstart= -p $$ | tr -s ' ' > "$H/.smartcare.lock/started"
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "refused while another one runs" bash -c "[ $RC -ne 0 ] && grep -q 'is running' '$OUT'"

echo "11. install: project name, trusted proxies, public URL"
setup; rm -f "$H/.env"
STUB_PS_DIRS="smartcare:/srv/other-firm" run install --domain localhost --yes --image smartcare/app:old
check "a project name used by another folder is refused" bash -c "[ $RC -ne 0 ] && grep -q 'another SmartCare folder' '$OUT' && [ ! -e '$H/.env' ]"
STUB_VOLUMES="smartcare_mongo-data" run install --domain localhost --yes --image smartcare/app:old
check "existing volumes of that project are refused" bash -c "[ $RC -ne 0 ] && grep -q 'volumes' '$OUT' && [ ! -e '$H/.env' ]"
run install --domain localhost --yes --image smartcare/app:old --project "Bad Name"
check "an invalid project name is refused" has "$OUT" "not a valid project name"
run install --domain localhost --yes --image smartcare/app:old --trusted-proxies "10.0.0.0/8; rm -rf /"
check "an invalid proxy list is refused" has "$OUT" "IP addresses or CIDR"
run install --domain localhost --yes --image smartcare/app:old --public-url "https://x.example.com/path"
check "an invalid public URL is refused" has "$OUT" "--public-url must look like"
run install --domain localhost --yes --image smartcare/app:old --project second --trusted-proxies "10.0.0.0/8, 192.168.1.5" --public-url https://svc.example.com
check "install ok" [ "$RC" -eq 0 ]
check "project name written" has "$H/.env" "COMPOSE_PROJECT_NAME=second"
check "public URL written" has "$H/.env" "SMARTCARE_PUBLIC_URL=https://svc.example.com"
check "public URL printed" has "$OUT" "https://svc.example.com"
check "trusted proxies file" has "$H/caddy-global.d/trusted-proxies.caddy" "trusted_proxies static 10.0.0.0/8 192.168.1.5"
setup; rm -f "$H/.env"
run install --domain localhost --yes --image smartcare/app:old
check "default: no trusted proxies file" test ! -e "$H/caddy-global.d/trusted-proxies.caddy"
check "default: project name smartcare" has "$H/.env" "COMPOSE_PROJECT_NAME=smartcare"
check "default: no public URL line" hasnt "$H/.env" "SMARTCARE_PUBLIC_URL"

echo "12. U2-H1: one commit point before the site opens"
# (a) following the CLI's own advice after a failed rollback: a manual restore must clear the state
setup; touch "$S/restore-may-fail"
STUB_RESTORE_FAIL=1 STUB_BAD_IMAGE=smartcare/app:bad STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:bad --yes
bk="$(sed -n 's/^backup=//p' "$H/.upgrade-state")"
rm -f "$S/restore-may-fail"
run restore "$bk" --yes --with-support
check "manual restore succeeds" [ "$RC" -eq 0 ]
check "the manual restore cleared the upgrade state" test ! -e "$H/.upgrade-state"
run status
check "status no longer asks for --recover" hasnt "$OUT" "upgrade --recover"
run upgrade --recover --yes
check "--recover now has nothing to do (it can never undo the restored site)" has "$OUT" "Nothing to do"
# (b) the site cannot be opened after the new version is healthy: no rollback, the new data stays
setup
STUB_CADDY_FAIL=1 STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "exit non-zero, with the instruction" bash -c "[ $RC -ne 0 ] && grep -q 'Nothing was rolled back' '$OUT' && grep -q './smartcare start' '$OUT'"
check "data saved after the commit is still there" has "$S/db.smartcare" "customer-record-after-open"
check "the new image stays" [ "$(envimg)" = smartcare/app:fix ]
check "state removed at the commit" test ! -e "$H/.upgrade-state"
# (c) the state file is already gone when Caddy opens
setup
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "no upgrade state when Caddy started" has "$S/calls.log" "STARTED caddy appimage=smartcare/app:fix state=absent"
# (d) --recover refuses when the site is open
setup; mkdir -p "$H/backups/bk1"; echo created=20261201T000000Z > "$H/backups/bk1/manifest.txt"
printf 'step=swapped\nbackup=%s\nold_image=smartcare/app:old\n' "$H/backups/bk1" > "$H/.upgrade-state"
run upgrade --recover --yes
check "--recover refuses while Caddy runs and names the backup time" bash -c "[ $RC -ne 0 ] && grep -q 'site is OPEN' '$OUT' && grep -q '20261201T000000Z' '$OUT'"
check "nothing was touched" has "$S/db.smartcare" "customer-record-1"

echo "13. U2-H2: a refused, cancelled or dry-run upgrade leaves every image ID alone"
mkpkg_image() { # mkpkg_image DIR NAME [fields...]: an image archive for the stub
  mkdir -p "$1/images"; local dir="$1" name="$2" l; shift 2
  { echo "image=$name"; echo "id=sha256:NEW-$RANDOM$RANDOM"; echo "arch=$HOSTARCH"; echo label.edition=single-firm; for l in "$@"; do echo "$l"; done; } > "$dir/images/$(printf '%s' "$name" | tr '/:@' '___').tar"
}
mksums() { local sum=(sha256sum); command -v sha256sum >/dev/null || sum=(shasum -a 256); ( cd "$1" && find . -type f ! -name SHA256SUMS | sort | xargs "${sum[@]}" > "$ROOT/SHA256SUMS.tmp" ) && mv "$ROOT/SHA256SUMS.tmp" "$1/SHA256SUMS"; }
setup
printf 'MONGO_IMAGE=smartcare/bundle-mongo:8.0.40-aaaaaaaaaaaa\n' >> "$H/.env"
{ echo "id=sha256:MONGO-OLD"; echo "arch=$HOSTARCH"; } > "$S/images/smartcare_bundle-mongo_8.0.40-aaaaaaaaaaaa"
old_app_id="$(sed -n 's/^id=//p' "$S/images/smartcare_app_old")"
mkpkg_image "$P" smartcare/app:old "label.version=2027.1.0" "label.featureLine=2027.2" "label.featureLineDate=2027-06-01" label.securityPatch=false
mkpkg_image "$P" smartcare/bundle-mongo:8.0.41-bbbbbbbbbbbb
echo "MONGO_IMAGE=smartcare/bundle-mongo:8.0.41-bbbbbbbbbbbb" > "$P/images/bundle.env"
mksums "$P"
STUB_COVERAGE='{"status":"none","updatesUntil":null}' run upgrade --package "$P" --yes
check "refused (a different line, no license)" bash -c "[ $RC -ne 0 ] && grep -q 'Nothing was changed' '$OUT'"
check "the installed app name still points at the installed image" [ "$(sed -n 's/^id=//p' "$S/images/smartcare_app_old")" = "$old_app_id" ]
check "the old third-party name still points at the old image" [ "$(sed -n 's/^id=//p' "$S/images/smartcare_bundle-mongo_8.0.40-aaaaaaaaaaaa")" = "sha256:MONGO-OLD" ]
check ".env still names the old third-party image" has "$H/.env" "MONGO_IMAGE=smartcare/bundle-mongo:8.0.40-aaaaaaaaaaaa"
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --dry-run
check "dry run leaves the installed app name alone" [ "$(sed -n 's/^id=//p' "$S/images/smartcare_app_old")" = "$old_app_id" ]
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P"
check "stopping at the confirmation prompt leaves the installed app name alone" [ "$(sed -n 's/^id=//p' "$S/images/smartcare_app_old")" = "$old_app_id" ]

echo "14. a real package: checksums, load, bundle.env"
setup
mkpkg_image "$P" smartcare/app:fix "label.version=2027.1.1" "label.featureLine=2027.1" "label.featureLineDate=2027-01-15" label.securityPatch=false
mkpkg_image "$P" smartcare/bundle-mongo:8.0.41-bbbbbbbbbbbb
echo "MONGO_IMAGE=smartcare/bundle-mongo:8.0.41-bbbbbbbbbbbb" > "$P/images/bundle.env"
mksums "$P"
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --yes
check "upgrade from a package with images/ works" [ "$RC" -eq 0 ]
check "bundle.env applied to .env" has "$H/.env" "MONGO_IMAGE=smartcare/bundle-mongo:8.0.41-bbbbbbbbbbbb"
check "new app image in .env" [ "$(envimg)" = smartcare/app:fix ]
setup
mkpkg_image "$P" smartcare/app:fix "label.version=2027.1.1" "label.featureLine=2027.1" "label.featureLineDate=2027-01-15"
mksums "$P"; printf 'x' >> "$P/images/smartcare_app_fix.tar"
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --yes
check "a damaged tar is refused before anything changes" bash -c "[ $RC -ne 0 ] && grep -q 'does not match SHA256SUMS' '$OUT' && ! grep -q 'stop ' '$S/calls.log'"
setup
mkpkg_image "$P" smartcare/app:fix "label.version=2027.1.1" "label.featureLine=2027.1" "label.featureLineDate=2027-01-15"
mksums "$P"; mkpkg_image "$P" smartcare/bundle-mongo:9.9.9-cccccccccccc
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --yes
check "a tar that is not in SHA256SUMS is refused" bash -c "[ $RC -ne 0 ] && grep -q 'not listed in SHA256SUMS' '$OUT'"

echo "15. U2-H3: a restore into a fresh folder must not take over a live project"
setup
run backup
bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
H2="$ROOT/home2"; mkdir -p "$H2"; cp "$CLI" "$H2/smartcare"; chmod +x "$H2/smartcare"
for f in docker-compose.yml Caddyfile; do cp "$H/$f" "$H2/$f"; done
run2() { OUT="$ROOT/out.txt"; ( cd "$H2" && PATH="$B:$PATH" STUB_DIR="$S" SMARTCARE_START_WAIT=6 "$@" ) > "$OUT" 2>&1 < /dev/null; RC=$?; }
STUB_PS_DIRS="smartcare:$H" run2 ./smartcare restore "$bk" --yes
check "refused: the live project name is in use by another folder" bash -c "[ $RC -ne 0 ] && grep -q 'another SmartCare folder' '$OUT' && [ ! -e '$H2/.env' ]"
STUB_VOLUMES="smartcare_mongo-data" run2 ./smartcare restore "$bk" --yes
check "refused: volumes of that project exist" bash -c "[ $RC -ne 0 ] && [ ! -e '$H2/.env' ]"
run2 env HTTP_PORT=8081 HTTPS_PORT=8444 STUB_PS_DIRS="smartcare:$H" ./smartcare restore "$bk" --yes --project practice
check "a practice restore with its own project name works" bash -c "[ $RC -eq 0 ] && grep -q 'COMPOSE_PROJECT_NAME=practice' '$H2/.env' && grep -q 'HTTPS_PORT=8444' '$H2/.env'"
run2 ./smartcare restore "$bk" --yes --project other
check "--project is only for a new folder" has "$OUT" "only for a restore into a new folder"

echo "16. U2-M1: a lost terminal (a pseudo-terminal that is closed) during the upgrade"
setup
python3 - "$H" "$B" "$S" "$P" <<'PTYEOF'
import os, pty, sys, time, signal
home, bindir, state, pkg = sys.argv[1:5]
env = dict(os.environ, PATH=bindir + ":" + os.environ["PATH"], STUB_DIR=state, STUB_BAD_IMAGE="smartcare/app:bad",
           STUB_COVERAGE='{"status":"active","updatesUntil":"2027-12-31"}', SMARTCARE_UPGRADE_WAIT="100000", SMARTCARE_START_WAIT="6")
pid, fd = pty.fork()
if pid == 0:
    os.chdir(home)
    os.execve("./smartcare", ["./smartcare", "upgrade", "--package", pkg, "--image", "smartcare/app:bad", "--yes"], env)
buf = b""
deadline = time.time() + 60
while time.time() < deadline and b"Starting the new version" not in buf:
    try:
        buf += os.read(fd, 4096)
    except OSError:
        break
os.close(fd)   # the terminal goes away: the script gets SIGHUP and its output has nowhere to go
t0 = time.time()
while time.time() - t0 < 90:
    r, st = os.waitpid(pid, os.WNOHANG)
    if r:
        break
    time.sleep(0.2)
else:
    os.kill(pid, signal.SIGKILL)
PTYEOF
check "rolled back although the terminal was gone" bash -c "[ \"\$(sed -n 's/^SMARTCARE_IMAGE=//p' '$H/.env')\" = smartcare/app:old ] && ! grep -q 'junk-from-new-migration' '$S/db.smartcare' && [ ! -e '$H/.upgrade-state' ]"
check "the log file tells what happened" bash -c "cat '$H'/upgrade-*.log | grep -q 'rolled back'"

echo "17. U2-M2: no pruning, no scheduled backup while something is unfinished"
setup
for t in 20261201T000000Z 20261202T000000Z 20261203T000000Z; do mkdir -p "$H/backups/$t"; echo "created=$t" > "$H/backups/$t/manifest.txt"; done
mkdir -p "$H/backups/20261204T000000Z.partial"
printf 'step=rolling-back\nbackup=%s\n' "$H/backups/20261201T000000Z" > "$H/.upgrade-state"
run backup --keep 1
check "backup refuses while an upgrade is unfinished" bash -c "[ $RC -ne 0 ] && grep -q 'did not finish' '$OUT'"
check "no backup folder was deleted" bash -c "[ -d '$H/backups/20261201T000000Z' ] && [ -d '$H/backups/20261202T000000Z' ]"
rm -f "$H/.upgrade-state"
run backup --keep 2
check "a normal backup prunes only complete backups" bash -c "[ $RC -eq 0 ] && [ -d '$H/backups/20261204T000000Z.partial' ] && [ ! -d '$H/backups/20261201T000000Z' ]"

echo "18. U2-M3: a failed manual restore leaves a marker; start, backup, import and upgrade refuse"
setup; touch "$S/restore-may-fail"
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
STUB_RESTORE_FAIL=1 run restore "$bk" --yes
check "the restore fails" [ "$RC" -ne 0 ]
check "a safety backup of the current data was made first" bash -c "[ \$(find '$H/backups' -mindepth 1 -maxdepth 1 -type d ! -name '*.partial' | wc -l) -eq 2 ]"
check "the marker exists" test -e "$H/.restore-unfinished"
run start;   check "start refuses" has "$OUT" "restore did not finish"
run backup;  check "backup refuses" has "$OUT" "restore did not finish"
run import --from "$ROOT"; check "import refuses" has "$OUT" "restore did not finish"
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes; check "upgrade refuses" has "$OUT" "restore did not finish"
run status;  check "status warns" has "$OUT" "restore did not finish"
rm -f "$S/restore-may-fail"
run restore "$bk" --yes
check "the restore, run again, succeeds and removes the marker" bash -c "[ $RC -eq 0 ] && [ ! -e '$H/.restore-unfinished' ]"
run start; check "start works again" [ "$RC" -eq 0 ]
mkdir "$H/.smartcare.lock"; echo $$ > "$H/.smartcare.lock/pid"; echo restore > "$H/.smartcare.lock/what"; ps -o lstart= -p $$ | tr -s ' ' > "$H/.smartcare.lock/started"
run start; check "start takes the lock" has "$OUT" "is running"
rm -rf "${H:?}/.smartcare.lock"

echo "19. lower versions"
setup
mkimage smartcare/app:lower 2027.0.9 2027.1 2027-01-15 false
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:lower --yes
check "a lower version is refused and the restore command is named" bash -c "[ $RC -ne 0 ] && grep -q 'LOWER' '$OUT' && grep -q 'restore <backup> --with-support' '$OUT' && ! grep -q 'stop ' '$S/calls.log'"
setup
mkimage smartcare/app:unk unknown 2027.1 2027-01-15 false
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:unk --yes
check "an unreadable version only warns" bash -c "[ $RC -eq 0 ] && grep -q 'cannot be read' '$OUT'"
if (
  # shellcheck source=/dev/null
  source "$CLI"; rc=0
  v() { local want="$1" got=0; shift; version_lt "$@" || got=$?; [ "$got" = "$want" ] || { echo "  FAIL version_lt $* gave $got, wanted $want"; rc=1; }; }
  v 0 2027.9.0 2027.10.0; v 1 2027.10.0 2027.9.0; v 1 2027.1.1 2027.1.1; v 0 2027.1.1 2027.1.2; v 2 unknown 2027.1.1; v 2 2027.1.1 test-build
  exit "$rc"
); then ok "versions are compared as numbers"; else bad "versions are compared as numbers"; fi

echo "20. a crashing app is noticed early"
setup
STUB_APP_CRASH=1 STUB_BAD_IMAGE=smartcare/app:bad STUB_COVERAGE="$COVER_ACTIVE" WAIT=100000 run upgrade --package "$P" --image smartcare/app:bad --yes
check "rolled back long before the wait ended" bash -c "[ $RC -ne 0 ] && grep -q 'restarted 3 times' '$OUT' && grep -q 'rolled back' '$OUT'"
setup
STUB_STARTUP_STOPPED=1 STUB_BAD_IMAGE=smartcare/app:bad STUB_COVERAGE="$COVER_ACTIVE" WAIT=100000 run upgrade --package "$P" --image smartcare/app:bad --yes
check "a stopped startup is noticed" bash -c "[ $RC -ne 0 ] && grep -q 'startup was stopped' '$OUT'"

echo "21. trusted proxies and the proxy settings in the backup"
setup; rm -f "$H/.env"
run install --domain localhost --yes --image smartcare/app:old --trusted-proxies "0.0.0.0/0"
check "a range that matches everyone is refused" has "$OUT" "matches everyone"
run install --domain localhost --yes --image smartcare/app:old --trusted-proxies "private_ranges"
check "private_ranges is accepted with a warning" bash -c "[ $RC -eq 0 ] && grep -q 'trusts every private address' '$OUT'"
run backup
check "the backup holds caddy-global.d" bash -c "[ -f \"\$(find '$H/backups' -mindepth 1 -maxdepth 1 -type d | head -n1)/caddy-global.d/trusted-proxies.caddy\" ]"
check "and the collection lists" bash -c "[ -f \"\$(find '$H/backups' -mindepth 1 -maxdepth 1 -type d | head -n1)/collections-smartcare.json\" ]"


echo "22. U3-H1: --recover always works or says what to do"
# (a) power loss during the pre-upgrade backup: step=stopped, no backup recorded, Caddy still running (the old site is open)
setup
printf 'step=stopped\nbackup=\nold_image=smartcare/app:old\n' > "$H/.upgrade-state"
run upgrade --recover
check "stopped, no backup: exit 0, says the old site is started again" bash -c "[ $RC -eq 0 ] && grep -q 'Nothing was upgraded' '$OUT'"
check "state file removed, site running" bash -c "[ ! -e '$H/.upgrade-state' ] && [ -f '$S/running.caddy' ]"
# (b) step=backed-up but the backup folder is gone: nothing was replaced either
setup
printf 'step=backed-up\nbackup=%s/backups/gone\nold_image=smartcare/app:old\n' "$H" > "$H/.upgrade-state"
run upgrade --recover
check "backed-up, backup folder missing: works" bash -c "[ $RC -eq 0 ] && [ ! -e '$H/.upgrade-state' ]"
# (c) step=swapped, backup missing: refuses WITH a message that says what to do
setup; dc_stop_caddy() { rm -f "$S/running.caddy"; }; dc_stop_caddy
printf 'step=swapped\nbackup=%s/backups/gone\nold_image=smartcare/app:old\n' "$H" > "$H/.upgrade-state"
run upgrade --recover --yes
check "swapped, no backup: non-zero and tells what to do" bash -c "[ $RC -ne 0 ] && grep -q 'not on this server' '$OUT' && grep -q 'restore <folder>' '$OUT'"
# (d) an unreadable (empty) state file: a message, not silence
setup; : > "$H/.upgrade-state"
run upgrade --recover --yes
check "empty state file: a message that says what to do" bash -c "[ $RC -ne 0 ] && grep -q 'unreadable' '$OUT'"

echo "23. U3-H2: the disk check never blocks a rollback"
setup
cat > "$B/df" <<'DFEOF'
#!/bin/sh
if [ -n "$STUB_DF_KB" ]; then printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\nx 100000 1 %s 1%% /\n' "$STUB_DF_KB"; else exec /bin/df "$@"; fi
DFEOF
chmod +x "$B/df"
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
STUB_DF_KB=5 SMARTCARE_RESTORE_FROM_ROLLBACK=1 run restore "$bk" --yes
check "a rollback restore only warns about the disk" bash -c "[ $RC -eq 0 ] && grep -q 'Going on anyway' '$OUT'"
STUB_DF_KB=5 run restore "$bk" --yes
check "a manual restore (needs a safety backup) still refuses" bash -c "[ $RC -ne 0 ] && grep -q 'not enough free disk space' '$OUT' && grep -q 'skip-safety-backup' '$OUT'"
STUB_DF_KB=5 run restore "$bk" --yes --skip-safety-backup
check "--skip-safety-backup only warns" bash -c "[ $RC -eq 0 ] && grep -q 'Going on anyway' '$OUT'"
# the upgrade checks BEFORE it closes the site
: > "$S/calls.log"
STUB_DF_KB=5 STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "upgrade refuses before closing the site" bash -c "[ $RC -ne 0 ] && grep -q 'not enough free disk space for a safe upgrade' '$OUT' && grep -q 'Nothing was changed' '$OUT' && ! grep -q '^stop ' '$S/calls.log' && [ ! -e '$H/.upgrade-state' ]"
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "with enough space the upgrade goes on" [ "$RC" -eq 0 ]

echo "24. U3-H3: an old STARTUP STOPPED line cannot fail a good start or restore"
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
STUB_OLD_STOPPED=1 STUB_SLOW_HEALTH=1 run restore "$bk" --yes
check "restore succeeds although the container's log has an old line" bash -c "[ $RC -eq 0 ] && grep -q 'Restore finished' '$OUT' && [ ! -e '$H/.restore-unfinished' ]"
STUB_OLD_STOPPED=1 STUB_SLOW_HEALTH=1 run start
check "start succeeds too" [ "$RC" -eq 0 ]
STUB_STARTUP_STOPPED=1 STUB_SLOW_HEALTH=1 run start
check "a NEW line (written after this start) still stops the wait" bash -c "[ $RC -ne 0 ] && grep -q 'startup was stopped' '$OUT'"

echo "25. U3-M1 and U3-M2: manual restore closes the site first, saves, and only then replaces"
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
: > "$S/calls.log"
run restore "$bk" --yes --with-support
check "restore with support works" [ "$RC" -eq 0 ]
check "site closed BEFORE the safety backup" before "$S/calls.log" "stop caddy app" "mongodump smartcare"
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
echo "# local edit" >> "$H/Caddyfile"; echo "LOCAL_SETTING=1" >> "$H/.env"   # differs from the backup, so a premature --with-support would show
cp "$H/.env" "$ROOT/env.before"; cp "$H/Caddyfile" "$ROOT/caddy.before"
STUB_BACKUP_FAIL=1 run restore "$bk" --yes --with-support
check "failed safety backup: non-zero, 'nothing was replaced'" bash -c "[ $RC -ne 0 ] && grep -q 'nothing was replaced' '$OUT'"
check "the .env and release files are untouched" bash -c "cmp -s '$H/.env' '$ROOT/env.before' && cmp -s '$H/Caddyfile' '$ROOT/caddy.before'"
check "no restore marker" test ! -e "$H/.restore-unfinished"
check "the site was opened again (Caddy running)" test -f "$S/running.caddy"
check "no data was replaced" has "$S/db.smartcare" "customer-record-1"

echo "26. U3-M3: no collection name can stop a restore or be misread"
setup
printf 'tally\nAcme Electronics Pvt Ltd\nSmith, Jones & Co\n\xe0\xa4\x97\xe0\xa5\x8d\xe0\xa4\xb0\xe0\xa4\xbe\xe0\xa4\xb9\xe0\xa4\x95\n' > "$S/colls.smartcare_tally"
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
check "the backup holds a one-line JSON list" bash -c "[ \$(wc -l < '$bk/collections-smartcare_tally.json') -le 1 ] && grep -q 'Smith, Jones' '$bk/collections-smartcare_tally.json'"
echo "new_coll_from_migration" >> "$S/colls.smartcare_tally"
run restore "$bk" --yes
check "restore with spaces, comma and non-Latin names works" bash -c "[ $RC -eq 0 ] && grep -q 'Restore finished' '$OUT'"
check "only the extra collection was dropped" bash -c "grep -q 'Acme Electronics Pvt Ltd' '$S/colls.smartcare_tally' && grep -q 'Smith, Jones & Co' '$S/colls.smartcare_tally' && grep -q 'new_coll_from_migration' '$OUT' && ! grep -q 'new_coll_from_migration' '$S/colls.smartcare_tally' && [ \$(wc -l < '$S/colls.smartcare_tally') -eq 4 ]"
# a warning line printed by mongosh while the list is made
setup
STUB_LIST_JUNK=1 run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
check "a warning line in the list output is ignored" bash -c "[ \$(grep -c . '$bk/collections-smartcare.json') -eq 1 ] && head -c 20 '$bk/collections-smartcare.json' | grep -q '^\\[\"'"
# an unusable list at backup time: left out with a warning
setup
STUB_LIST_BAD=1 run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
check "an unusable list is left out of the backup, with a warning" bash -c "[ $RC -eq 0 ] && [ ! -e '$bk/collections-smartcare.json' ] && grep -q 'usable collection list' '$OUT'"
# a damaged list inside an existing backup: the restore still works, the clean-up is skipped with a warning
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
printf 'oops\nnot json\n' > "$bk/collections-smartcare.json"; ( cd "$bk" && find . -type f ! -name SHA256SUMS -exec "${SHA256[@]}" {} + > "$ROOT/sums.new" ) && mv "$ROOT/sums.new" "$bk/SHA256SUMS"
echo "extra_collection" >> "$S/colls.smartcare"
run restore "$bk" --yes
check "a damaged list: restore works, clean-up skipped with a warning, nothing dropped" bash -c "[ $RC -eq 0 ] && grep -q 'cannot be used' '$OUT' && grep -q 'extra_collection' '$S/colls.smartcare'"
# a list that names a collection that is not in the restored database: the clean-up is skipped
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
printf '["users","jobs","ci_marker","ghost"]\n' > "$bk/collections-smartcare.json"; ( cd "$bk" && find . -type f ! -name SHA256SUMS -exec "${SHA256[@]}" {} + > "$ROOT/sums.new" ) && mv "$ROOT/sums.new" "$bk/SHA256SUMS"
echo "extra_collection" >> "$S/colls.smartcare"
run restore "$bk" --yes
check "a list that does not match the data: nothing is dropped" bash -c "[ $RC -eq 0 ] && grep -q 'does not match' '$OUT' && grep -q 'extra_collection' '$S/colls.smartcare'"

echo "27. U3-M4: backup kinds and --keep"
setup
for t in 20261201T000000Z 20261202T000000Z 20261203T000000Z; do mkdir -p "$H/backups/$t"; printf 'created=%s\n' "$t" > "$H/backups/$t/manifest.txt"; done
printf 'kind=upgrade\n' >> "$H/backups/20261201T000000Z/manifest.txt"
mkdir -p "$H/backups/20261204T000000Z"; printf 'created=x\nkind=upgrade\n' > "$H/backups/20261204T000000Z/manifest.txt"
mkdir -p "$H/backups/20261205T000000Z"; printf 'created=x\nkind=safety\n' > "$H/backups/20261205T000000Z/manifest.txt"
mkdir -p "$H/backups/20261206T000000Z"; printf 'created=x\nkind=safety\n' > "$H/backups/20261206T000000Z/manifest.txt"
run backup --keep 1
check "backup --keep 1 succeeds" [ "$RC" -eq 0 ]
check "only the newest normal backup is kept (the new one)" bash -c "[ ! -d '$H/backups/20261202T000000Z' ] && [ ! -d '$H/backups/20261203T000000Z' ]"
check "the newest upgrade and the newest safety backup are kept" bash -c "[ -d '$H/backups/20261204T000000Z' ] && [ -d '$H/backups/20261206T000000Z' ]"
check "older upgrade and safety backups of those kinds may go" bash -c "[ ! -d '$H/backups/20261201T000000Z' ] && [ ! -d '$H/backups/20261205T000000Z' ]"
check "new backups say what they are" bash -c "grep -q '^kind=normal' \"\$(ls -d '$H'/backups/2026*T*Z | tail -n1)/manifest.txt\" 2>/dev/null || grep -rq '^kind=normal' '$H/backups'"
# an upgrade's backup is marked upgrade; a restore's safety backup is marked safety
setup
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:fix --yes
check "the upgrade's backup says kind=upgrade" bash -c "grep -rq '^kind=upgrade' '$H/backups'"
bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
run restore "$bk" --yes
check "the restore's safety backup says kind=safety" bash -c "grep -rq '^kind=safety' '$H/backups'"
# no new safety backup while a restore is unfinished
setup; touch "$S/restore-may-fail"
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
STUB_RESTORE_FAIL=1 run restore "$bk" --yes
n1="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
STUB_RESTORE_FAIL=1 run restore "$bk" --yes
n2="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
check "a second try of an unfinished restore makes no new safety backup" bash -c "[ $n1 -eq $n2 ] && grep -q 'no new safety backup' '$OUT'"

echo "28. U3-L2: a Caddy-only failure says so, and exits with its own code"
setup
STUB_CADDY_FAIL=1 run start
check "start: Caddy message, exit 2" bash -c "[ $RC -eq 2 ] && grep -q 'site (Caddy) could not be opened' '$OUT' && ! grep -q 'did not become healthy' '$OUT'"
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
STUB_CADDY_FAIL=1 run restore "$bk" --yes
check "restore: Caddy message, exit 2, marker already gone" bash -c "[ $RC -eq 2 ] && grep -q 'site (Caddy) could not be opened' '$OUT' && [ ! -e '$H/.restore-unfinished' ]"
setup
STUB_CADDY_FAIL=1 STUB_BAD_IMAGE=smartcare/app:bad STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --image smartcare/app:bad --yes
check "rollback with Caddy failing: does not say 'back and running'" bash -c "[ $RC -ne 0 ] && grep -q 'could NOT be opened' '$OUT' && ! grep -q 'are back and running' '$OUT'"
# the commit check for restore: no marker and no state when Caddy starts
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
run restore "$bk" --yes
check "restore: marker gone when Caddy started" has "$S/calls.log" "marker=absent"

echo "29. license: revoked wins over a wrong domain (the tool prints REVOKED)"
if (
  # shellcheck source=/dev/null
  source "$CLI"; rc=0
  coverage_decision active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.2 2027-06-01 false REVOKED && rc=1
  coverage_decision active 2027-12-31 2027-05-01 2027.1 2027-01-15 2027.2 2027-06-01 false WRONG_DOMAIN || rc=1
  exit "$rc"
); then ok "REVOKED refuses newer lines, WRONG_DOMAIN alone does not"; else bad "REVOKED refuses newer lines, WRONG_DOMAIN alone does not"; fi


echo "30. T-248: the marker comes before the release files are replaced; an empty collection list is valid"
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
mkdir "$H/.env.restore"   # makes the replacement of .env fail, as a power cut between the steps would
run restore "$bk" --yes --with-support
check "a failure while replacing the release files leaves the marker" bash -c "[ $RC -ne 0 ] && [ -e '$H/.restore-unfinished' ]"
run start
check "start refuses because of the marker" has "$OUT" "restore did not finish"
setup
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
mkdir "$H/.env.restore"
STUB_BACKUP_FAIL=1 run restore "$bk" --yes --with-support
check "a failed safety backup still writes no marker" bash -c "[ $RC -ne 0 ] && [ ! -e '$H/.restore-unfinished' ] && grep -q 'nothing was replaced' '$OUT'"
setup
: > "$S/colls.smartcare_tally"
run backup; bk="$(find "$H/backups" -mindepth 1 -maxdepth 1 -type d | head -n1)"
check "an empty collection list is accepted silently at backup" bash -c "[ $RC -eq 0 ] && [ \"\$(cat '$bk/collections-smartcare_tally.json')\" = '[]' ] && ! grep -q 'usable collection list' '$OUT'"
echo "added_by_failed_migration" >> "$S/colls.smartcare_tally"
run restore "$bk" --yes
check "restore with an empty list removes only what was added" bash -c "[ $RC -eq 0 ] && grep -q 'dropped extra collection added_by_failed_migration' '$OUT' && [ ! -s '$S/colls.smartcare_tally' ] && ! grep -q 'cannot be used' '$OUT'"
printf 'oops\n' > "$bk/collections-smartcare_tally.json"; ( cd "$bk" && find . -type f ! -name SHA256SUMS -exec "${SHA256[@]}" {} + > "$ROOT/sums.new" ) && mv "$ROOT/sums.new" "$bk/SHA256SUMS"
echo "keep_me" >> "$S/colls.smartcare_tally"
run restore "$bk" --yes
check "a damaged list still skips the clean-up" bash -c "[ $RC -eq 0 ] && grep -q 'cannot be used' '$OUT' && grep -q keep_me '$S/colls.smartcare_tally'"


echo "31. a log reader that stops early must not lose the match (pipe race)"
setup
STUB_STARTUP_STOPPED=1 STUB_LOGS_BIG=1 STUB_SLOW_HEALTH=1 run start
check "STARTUP STOPPED is seen although the log is long" bash -c "[ $RC -ne 0 ] && grep -q 'startup was stopped' '$OUT'"
check "the project script has no 'docker ... | head -n1' left" bash -c "! grep -nE 'dc ps[^|]*\| *head' '$CLI'"

echo "32. minio-init: the private-bucket guard works with only builtins and mc, and fails closed"
setup
mkdir -p "$ROOT/tools"; ln -s "$(command -v cat)" "$ROOT/tools/cat"
cat > "$ROOT/tools/mc" <<'MCEOF'
#!/bin/sh
case "$1 $2" in
  "anonymous get")
    if [ -n "$FAKE_MC_FAIL" ]; then echo "mc: <ERROR> boom" >&2; exit 1; fi
    printf '%s\n' "$FAKE_ACCESS_LINE" ;;
  *) exit 0 ;;
esac
MCEOF
chmod +x "$ROOT/tools/mc"
INIT="${INIT_UNDER_TEST:-$HERE/../minio-init.sh}"
initrun() { OUT="$ROOT/out.txt"; env -i PATH="$ROOT/tools" MINIO_APP_USER=u MINIO_APP_PASSWORD=p "$@" /bin/sh "$INIT" $INIT_ARGS > "$OUT" 2>&1; RC=$?; }
PRIV_LINE='Access permission for `local/smart-care-private` is set to `private`'
INIT_ARGS="" initrun FAKE_ACCESS_LINE="$PRIV_LINE"
check "private: succeeds, no 'not found' (no grep, awk or sed needed)" bash -c "[ $RC -eq 0 ] && ! grep -qi 'not found' '$OUT' && grep -q 'smart-care-private: access private' '$OUT'"
INIT_ARGS="" initrun FAKE_ACCESS_LINE='Access permission for `local/smart-care-private` is set to `download`'
check "an anonymous policy fails the script" bash -c "[ $RC -ne 0 ] && grep -q \"anonymous access 'download'\" '$OUT'"
INIT_ARGS="" initrun FAKE_ACCESS_LINE='Access permission for `local/smart-care-private` is set to `custom`'
check "a custom policy fails" [ "$RC" -ne 0 ]
INIT_ARGS="" initrun FAKE_MC_FAIL=1
check "an mc error fails closed" bash -c "[ $RC -ne 0 ] && grep -q 'NOT known to be private' '$OUT'"
INIT_ARGS="" initrun FAKE_ACCESS_LINE=''
check "empty output fails closed" [ "$RC" -ne 0 ]
INIT_ARGS="" initrun FAKE_ACCESS_LINE='something unexpected'
check "output in an unknown form fails closed" [ "$RC" -ne 0 ]
INIT_ARGS="" initrun STORAGE_BUCKET=public-download-files FAKE_ACCESS_LINE='Access permission for `local/public-download-files-private` is set to `private`'
check "a bucket name that contains 'public' or 'download' is not mistaken for an access value" [ "$RC" -eq 0 ]
INIT_ARGS="--check-private-only" initrun FAKE_ACCESS_LINE="$PRIV_LINE"
check "--check-private-only passes for a private bucket" [ "$RC" -eq 0 ]
INIT_ARGS="--check-private-only" initrun FAKE_ACCESS_LINE='Access permission for `local/smart-care-private` is set to `download`'
check "--check-private-only fails for a public one" [ "$RC" -ne 0 ]


echo "33. a package that reuses the installed image's name (a Docker that deletes an image when its last name moves away)"
setup
old_id="$(sed -n 's/^id=//p' "$S/images/smartcare_app_old")"
mkpkg_image "$P" smartcare/app:old "label.version=2027.1.1" "label.featureLine=2027.1" "label.featureLineDate=2027-01-15" label.securityPatch=false label.bad=1
mksums "$P"
STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --yes
check "a broken same-name package is rolled back" bash -c "[ $RC -ne 0 ] && grep -q 'rolled back' '$OUT' && ! grep -q 'ALSO failed' '$OUT'"
check "the installed name points at the OLD image again (it still existed to be put back)" [ "$(sed -n 's/^id=//p' "$S/images/smartcare_app_old")" = "$old_id" ]
check ".env names the old image and the old app runs" bash -c "[ \"\$(sed -n 's/^SMARTCARE_IMAGE=//p' '$H/.env')\" = smartcare/app:old ] && ! grep -q 'junk-from-new-migration' '$S/db.smartcare'"
# the rollback name cannot be made: stop before anything changes, before any docker load
setup
old_id="$(sed -n 's/^id=//p' "$S/images/smartcare_app_old")"
mkpkg_image "$P" smartcare/app:old "label.version=2027.1.1" "label.featureLine=2027.1" "label.featureLineDate=2027-01-15" label.securityPatch=false
mksums "$P"
: > "$S/calls.log"
STUB_TAG_FAIL=1 STUB_COVERAGE="$COVER_ACTIVE" run upgrade --package "$P" --yes
check "refused: no rollback name, nothing changed" bash -c "[ $RC -ne 0 ] && grep -q 'second name' '$OUT' && grep -q 'Nothing was changed' '$OUT'"
check "no docker load happened and the site was not closed" bash -c "! grep -q '^load' '$S/calls.log' && ! grep -q '^stop ' '$S/calls.log' && [ ! -e '$H/.upgrade-state' ]"
check "the installed image is untouched" [ "$(sed -n 's/^id=//p' "$S/images/smartcare_app_old")" = "$old_id" ]
STUB_TAG_FAIL=1 STUB_COVERAGE="$COVER_ACTIVE" run upgrade --image smartcare/app:fix --yes
check "the same stop applies to --image" bash -c "[ $RC -ne 0 ] && grep -q 'second name' '$OUT'"


echo
echo "passed: $pass  failed: $fail"
[ "$fail" -eq 0 ]
