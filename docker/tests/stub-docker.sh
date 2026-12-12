#!/usr/bin/env bash
export PYTHONUTF8=1
# A fake `docker` for docker/tests/upgrade-stub.sh. It keeps a tiny pretend server in $STUB_DIR (files) and logs every call.
# It is NOT a model of Docker; it only answers the calls that docker/smartcare makes, so the script's own logic can be tested.
set -u
S="${STUB_DIR:?}"
log() { printf '%s\n' "$*" >> "$S/calls.log"; }
safe() { printf '%s' "$1" | tr '/:@' '___'; }
img_file() { echo "$S/images/$(safe "$1")"; }
find_img() { # by name or by id
  local f; f="$(img_file "$1")"; if [ -f "$f" ]; then echo "$f"; return 0; fi
  for f in "$S"/images/*; do [ -f "$f" ] || continue; if [ "$(sed -n 's/^id=//p' "$f")" = "$1" ]; then echo "$f"; return 0; fi; done
  return 1
}
home_dir=""; app_image() { sed -n 's/^SMARTCARE_IMAGE=//p' "$home_dir/.env" | head -n1; }
cur_db() { cat "$S/db.$1" 2>/dev/null || true; }

case "${1:-}" in
  info) exit 0 ;;
  load) # docker load -i FILE: the file is "image=NAME" followed by image fields (id=, arch=, label.X=); the name moves to this image
    shift; [ "$1" = -i ] || exit 1; f="$2"; [ -f "$f" ] || { echo "no such file" >&2; exit 1; }
    name="$(sed -n 's/^image=//p' "$f" | head -n1)"; [ -n "$name" ] || { echo "not an image archive" >&2; exit 1; }
    grep -v '^image=' "$f" > "$(img_file "$name")"; log "load $name"; echo "Loaded image: $name"; exit 0 ;;
  tag) # STUB_TAG_FAIL=1: tagging a rollback name fails. A name here is a file, so overwriting a name drops an image that has no other
       # name, as the containerd image store does.
    case "$3" in smartcare/app-rollback:*) [ -z "${STUB_TAG_FAIL:-}" ] || { echo "Error response from daemon: tag failed" >&2; exit 1; } ;; esac
    f="$(find_img "$2")" || { echo "Error: No such image: $2" >&2; exit 1; }; cp "$f" "$(img_file "$3")"; exit 0 ;;
  image)
    shift; [ "$1" = inspect ] || exit 1; shift
    fmt=""; if [ "$1" = -f ]; then fmt="$2"; shift 2; fi
    f="$(find_img "$1")" || exit 1
    case "$fmt" in
      "") exit 0 ;;
      '{{.Id}}') sed -n 's/^id=//p' "$f" ;;
      '{{.Architecture}}') sed -n 's/^arch=//p' "$f" ;;
      *'index .Config.Labels'*) k="$(printf '%s' "$fmt" | sed -n 's/.*Labels "\([A-Za-z]*\)".*/\1/p')"; sed -n "s/^label.$k=//p" "$f" ;;
    esac
    exit 0 ;;
  inspect)
    shift; [ "$1" = -f ] || exit 1; fmt="$2"; id="$3"; svc="${id#cid-}"
    case "$fmt" in
      *'.State.Health'*)
        # STUB_SLOW_HEALTH: the app reports "starting" for its first polls after it was started (a real app is not healthy at once)
        if [ "$svc" = app ] && [ -s "$S/slow.app" ] && [ "$(cat "$S/slow.app")" -gt 0 ]; then echo $(( $(cat "$S/slow.app") - 1 )) > "$S/slow.app"; echo starting; exit 0; fi
        cat "$S/health.$svc" 2>/dev/null || echo healthy ;;
      '{{.RestartCount}}') cat "$S/restarts.$svc" 2>/dev/null || echo 0 ;;
      '{{.Image}}') sed -n 's/^id=//p' "$(find_img "$(cat "$S/appimg" 2>/dev/null)")" ;;
      *'.State.Status'*) echo "exited 0" ;;
    esac
    exit 0 ;;
  ps) # docker ps -a --filter label=... --format ...
    # STUB_PS_DIRS="project:folder ..." = containers of those projects exist, started from those folders
    pn="$(printf '%s' "$*" | sed -n 's/.*label=com.docker.compose.project=\([^ ]*\).*/\1/p')"
    for e in ${STUB_PS_DIRS:-}; do if [ "${e%%:*}" = "$pn" ]; then printf '%s\n' "${e#*:}"; fi; done
    exit 0 ;;
  volume) [ -z "${STUB_VOLUMES:-}" ] || printf '%s\n' "$STUB_VOLUMES"; exit 0 ;;
  compose) ;;
  *) log "unhandled: $*"; exit 1 ;;
esac

shift # compose
if [ "${1:-}" = version ]; then exit 0; fi
while [ $# -gt 0 ]; do
  case "$1" in
    -p) shift 2 ;; --project-directory) home_dir="$2"; shift 2 ;; -f) compose_file="$2"; shift 2 ;; *) break ;;
  esac
done
sub="$1"; shift
all="mongo minio minio-init app caddy"
case "$sub" in
  config) [ -z "${STUB_CONFIG_FAIL:-}" ] || { echo "error: required variable X is missing" >&2; exit 1; }; exit 0 ;;
  ps)
    a=0; for x in "$@"; do [ "$x" = -a ] && a=1; done; svc="${*: -1}"
    if [ -f "$S/running.$svc" ] || { [ "$a" = 1 ] && [ -f "$S/seen.$svc" ]; }; then echo "cid-$svc"; fi
    exit 0 ;;
  stop) for svc in "$@"; do rm -f "$S/running.$svc"; done; log "stop $*"; exit 0 ;;
  logs) # with --since only the lines written after that moment (a container keeps its old log across a restart)
    since=0; for x in "$@"; do [ "$x" = --since ] && since=1; done
    echo "[migrations] 3 of 5 done"
    [ -z "${STUB_STARTUP_STOPPED:-}" ] || echo "[migrations] STARTUP STOPPED"
    if [ "$since" = 0 ] && [ -n "${STUB_OLD_STOPPED:-}" ]; then echo "[migrations] STARTUP STOPPED"; fi
    # a long output after the interesting line: a reader that quits at the first match (grep -q) would close the pipe on us (SIGPIPE)
    if [ -n "${STUB_LOGS_BIG:-}" ]; then exec awk 'BEGIN { for (i = 0; i < 300000; i++) print "filler log line " i }'; fi
    exit 0 ;;
  up)
    svcs=(); for x in "$@"; do case "$x" in -*) ;; *) svcs+=("$x") ;; esac; done
    [ "${#svcs[@]}" -gt 0 ] || read -r -a svcs <<< "$all"
    for svc in "${svcs[@]}"; do
      case "$svc" in
        app)
          img="$(app_image)"; echo "$img" > "$S/appimg"; touch "$S/running.app" "$S/seen.app"
          if [ "$img" = "${STUB_BAD_IMAGE:-none}" ] || grep -q '^label.bad=1' "$(img_file "$img")" 2>/dev/null; then echo unhealthy > "$S/health.app"; echo "junk-from-new-migration" >> "$S/db.smartcare"; echo ci_newcoll >> "$S/colls.smartcare"
            if [ -n "${STUB_APP_CRASH:-}" ]; then echo 3 > "$S/restarts.app"; fi
          else echo healthy > "$S/health.app"; if [ -n "${STUB_SLOW_HEALTH:-}" ]; then echo 1 > "$S/slow.app"; fi; fi
          log "STARTED app image=$img compose=$(head -n1 "$compose_file")" ;;
        caddy)
          if [ "$(cat "$S/health.app" 2>/dev/null)" != healthy ] || [ ! -f "$S/running.app" ]; then log "caddy refused (app not healthy)"; echo "dependency failed to start: container app is unhealthy" >&2; exit 1; fi
          if [ -n "${STUB_CADDY_FAIL:-}" ]; then grep -q customer-record-after-open "$S/db.smartcare" 2>/dev/null || echo "customer-record-after-open" >> "$S/db.smartcare"; log "caddy start FAILS"; echo "port is already allocated" >&2; exit 1; fi
          touch "$S/running.caddy" "$S/seen.caddy"; log "STARTED caddy appimage=$(cat "$S/appimg") state=$([ -e "$home_dir/.upgrade-state" ] && echo present || echo absent) marker=$([ -e "$home_dir/.restore-unfinished" ] && echo present || echo absent)" ;;
        *) touch "$S/running.$svc" "$S/seen.$svc"; echo healthy > "$S/health.$svc"; log "STARTED $svc" ;;
      esac
    done
    exit 0 ;;
  exec)
    # exec -T <svc> ...
    envs=(); while [ "$1" = -T ] || [ "$1" = -e ]; do if [ "$1" = -e ]; then envs+=("$2"); shift 2; else shift; fi; done; svc="$1"; shift
    if [ "$svc" = mongo ] && [ "$1" = mongosh ]; then
      dbn=""; keepj=""; for kv in "${envs[@]}"; do case "$kv" in DBNAME=*) dbn="${kv#DBNAME=}" ;; KEEP_JSON=*) keepj="${kv#KEEP_JSON=}" ;; esac; done
      case "$*" in
        *CLEANUP_SKIPPED*) # the drop script, with the same guards as the real one
          python3 - "$S/colls.$dbn" "$keepj" "$S/calls.log" "$dbn" <<'STUBPY'
import json, os, sys
f, keepj, logf, db = sys.argv[1:5]
have = [l.rstrip("\n") for l in open(f, encoding="utf-8")] if os.path.exists(f) else []
try:
    keep = json.loads(keepj)
except Exception:
    keep = None
if not isinstance(keep, list) or any(not isinstance(n, str) for n in keep) or any(n not in have for n in keep):
    print("CLEANUP_SKIPPED")
    open(logf, "a").write("drop-extra %s skipped\n" % db)
else:
    left = [n for n in have if n in keep]
    for n in have:
        if n not in keep:
            print("CLEANUP_DROPPED " + n)
    open(f, "w", encoding="utf-8").write("".join(n + "\n" for n in left))
    print("CLEANUP_DONE")
    open(logf, "a").write("drop-extra %s keep=%s\n" % (db, json.dumps(keep, ensure_ascii=False)))
STUBPY
          ;;
        *) # list: one tagged JSON line (STUB_LIST_JUNK adds a warning line first, STUB_LIST_BAD makes the line unusable)
          [ -z "${STUB_LIST_JUNK:-}" ] || echo "(node:1) Warning: something mongosh printed"
          if [ -n "${STUB_LIST_BAD:-}" ]; then echo "COLLECTIONS_JSON:not json"; else
            python3 -c 'import json, os, sys
f = sys.argv[1]
names = [l.rstrip("\n") for l in open(f, encoding="utf-8")] if os.path.exists(f) else []
print("COLLECTIONS_JSON:" + json.dumps(names, ensure_ascii=False))' "$S/colls.$dbn"
          fi ;;
      esac
      exit 0
    fi
    if [ "$svc" = mongo ]; then
      script="$3"; name="${5:-}"
      case "$script" in
        *mongodump*) [ -z "${STUB_BACKUP_FAIL:-}" ] || { log "mongodump $name FAILS"; exit 1; }
          log "mongodump $name"; [ -z "${STUB_DUMP_SLEEP:-}" ] || /bin/sleep "$STUB_DUMP_SLEEP"; echo "DUMP:$(cur_db "$name")" ;;
        *mongorestore*) if [ -n "${STUB_RESTORE_FAIL:-}" ] && [ -f "$S/restore-may-fail" ]; then cat >/dev/null; log "mongorestore $name FAILS"; exit 1; fi
                        log "mongorestore $name"; sed 's/^DUMP://' > "$S/db.$name" ;;
      esac
    elif [ "$svc" = app ]; then echo "ABCDE-12345"; echo "Valid until 2030-01-01"; fi
    exit 0 ;;
  run)
    args=("$@"); joined=" $* "
    case "$joined" in
      *license-coverage.mjs*) log "coverage"; dflt='{"status":"none","updatesUntil":null}'; echo "${STUB_COVERAGE:-$dflt}"; exit 0 ;;
      *"--entrypoint tar"*) log "tar-data"; echo "APPDATA:$(cat "$S/appdata" 2>/dev/null)"; exit 0 ;;
      *"--entrypoint sh"*) log "untar-data"; sed 's/^APPDATA://' > "$S/appdata"; exit 0 ;;
    esac
    vol=""; for ((i=0;i<${#args[@]};i++)); do [ "${args[$i]}" = -v ] && vol="${args[$((i+1))]}"; done
    src="${vol%%:*}"
    case "$vol" in
      *:ro) log "mc-restore"; cp "$src"/files "$S/files" 2>/dev/null || true ;;
      *) log "mc-backup"; mkdir -p "$src"; cp "$S/files" "$src/files" 2>/dev/null || echo none > "$src/files" ;;
    esac
    exit 0 ;;
esac
log "unhandled compose: $sub $*"; exit 1
