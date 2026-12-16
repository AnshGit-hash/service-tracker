# Go-live runbook: smarttcare.com from 71e2670 to 92101a1 (Releases 1, 2 and 3 in one deploy)

The commit to deploy is `92101a1` (`92101a1ac54804afbe803bdb4177662cac21e623`), the merge of PR #81. It must be that or a later commit. Do NOT use `a2406ee` (the merge of PR #79), which this page named before: the helper accepts it, but it does not contain the phone layout fix (#81) that is already live, so the WhatsApp "Send" button could go off screen again. And NEVER `4c86ff3` (the commit before #79). On `4c86ff3`, recording a payment for a service centre saves the payment and then shows an error, and saving a service centre's settings fails. PR #79 also adds "Switched-off staff" for service centres, and makes the usage report and the migration cope with a bad expiry date. The helper checks this (`sc_target_ok`, B1 and D2). The id is written once, in section 3 (`TARGET`); the helper refuses to run if it is empty or not a commit id.

Who runs it: the Founder, on the VPS. Read this page once from top to bottom. Then follow the day checklist (section 4); each line points to the detailed step.

## Read this first: five stop signs

1. Never start a step while a variable is empty. An empty database name makes some tools act on EVERY database. The helper file in section 3 stops you. If you see `STOP.`, do not run the next line.
2. Never build inside the folder the live site runs from.
3. Never delete the old release folder before the new build has run well for 7 days.
4. Do NOT use the OLD master-admin "Manage, Settings" save (tier, end date, WhatsApp) to fix anything. On the old build it sets ALL users of that firm to on (new end date in the future) or to off (end date in the past), including staff you switched off on purpose. The old "Payments" screen does not touch users: it only records the payment and moves the firm's end date.
5. If a step does not give the good result: stop, do not retry in a loop, send the text on screen to the developer.

How to use this page:
- Every step has a box. Tick it when done. Do not skip a step.
- Every step says what a good result looks like, and what to do if you do not get it. "Good: no output" means exactly that: nothing printed is the good result.
- **[WRITES TO PRODUCTION]** changes live data or the site. It has a sign-off line. Do not start it until you have signed. **[READ ONLY]** only looks and is safe to repeat.
- `[tested]` means it was run here (throwaway database on a test server, or a local copy of the build). `[not tested]` says why.
- To see whether a command worked, type `echo "exit code: $?"` as the very next line. `0` is good.
- Passwords: you never type one. The address of the database is read by the program from the environment, so it does not appear in your shell history or in the process list (checked with `ps`, Appendix 5).
- Reports hold firm data. They go to `$REPORTS` (a folder in your home directory, not in the code folder, so git cannot pick them up). Do not share them.

## 1. What this deploy does, in short

Production runs `71e2670` since 2026-12-16: PR #74, plus #78 (WhatsApp inbox polish) and the phone layout fix of #81, put live without the releases. This deploy puts `92101a1` live: Release 1 (#75 plans and limits), Release 2 (#76 licenses, single-firm mode), Release 3 (#77 install package, mobile connect), and the fix PR (#79).

Where this page says "at 5b961a6", it describes the old build and is still true for `71e2670`: between the two only the master-admin dashboard layout, the WhatsApp inbox, its file headers (`lib/whatsapp-media.ts`) and tests changed (`git diff --stat 5b961a6 71e2670`).

Good news, all checked in the code and by starting the build here against unmigrated data: nothing happens to the database when the new build starts on the SaaS (migrations run only in a single-firm build, `instrumentation.ts:10`, `proxy.ts:14`); an unset `SMARTCARE_EDITION` builds the SaaS and a wrong value stops the BUILD; no new environment variable is required (Appendix 3); the database changes are additive, so the old build runs on the new data (Part J); the license issuer does nothing without a key (Appendix 2); the installed store apps keep working (Appendix 1).

## 2. Things that will surprise you

Items 1 to 5 need you to act before the day.

1. **Do not build in the live folder.** `next build` rebuilds `.next`; the live site can show errors for the whole build. Build in a NEW folder, then switch (Part D).
2. **New upload links follow `MINIO_PUBLIC_URL`.** Before, uploads always used `https://storage.smarttcare.com`. Now: `STORAGE_PUBLIC_URL`, else `MINIO_PUBLIC_URL`, else that address (`lib/storage/config.ts:86-103`). If production sets `MINIO_PUBLIC_URL` to anything else, new uploads get links that do not open. Check in A3. It must be unset or exactly `https://storage.smarttcare.com`.
3. **Do not copy `.env.example` over the production environment file.** It now holds `STORAGE_USE_SSL=false` and `STORAGE_PUBLIC_URL=http://localhost:9000`, which would break storage. Only ADD the four lines in D1.
4. **A rollback has one real trap (Part J, case 1).** The OLD build locks a firm, and a service centre, that is more than 5 days past its expiry at the next sign-in, and the lock stays after you go forward again. A4b lists who is exposed. Prefer fixing forward.
5. **Firms already locked today stay locked** (their users are switched off in the database; the new build does not switch anyone back on). You re-enable them by hand after the deploy (A4b lists them). A firm with NO saved tier becomes Basic (2 employees, 100 requests a month) and may notice (A6).
6. Some rules change the moment the new build starts, even in shadow mode (section 5). They were approved (DECISIONS 2026-12-10 and 2026-12-11), but customers will see them.
7. You can save the support contact only AFTER the deploy (Part F). Until then a blocked firm sees "Contact your provider" with no name or number.
8. Use `npm ci --include=dev`, not pnpm. `pnpm-lock.yaml` is an empty 92-byte stub. `--include=dev` is needed because the server runs with `NODE_ENV=production`, which would otherwise skip the tools the migration needs.
9. Your Mac's local `master` may be old (it was at `11ac843`). Deploy by commit id only: `git checkout --detach "$TARGET"`.
10. One deploy for all releases is fine: they are stacked. There is no way to deploy "only Release 1" without building an old branch; not recommended.
11. Port 27017 of production MongoDB is public. You accepted this risk for now; it is "later" work (Part K) and does not block this deploy.

## 3. The blanks only you can fill, and the helper file

Fill each name once. Every blank in this page has the same shape `<FOUNDER: NAME>` and is listed here. Examples are shapes only, not facts.

| Name | What I need | Example shape |
|---|---|---|
| `TARGET` | The commit to deploy: the merge of PR #81, `92101a1` (full id `92101a1ac54804afbe803bdb4177662cac21e623`, already written in the block below). Not `a2406ee`, never `4c86ff3`. Change it only if the Manager gives you a newer id. | `92101a1` |
| `<FOUNDER: ENV_LIVE>` | Full path of the environment file the LIVE site uses today. Used before the switch, for the database address, and for a rollback to the old build. After the switch the new build reads ENV_NEW | `/srv/smartcare/current/.env.local` |
| `<FOUNDER: ENV_NEW>` | Full path where the NEW folder's own copy will be. It is the file the NEW build reads after the switch. Must differ from ENV_LIVE, except in the one-shared-file setup (D1), where you write the same path in both | `/srv/smartcare/releases/new/.env.local` |
| `<FOUNDER: APP_PORT>` | The port the app listens on (for the check of what the running process was started with) | `3000` |
| `<FOUNDER: PM_NAME>` | The name of the app in your process manager: the pm2 process, the systemd unit or the Docker container | `smartcare` |
| `<FOUNDER: NEW_DIR>` | The new release folder (does not exist yet) | `/srv/smartcare/releases/92101a1` |
| `<FOUNDER: OLD_DIR>` | The folder that runs today (kept) | `/srv/smartcare/releases/71e2670` |
| `<FOUNDER: REPO_URL>` | The address you `git clone` from, and that the VPS has access to (deploy key or login) | `git@github.com:ORG/REPO.git` |
| `<FOUNDER: DEPLOY_COMMAND>` | Puts the new build live | pm2: `ln -sfn "$NEW_DIR" /srv/smartcare/current && pm2 restart smartcare --update-env`; systemd: `sudo systemctl restart smartcare`; Docker: `docker compose up -d` |
| `<FOUNDER: STOP_COMMAND>` | Stops the app | `pm2 stop smartcare` or `sudo systemctl stop smartcare` |
| `<FOUNDER: RESTART_COMMAND>` | Restarts so it re-reads the environment | `pm2 restart smartcare --update-env` |
| `<FOUNDER: PREVIOUS_COMMAND>` | Puts the OLD build back (old folder or image kept) | the symlink back to `$OLD_DIR`, then restart |
| `<FOUNDER: LOG_COMMAND>` | Prints the app log. End it with `2>&1`: the app writes warnings to the error stream, and without it the filters in Part H miss them | `pm2 logs smartcare --lines 2000 --nostream 2>&1`, `journalctl -u smartcare --since "1 day ago" 2>&1`, `docker logs --since 24h <container> 2>&1` |
| `<FOUNDER: OFFSITE>` | Where backups are copied (not the VPS disk) | your Mac or a cloud bucket |
| `<FOUNDER: MINIO_PUBLIC_URL today>` | The value in production now, or "not set" | |
| `<FOUNDER: CLIENT_IP_HEADER today>` | The value, and whether ALL traffic goes through Cloudflare | `cf-connecting-ip`, "port 3000 closed" |
| `<FOUNDER: NODE_VERSION>` | `node -v` on the VPS | 20.19 or newer; CI uses 22 |

Create the helper file once, on the VPS, in bash (type `bash` first). Open it with `nano ~/smartcare-golive.sh`, paste the block below, replace the `<FOUNDER: ...>` texts (inside the quotes) and the five `echo "STOP..."` lines with your commands, save. Part A adds a second block at the end of the same file. `[tested]` in an interactive bash, with the file unfilled, with an empty database name, and filled.

```
# smartcare-golive.sh - helper functions for the go-live runbook. Needs bash.
# ---- STEP 1: fill in the quoted values (and the five command lines). Change nothing else. ----
export TARGET="92101a1ac54804afbe803bdb4177662cac21e623"
export ENV_LIVE="<FOUNDER: ENV_LIVE>"
export ENV_NEW="<FOUNDER: ENV_NEW>"
export NEW_DIR="<FOUNDER: NEW_DIR>"
export OLD_DIR="<FOUNDER: OLD_DIR>"
export REPO_URL="<FOUNDER: REPO_URL>"
export APP_PORT="<FOUNDER: APP_PORT>"
export PM_NAME="<FOUNDER: PM_NAME>"
export REPORTS="$HOME/smartcare-reports"
sc_deploy()   { echo "STOP: DEPLOY_COMMAND is not filled in"; return 1; }
sc_stop()     { echo "STOP: STOP_COMMAND is not filled in"; return 1; }
sc_restart()  { echo "STOP: RESTART_COMMAND is not filled in"; return 1; }
sc_previous() { echo "STOP: PREVIOUS_COMMAND is not filled in"; return 1; }
sc_logs()     { echo "STOP: LOG_COMMAND is not filled in"; return 1; }

# ---- STEP 2: do not edit below this line ----
[ -n "$BASH_VERSION" ] || echo "STOP: open bash first (type: bash)"
sc_load() {
  # Kept as plain shell variables, NOT exported: a restart command with --update-env would store an exported address (with its password) in pm2.
  MONGODB_URI="$(grep -m1 '^MONGODB_URI=' "$ENV_LIVE" 2>/dev/null | cut -d= -f2- | tr -d '"')"; export -n MONGODB_URI
  PROD_DB="$(grep -m1 '^MONGODB_DB=' "$ENV_LIVE" 2>/dev/null | cut -d= -f2- | tr -d '"')"; export -n PROD_DB
  echo "database name: [$PROD_DB]   address length: ${#MONGODB_URI}   target: [$TARGET]"
  sc_need && echo "READY. The checks passed."
}
sc_need() {
  local bad="" t
  [ -n "$PROD_DB" ] || bad="$bad PROD_DB"
  [ -n "$MONGODB_URI" ] || bad="$bad MONGODB_URI"
  [ -f "$ENV_LIVE" ] || bad="$bad ENV_LIVE"
  case "$TARGET" in *[!0-9a-f]*|"") bad="$bad TARGET";; *) [ "${#TARGET}" -ge 7 ] || bad="$bad TARGET";; esac
  for t in mongosh mongodump mongorestore node npm git; do command -v "$t" >/dev/null 2>&1 || bad="$bad $t(not-installed)"; done
  if [ -n "$bad" ]; then echo "STOP. Not ready:$bad. Do NOT run the next step. Go back to section 3."; return 1; fi
}
sc_target_ok() {
  sc_need || return 1
  git -C "$NEW_DIR" cat-file -e "$TARGET^{commit}" 2>/dev/null || { echo "STOP. The new folder does not know commit $TARGET. Run git fetch origin there first."; return 1; }
  if git -C "$NEW_DIR" merge-base --is-ancestor 5337d2e "$TARGET"; then echo "OK: $TARGET contains the PR #79 fix."; else echo "STOP. $TARGET does not contain the PR #79 fix. Do NOT deploy it. Ask the Manager for the right commit."; return 1; fi
}
sc_envfile() { if [ -f "$ENV_NEW" ]; then echo "$ENV_NEW"; else echo "STOP. ENV_NEW is not a file: $ENV_NEW" >&2; return 1; fi; }
sc_override_check() {
  if [ -n "${ENTITLEMENTS_ENFORCEMENT+x}${LIMITS_ENFORCEMENT+x}" ]; then
    echo "STOP. ENTITLEMENTS_ENFORCEMENT or LIMITS_ENFORCEMENT is set in THIS terminal. A value set outside the file beats the file, and a restart with --update-env would store it in pm2. Type:  unset ENTITLEMENTS_ENFORCEMENT LIMITS_ENFORCEMENT   (a running app keeps its old value until sc_restart). Then run sc_pm_check (step D1b)."
    return 1
  fi
}
sc_setenv() {
  local f tmp bak; f="$(sc_envfile)" || return 1
  case "$1=$2" in ENTITLEMENTS_ENFORCEMENT=on|ENTITLEMENTS_ENFORCEMENT=off|ENTITLEMENTS_ENFORCEMENT=shadow|LIMITS_ENFORCEMENT=on|LIMITS_ENFORCEMENT=off|LIMITS_ENFORCEMENT=shadow) ;; *) echo "STOP. Allowed: ENTITLEMENTS_ENFORCEMENT or LIMITS_ENFORCEMENT, set to on, off or shadow."; return 1;; esac
  sc_override_check || return 1
  bak="$( umask 077; mktemp "$HOME/.smartcare-env-before.XXXXXX" )" || { echo "STOP. Could not make a safe copy. Nothing was changed."; return 1; }
  ( umask 077; cp "$f" "$bak" ) && cmp -s "$f" "$bak" || { echo "STOP. Could not make a safe copy of $f. Nothing was changed."; return 1; }
  tmp="$( umask 077; mktemp "$HOME/.smartcare-env-new.XXXXXX" )" || return 1
  { grep -v "^$1=" "$f"; echo "$1=$2"; } > "$tmp" || { rm -f "$tmp"; echo "STOP. Nothing was changed."; return 1; }
  if cat "$tmp" > "$f" && [ "$(grep -c "^$1=$2\$" "$f")" = 1 ] && [ "$(grep -c "^$1=" "$f")" = 1 ]; then
    rm -f "$tmp"; echo "In $f:"; grep -n "^$1=" "$f"
    echo "Written. Now run sc_restart, then sc_effective. A copy of the old file is in $bak (it holds secrets, it is outside any code folder, and run sc_forget_env once the change is checked)."
  else
    echo "The write FAILED. Putting the old file back."
    if cat "$bak" > "$f" && cmp -s "$bak" "$f"; then echo "Old file restored. Nothing changed."; else echo "STOP. COULD NOT RESTORE. Run this yourself:  cp -p $bak $f   (the copy is $bak)"; fi
    rm -f "$tmp"; return 1
  fi
}
sc_apppid() {
  local p
  p="$(ss -ltnp "sport = :$APP_PORT" 2>/dev/null | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2)"
  [ -n "$p" ] || p="$(lsof -t -iTCP:"$APP_PORT" -sTCP:LISTEN 2>/dev/null | head -1)"
  echo "$p"
}
sc_procenv() {
  local root="${PROC_ROOT:-/proc}" pid f n pv fv rc=0
  pid="$(sc_apppid)"
  [ -n "$pid" ] || { echo "process check: no process found on port $APP_PORT (or you need sudo). Not checked."; return 2; }
  [ -r "$root/$pid/environ" ] || { echo "process check: cannot read $root/$pid/environ (Linux only, same user or sudo). Not checked."; return 2; }
  f="$(sc_envfile)" || return 1
  for n in ENTITLEMENTS_ENFORCEMENT LIMITS_ENFORCEMENT; do
    fv="$(grep -m1 "^$n=" "$f" | cut -d= -f2- | tr -d '"')"
    if tr '\0' '\n' < "$root/$pid/environ" | grep -q "^$n="; then
      pv="$(tr '\0' '\n' < "$root/$pid/environ" | grep -m1 "^$n=" | cut -d= -f2-)"
      if [ "$pv" = "$fv" ]; then echo "ok: process $pid was started with $n=$pv, the same value as the file (harmless; its source cannot be told)."
      else echo "WARNING: process $pid was started with $n=$pv but the file says [$fv]: an override outside the file (remove it, D1b) or a process started before the file changed (run sc_restart)."; rc=1; fi
    else echo "ok: the app was started without $n (its value comes from the file)."; fi
  done
  return $rc
}
sc_pm_check() {
  local found=0 skipped="" f out rc
  echo "Looking for ENTITLEMENTS_ENFORCEMENT / LIMITS_ENFORCEMENT set OUTSIDE the .env file (nothing else is printed):"
  sc_override_check || found=1
  if command -v pm2 >/dev/null 2>&1; then
    out="$(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let a;try{a=JSON.parse(s.slice(s.search(/^\[[{\]]/m)))}catch(x){console.log("UNREADABLE");return}for(const p of a){const e=p.pm2_env||{};for(const k of ["ENTITLEMENTS_ENFORCEMENT","LIMITS_ENFORCEMENT"])if(k in e)console.log("pm2 app "+p.name+" has "+k+"="+e[k])}})')"
    case "$out" in *UNREADABLE*) skipped="$skipped; pm2 is installed but its list could not be read (is the pm2 daemon running, as this user?)"; out="$(echo "$out" | grep -v UNREADABLE)";; esac
    [ -z "$out" ] || { echo "$out"; found=1; }
  fi
  if command -v systemctl >/dev/null 2>&1; then
    if systemctl cat "$PM_NAME" >/dev/null 2>&1; then
      out="$(systemctl cat "$PM_NAME" 2>/dev/null | grep -oE '(ENTITLEMENTS|LIMITS)_ENFORCEMENT=[^" ]*' | sed 's/^/systemd unit sets /')"; [ -z "$out" ] || { echo "$out"; found=1; }
      for f in $(systemctl cat "$PM_NAME" 2>/dev/null | sed -n 's/^EnvironmentFile=-\{0,1\}//p'); do
        out="$(grep -oE '^(ENTITLEMENTS|LIMITS)_ENFORCEMENT=.*' "$f" 2>/dev/null | sed "s#^#EnvironmentFile $f sets #")"; [ -z "$out" ] || { echo "$out"; found=1; }
      done
    else echo "systemd: no unit named $PM_NAME (fine if you do not use systemd)."; fi
  fi
  if command -v docker >/dev/null 2>&1; then
    if docker inspect "$PM_NAME" >/dev/null 2>&1; then
      out="$(docker inspect "$PM_NAME" --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null | grep -E '^(ENTITLEMENTS|LIMITS)_ENFORCEMENT=' | sed 's/^/docker container sets /')"; [ -z "$out" ] || { echo "$out"; found=1; }
    else echo "docker: no container named $PM_NAME (fine if you do not use Docker)."; fi
  fi
  sc_procenv; rc=$?
  [ "$rc" = 1 ] && found=1
  [ "$rc" = 2 ] && skipped="$skipped; the check of what the running process was started with (needs Linux, and the same user as the app or sudo)"
  if [ "$found" = 1 ]; then echo "OVERRIDE FOUND. Remove it at its source (D1b) before you rely on the file."; return 1; fi
  if [ -n "$skipped" ]; then echo "NOT FULLY CHECKED: ${skipped#; }. This is NOT a clean result. Find out which tool runs the app (D1b) and read its settings yourself."; return 2; fi
  echo "ok: no override found by this check."; return 0
}
sc_effective() {
  local f e l rc=0; f="$(sc_envfile)" || return 1
  sc_override_check || return 1
  e="$(grep -m1 '^ENTITLEMENTS_ENFORCEMENT=' "$f" | cut -d= -f2- | tr -d '"')"; l="$(grep -m1 '^LIMITS_ENFORCEMENT=' "$f" | cut -d= -f2- | tr -d '"')"
  echo "file read by the running build: $f"
  ( cd "$NEW_DIR" && env ENTITLEMENTS_ENFORCEMENT="$e" LIMITS_ENFORCEMENT="$l" npx tsx -e 'import { enforcementMode, limitsEnforcementMode } from "./lib/entitlements/config"; console.log("the app code reads this FILE as: modules " + enforcementMode() + ", limits and expiry " + limitsEnforcementMode())' ) || return 1
  sc_procenv || { [ $? = 2 ] || rc=1; }
  echo "This shows the FILE (and, on Linux, what the process started with). It does not prove what the running app does: do the on-screen check."
  return $rc
}
sc_mongosh() { sc_need && MONGODB_URI="$MONGODB_URI" PROD_DB="$PROD_DB" mongosh --nodb --quiet --eval "globalThis.db = connect(process.env.MONGODB_URI); $1"; }
sc_cfg() { sc_need && ( umask 077; MONGODB_URI="$MONGODB_URI" PROD_DB="$PROD_DB" node -e '
const m = /^(mongodb(?:\+srv)?:\/\/[^\/?]*)\/?([^?]*)(\?.*)?$/.exec(process.env.MONGODB_URI || "");
if (!m) { console.error("The database address could not be read."); process.exit(1); }
let [, host, db, q] = m; q = q || "";
if (db && db !== process.env.PROD_DB) { if (!/[?&]authSource=/.test(q)) q += (q ? "&" : "?") + "authSource=" + db; db = ""; }
try { require("fs").writeFileSync(process.env.HOME + "/.smartcare-mongo.yaml", "uri: " + JSON.stringify(host + "/" + db + q) + "\n", { mode: 0o600 }); } catch (e) { console.error("Could not write the temporary database file in your home folder (" + e.code + ")."); process.exit(1); }
' ); }
sc_dump() {
  [ -n "$1" ] || { echo "STOP. Give the backup file name."; return 1; }
  [ ! -e "$1" ] || { echo "STOP. $1 already exists. Nothing was overwritten. Use another name."; return 1; }
  sc_cfg && ( umask 077; mongodump --config="$HOME/.smartcare-mongo.yaml" --db "$PROD_DB" --gzip --archive="$1" )
}
sc_scratch_ok() {
  case "$1" in ""|"$PROD_DB") echo "STOP. Bad scratch database name."; return 1;; *_rehearsal|*_restoretest) return 0;; esac
  echo "STOP. A scratch database name must end in _rehearsal or _restoretest."; return 1
}
sc_restore_copy() {
  sc_need && sc_scratch_ok "$1" || return 1
  [ -f "$2" ] || { echo "STOP. Backup file not found: $2"; return 1; }
  sc_cfg && mongorestore --config="$HOME/.smartcare-mongo.yaml" --gzip --archive="$2" --nsInclude "${PROD_DB}.*" --nsFrom "${PROD_DB}.*" --nsTo "$1.*"
}
sc_counts() { CHECK_DB="$1" sc_mongosh 'const x = db.getSiblingDB(process.env.CHECK_DB); print(process.env.CHECK_DB + ": " + x.getCollectionNames().sort().map(c => c + "=" + x.getCollection(c).countDocuments({})).join(" "))'; }
sc_drop_scratch() { sc_need && sc_scratch_ok "$1" && SCRATCH="$1" sc_mongosh 'db.getSiblingDB(process.env.SCRATCH).dropDatabase()'; }
sc_restore_live() {
  sc_need || return 1
  [ -f "$1" ] || { echo "STOP. Backup file not found: $1"; return 3; }
  local a; read -r -p "This REPLACES the live database [$PROD_DB] with the file. Type the database name to go on: " a
  [ "$a" = "$PROD_DB" ] || { echo "Not the same. Nothing was done."; return 3; }
  sc_cfg && mongorestore --config="$HOME/.smartcare-mongo.yaml" --gzip --archive="$1" --nsInclude "${PROD_DB}.*" --drop
}
sc_rollback_data() {
  sc_need || return 1
  local mark="$HOME/.smartcare-restore-failed"
  [ ! -e "$mark" ] || { echo "STOP. A restore FAILED earlier ($(cat "$mark")). Do NOT run this again. The developer must restore from the safety copy; then delete $mark."; return 1; }
  [ -f "$1" ] || { echo "STOP. Backup file not found: $1. Nothing was done."; return 1; }
  sc_stop || { echo "STOP. The app did not stop. Nothing was changed."; return 1; }
  local safety="$HOME/smartcare-before-restore-$(date +%Y%m%d-%H%M%S).gz" rc
  if ! sc_dump "$safety"; then
    echo "The safety copy FAILED, so the restore was NOT started. The data is untouched. Starting the app again."; sc_restart; sc_forget; return 1
  fi
  sc_restore_live "$1"; rc=$?
  if [ "$rc" = 0 ]; then sc_restart; sc_forget; echo "Done. Check E1 now."; return 0; fi
  sc_forget
  if [ "$rc" = 3 ]; then echo "Nothing was restored (the data is untouched). Starting the app again."; sc_restart; return 1; fi
  ( umask 077; echo "restore failed on $(date); safety copy $safety" > "$mark" )
  echo "THE RESTORE DID NOT FINISH. Some live collections may ALREADY BE GONE (the restore replaces them one by one). The site stays DOWN until the developer restores from the safety copy $safety. Do NOT start the app. Do NOT run sc_rollback_data again (it will refuse). Send this screen to the developer."
  return 1
}
sc_lic() { sc_need && [ -d "$NEW_DIR" ] && ( cd "$NEW_DIR" && umask 077 && MONGODB_URI="$MONGODB_URI" PROD_DB="$PROD_DB" npm run "$1" -- "${@:2}" ); }
sc_reports() { ( umask 077; mkdir -p "$REPORTS" ) && echo "reports go to $REPORTS"; }
sc_forget() { rm -f "$HOME/.smartcare-mongo.yaml"; echo "temporary database file removed"; }
sc_forget_env() { rm -f "$HOME"/.smartcare-env-before.* "$HOME"/.smartcare-env-new.*; echo "copies of the environment file removed"; }
```

Then, in EVERY new terminal on the VPS:

```
bash
. ~/smartcare-golive.sh
sc_load
```

Good: `READY. The checks passed.` and a database name in the brackets, an address length above 0 (the address itself is never printed), and your target commit. Anything else says `STOP. Not ready: ...` and names what is missing. Fix that, do not go on. (If the address is stored another way than a `MONGODB_URI=` line, stop and ask the developer. For a temporary file with the two values, `chmod 600` it, point `ENV_LIVE` at it, and delete it after.)

What the helpers do: every one starts with the same check (`sc_need`) and refuses to run with an empty or wrong name; `sc_lic` runs the license tools in the new folder; `sc_dump` backs up one database (file mode 600); `sc_restore_copy` restores into a scratch database whose name ends `_rehearsal` or `_restoretest` and only that database's collections; `sc_restore_live` is the last resort and makes you type the live name; `sc_forget` deletes the temporary file with the address. `sc_envfile` prints the file the NEW build reads, `sc_setenv` changes one enforcement switch in that file, and `sc_effective` shows what the app code makes of the file (and refuses if a value is set in your terminal), `sc_pm_check` looks for settings made outside the file, `sc_dump` never overwrites an existing file. `sc_load` keeps the database address in plain shell variables that are NOT exported, so your deploy and restart commands (and `pm2 restart --update-env`) never see it and cannot store it. `sc_forget_env` deletes the copies of the environment file that `sc_setenv` makes. `sc_rollback_data` is the data restore of Part J, case 3 (chained: no restore without a good safety copy).

If your database address contains a database name (for example `/admin?...`), the helper moves it to `authSource` so the tools do not fail with "Cannot specify different database in connection URI and command-line option". `[tested]`

## 4. Day checklist (one page)

Before the day: [ ] helper file ready, `sc_load` says READY (3) [ ] Part A read and signed [ ] Rehearsal done (B).

On the day, in order:

- [ ] 1. `sc_load` says READY, a quiet hour is agreed (C1), and `sc_q_exposure` is run once more (A4b) to see who is exposed to a rollback.
- [ ] 2. Backup, copied off the server, and a restore test (C2, C3).
- [ ] 3. New folder, new env file copy, check for settings made outside the file (`sc_pm_check`), build (B1, D1, D1b, D2). Old folder stays untouched.
- [ ] 4. Founder says "go" (D3). Switch (D4).
- [ ] 5. Health: `/api/health` ok (D5), log has no errors (D5).
- [ ] 6. Short smoke test: E1, E2, E4, E5, E7, E12. If one fails: rollback case 1 (below).
- [ ] 7. Support contact (F).
- [ ] 8. Usage report, "before" (G1). Read it (G2).
- [ ] 9. Migration dry run (G3). Then execute (G4). Then execute again, expect 0 changes (G5).
- [ ] 10. Usage report "after" and compare, expect no differences (G6).
- [ ] 11. Rest of the smoke test (E3, E6, E8 to E11, E13, E14), when time allows.
- [ ] 12. Do NOT delete the old folder. Run `sc_forget_env` if `sc_setenv` was used. Start the 7-day review (H).

Rollback, case 1, in a few lines (Part J has the details):
1. `sc_previous`. Check you can sign in. Nothing in the data needs undoing.
2. Every minute on the old build is a risk for firms listed in A4b: the next sign-in of any of their users locks the whole firm. Keep it short.
3. When you go forward again, run G4 again (`deactivationsRecorded` shows who got locked), then re-enable the right people in the new renewal screen. Service centres: "Switched-off staff" on the Service Centers tab (J, case 1).

## 5. What users and you will see right away

These start when the new build starts (they follow `LIMITS_ENFORCEMENT=on`, how production behaves today). Turning `ENTITLEMENTS_ENFORCEMENT` on later adds more (Part I).

For firms and their staff:
1. A firm whose subscription ended gets 5 days of grace (as today), then 30 days of read-only (view and export only), then is blocked. Before, it was blocked after day 5. (`lib/entitlements/lifecycle.ts:60-82`, `templates.ts:13`.)
2. The system no longer switches a firm's users off when the firm expires. Users the old code already switched off stay off. You re-enable them by hand when you renew the firm (D5 decision). The migration records who was switched off (`legacyExpiryDeactivation`).
3. The monthly request cap counts the real requests of the calendar month (India time). A firm stuck by an old counter can work again (`limits.ts:139`).
4. A subscription runs to the end of its expiry day (India time). Less than a day more.
5. Service-centre organisations never expire.
6. The web "Add employee" button for Basic firms stops at 2, as the server always did. Rejected employees no longer count.
7. A firm with the Tally module on but no Tally collections sees a "not connected" notice instead of an error tab.
8. Firm admins get a "My plan" page. Master admin gets tabs Plans, Limit alerts, Audit log, Licenses. The firm button "Plan & access" opens the tabs "Plan and features", "Payments" and "Tally". A service-centre card has "Subscription" (end date, Tally, Payments) and "Switched-off staff".
9. New uploads are stored in a folder per firm (`<type>/<firmId>/...`). Old files and links are unchanged.
10. The WhatsApp inbox shows images and audio in the page. A customer's file shows a "Download" link and is only downloaded, never opened in a tab (#78 on top of #74). Already live, so nothing changes here.

For the public and Cloudflare:
11. New public addresses: `/api/health` (not rate limited; version, database, storage, edition), `/api/instance` (60 a minute per client), `/api/directory/<code>`, `/api/licenses/status` (60 an hour).
12. New web pages that do nothing on the SaaS and are not linked: `/license`, `/license-problem`, `/setup`, `/recover`, `/connect`, `/not-included`. Their APIs answer 404.
13. The monthly reset cron `/api/cron/reset-monthly-counts` answers 200 "nothing to reset". Leave the scheduler alone or remove it later.
14. Every API answer has an extra header `X-SC-Entitlements-Version`.

15. The service-centre settings form no longer shows Tier and WhatsApp (they do nothing for a service centre); it keeps the end date and Tally.
16. A payment for a service centre extends its end date but switches nobody on or off. Nobody is switched on by a payment, on the old build or the new one (the old payment screen only recorded the payment and moved the end date), so a locked centre stays locked after paying. To switch people on, use "Switched-off staff" (J, case 1).
17. A payment of 0 or less, a duration that is not a whole number from 1 to 120 months, or a payment mode that is empty or longer than 40 characters is refused with a message.

Not part of this deploy: the Android change that hides the Transactions tab from firm admins (next store release).

## Part A. Before the day

### A1. Decisions on record

- [ ] Read DECISIONS 2026-12-10 and 2026-12-11 (5 days grace, 30 days read-only, users never switched off by expiry, no automatic re-enabling, Basic employee cap 2). Section 5 is the release note.
- [ ] Founder approves section 5 as the release note: ____________  date: ________

### A2. Facts about the server **[READ ONLY]**

- [ ] `node -v` in the folder the app runs from. Good: 20.19 or newer. Write it in section 3. (The 75 new packages are plain JavaScript; none runs an install script; `canvas` and `bcrypt` are unchanged.)
- [ ] Tools: the next line checks `mongosh`, `mongodump`, `mongorestore`, `node`, `npm`, `git` and prints which are missing. `[tested]`

```
for t in mongosh mongodump mongorestore node npm git; do command -v $t >/dev/null || echo "MISSING: $t"; done; echo "check finished"
```

  Good: only `check finished`. If one is missing: install `mongodb-database-tools` and `mongosh` (MongoDB's own packages) and run the line again, before the day.
- [ ] Replica set (the new master-admin actions, including recording a payment, use transactions; the old build already did, `transportChallan.service.ts:794`). Paste the queries block (A4 below) first, then `sc_load` and:

```
sc_q_replset
```

  Good: `replica set name: rs0` (or your own name). `undefined`: STOP and ask the developer. `[tested]`
- [ ] `git rev-parse HEAD` in `$OLD_DIR`. Expect `71e2670...`. If not, tell the developer before you go on. Write it: ____________
- [ ] Git access from the VPS (read-only, changes nothing). `[tested]`

```
git ls-remote "$REPO_URL" HEAD
```

  Good: one line with a hash. An error or a password prompt: fix the access first (deploy key or login) and ask the developer. Nothing is downloaded yet.

### A3. Storage check **[READ ONLY]** `[not tested here: needs the real file]`

Prints only these storage lines, never keys:

```
grep -nE '^(MINIO_PUBLIC_URL|STORAGE_PUBLIC_URL|STORAGE_USE_SSL|MINIO_USE_SSL|STORAGE_BUCKET|STORAGE_LEGACY_PUBLIC_URLS)=' "$ENV_LIVE"
```

Good:
- `MINIO_PUBLIC_URL` is not listed, or is `https://storage.smarttcare.com` (a trailing `/` or `/smart-care` is fine).
- `STORAGE_PUBLIC_URL`, `STORAGE_USE_SSL`, `STORAGE_BUCKET`, `STORAGE_LEGACY_PUBLIC_URLS` are not listed. (No output at all for those is the good result.)
- `MINIO_USE_SSL` may be listed. Leave it; it keeps its old, inverted meaning.

If not: STOP and send the output (no secrets in it) to the developer.

- [ ] Storage address check done. Founder: ____________  date: ________
- [ ] Optional: the app creates the private export bucket `smart-care-private` itself on the first export. If the storage key cannot create buckets, exports fail until someone creates it as PRIVATE. It does not block the deploy (test E9).

### A4. Read-only questions to the database

Paste this block at the END of `~/smartcare-golive.sh` (so every new terminal has it), then `. ~/smartcare-golive.sh` and `sc_load`. All of it only reads. `[tested]` against a throwaway database with an expired firm, a locked firm, a service centre at risk, a locked service centre, a firm with no tier and a bad date.

```
# Read-only questions to the database. Paste at the END of ~/smartcare-golive.sh. They change nothing.
sc_q_replset() { sc_mongosh 'print("replica set name: " + db.hello().setName)'; }
sc_q_baddate() { sc_mongosh 'const f = db.getSiblingDB(process.env.PROD_DB).firms.find({ subscriptionExpiryDate: { $exists: true, $ne: null }, $expr: { $ne: [{ $type: "$subscriptionExpiryDate" }, "date"] } }, { name: 1, subscriptionExpiryDate: 1 }).toArray(); print(f.length + " firm(s) with a bad expiry date"); f.forEach(x => print("  " + x.name + " -> " + JSON.stringify(x.subscriptionExpiryDate)))'; }
sc_q_exposure() { sc_mongosh '
const d = db.getSiblingDB(process.env.PROD_DB), now = new Date(), n = { risk: 0, locked: 0, scRisk: 0, scLocked: 0 };
const rows = d.firms.find({ subscriptionExpiryDate: { $type: "date", $lt: now } }).sort({ subscriptionExpiryDate: 1 }).toArray();
for (const f of rows) {
  const sc = f.type === "service-center", users = d.users.find({ firmId: f._id }, { name: 1, role: 1, status: 1 }).toArray();
  const off = users.filter(x => x.status !== "active"), on = users.length - off.length;
  if (now <= new Date(f.subscriptionExpiryDate.getTime() + 5 * 864e5)) continue;
  const locked = on === 0;
  n[(sc ? "sc" : "") + (locked ? (sc ? "Locked" : "locked") : (sc ? "Risk" : "risk"))]++;
  print((sc ? "SERVICE CENTRE" : "FIRM") + " | " + f.name + " | expired " + Math.floor((now - f.subscriptionExpiryDate) / 864e5) + " days ago | " + (locked ? "ALREADY LOCKED" : "AT RISK (the OLD build locks it at the next sign-in)") + " | users on=" + on + " off=" + off.length);
  if (!locked && off.length > 0) print("      switched off on purpose? the OLD settings save would switch these on again: " + off.map(x => x.name + " (" + x.role + ")").join(", "));
}
print("SUMMARY: firms at risk=" + n.risk + "  firms already locked=" + n.locked + "  service centres at risk=" + n.scRisk + "  service centres already locked=" + n.scLocked);
'; }
sc_q_notier() { sc_mongosh '
const d = db.getSiblingDB(process.env.PROD_DB), ist = new Date(Date.now() + 5.5 * 36e5);
const monthStart = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 5.5 * 36e5);
const firms = d.firms.find({ type: { $ne: "service-center" }, subscriptionTier: { $nin: ["basic", "advanced"] } }).toArray();
print(firms.length + " firm(s) with no saved plan tier");
for (const f of firms) {
  const emp = d.users.countDocuments({ firmId: f._id, role: "employee", status: { $ne: "rejected" } });
  const req = d.serviceRequests.countDocuments({ firmId: f._id, createdAt: { $gte: monthStart } });
  print("  " + f.name + " | employees=" + emp + (emp > 2 ? "  OVER 2" : "") + " | requests this month=" + req + (req >= 100 ? "  AT OR OVER 100" : ""));
}
'; }
```

**A4a. Bad expiry dates.** `sc_q_baddate`. Good: `0 firm(s) with a bad expiry date`. If it lists firms: the live site is fine (a bad date counts as "no expiry" and is logged, `lifecycle.ts:69`), and the deploy is NOT blocked. Do not edit the data and do NOT save the firm's settings in the old master-admin screen. After the deploy, give the firm a real date in the NEW renewal screen (it never touches users). The usage report in this build does not stop on such a firm: it shows `expiry` empty, puts the stored text in a column `invalidExpiry`, and prints one line "Warning: N firm(s) have an expiry date that is not a real date...". The migration does not record such a firm as switched off. So a bad date blocks neither Part B nor Part G. While such a firm exists, the app log and the output of G1, G3 and G6 show one known line, `[entitlements] error invalid subscriptionExpiryDate value=...; treated as no expiry`. That line is expected: it is NOT a reason to roll back, and the filters in D5, E12 and H leave it out. `[tested with the fix PR code]`

- [ ] Bad dates: none, or listed here: ____________  Founder: ____________

**A4b. Who is exposed to a rollback, and who is locked already.** `sc_q_exposure`. Firms and service centres more than 5 days past expiry:
- `AT RISK` (some users still on): the OLD build locks the whole firm at the next sign-in of any of its users, and the lock stays when you go forward again.
- `ALREADY LOCKED` (all users off): stays locked after the deploy. Nothing in the deploy switches them on. You re-enable them after the deploy (G2).
- The line "switched off on purpose?" appears only for firms more than 5 days past expiry that still have users on, and names the users who are off there. Staff switched off on purpose in other firms are not listed; ask the firm if in doubt. Remember them. The OLD settings save would switch them on again.

Service centres are included here on purpose: the usage report skips them, and the migration does not record them.

- [ ] List read. Firms at risk: ____  service centres at risk: ____  firms already locked: ____  service centres already locked: ____
- [ ] Decision on record: there is no safe change to make before the deploy. Giving a service centre a future date would need the OLD settings save, which switches on every user, including staff you switched off. So the plan is: keep any rollback short (Part J, case 1) and, if you can, avoid a rollback while any `AT RISK` line exists. Founder: ____________

### A5. Client address **[READ ONLY]**

- [ ] `grep -n '^CLIENT_IP_HEADER=' "$ENV_LIVE"`. Good: `CLIENT_IP_HEADER=cf-connecting-ip`, and all traffic really goes through Cloudflare. If missing, or the app port is reachable without Cloudflare: tell the developer. Not a blocker; rate limits then use an address that can be faked or is shared. Write it in section 3.

### A6. Firms with no saved tier **[READ ONLY]** `[tested]`

The old code did not cap a firm whose `subscriptionTier` is missing. The new code treats it as Basic (`templates.ts:67`): 2 employees, 100 requests a month. Run `sc_q_notier`.

Good: `0 firm(s) with no saved plan tier`. If it lists firms, a line ending `OVER 2` or `AT OR OVER 100` is a firm that will notice at once: it cannot add another employee, or new requests are refused once the month's count reaches 100. Existing staff and data are not touched. Decide for each such firm whether it should be Basic or Advanced and set it after the deploy in master admin, Firms, "Plan & access", tab "Plan and features" (an audited action). Do not set it in the OLD screen (it also changes users).

- [ ] No-tier firms: none, or decided: ____________  Founder: ____________

### A7. Cloudflare

- [ ] No rule is needed. Check that none blocks `/api/me/*`, `/api/meta/*`, `/api/health`, `/api/instance` (the smoke test shows it).

## Part B. Rehearsal on a COPY of the data

Goal: run the report, the migration and the compare on a copy, and read the output with a calm head. The app is not started. Never start the app against the copy with the real environment: it would use the real WhatsApp and storage keys.

The copy is a database on the same MongoDB server whose name ends in `_rehearsal` (the tools print the name and make you type it). Another computer is possible, but not covered here.

### B1. The new folder, with the code **[WRITES: a new folder only]**

This is the same folder you use on the day. Doing it now saves time later. `[tested]` on a local copy; the VPS is not tested.

- [ ] Founder OK: ____________  date: ________

```
test ! -e "$NEW_DIR" && git clone "$REPO_URL" "$NEW_DIR"
cd "$NEW_DIR" && git fetch origin && git checkout --detach "$TARGET" && git rev-parse HEAD && sc_target_ok && npm ci --include=dev
```

Good: the folder did not exist (the first line stops if it does), `git rev-parse HEAD` starts with your target id, `OK: ... contains the PR #79 fix.` is printed (a `STOP.` there means the wrong commit), and `npm ci` ends without errors (it needs the same system libraries as today for `canvas`; nothing new is native). If any line fails: stop, nothing live has changed.

### B2. Make the copy **[READ ONLY on production]** `[tested]`

- [ ] Founder OK to read production for the copy: ____________  date: ________

```
sc_load
sc_dump "$HOME/smartcare-rehearsal-$(date +%Y%m%d-%H%M%S).gz"; sc_forget
```

Good: `done dumping ...` for each collection, no error. Then `sc_forget` (removes the temporary file with the address) and `ls -l "$HOME"/smartcare-rehearsal-*.gz` shows a file that is not empty and starts with `-rw-------`.

### B3. Restore into the rehearsal database **[WRITES the rehearsal database only]** `[tested]`

```
sc_restore_copy smartcare_rehearsal "$HOME/smartcare-rehearsal-<the file name>.gz"
sc_counts "$PROD_DB"; sc_counts smartcare_rehearsal
```

Good: the last restore line says `N document(s) restored successfully. 0 document(s) failed to restore.` and the two count lines show the same numbers for `firms`, `users`, `serviceRequests` (a live site may differ by a few new records; a large gap is wrong; restore again, then ask). Only collections of your live database name are restored, into the new name; the helper refuses the live name and any name that does not end in `_rehearsal`.

### B4. Run the tools on the copy

Each tool prints `host=... db=...` and asks you to type the database name. Type `smartcare_rehearsal` only. If you see another name, press Ctrl-C.

```
sc_reports
sc_lic lic:usage-report --db smartcare_rehearsal --out "$REPORTS/rehearsal-before"
sc_lic lic:migrate-r1   --db smartcare_rehearsal --out "$REPORTS/rehearsal-dry-run"
sc_lic lic:migrate-r1   --db smartcare_rehearsal --execute
sc_lic lic:migrate-r1   --db smartcare_rehearsal --execute
sc_lic lic:usage-report --db smartcare_rehearsal --out "$REPORTS/rehearsal-after"
sc_lic lic:usage-report --compare "$REPORTS/rehearsal-before.json" "$REPORTS/rehearsal-after.json" --out "$REPORTS/rehearsal-diff"
```

`[tested]`. What a good result looks like is in Part G (same commands). Note the time the migration takes. Read `rehearsal-before.csv` with the Founder (G2).

### B5. Clean up **[WRITES: drops the rehearsal database only]** `[tested]`

```
sc_drop_scratch smartcare_rehearsal
sc_forget
```

Good: `{ ok: 1, dropped: 'smartcare_rehearsal' }`. The helper refuses any other name. Delete the rehearsal file when you no longer need it.

- [ ] Rehearsal done and read. Founder: ____________  date: ________

## Part C. Deploy day: backup

### C1. Pick the time

- [ ] A quiet hour. Staff told. The only planned break is the restart in D4 (the server itself said ready 93 ms after start in a local production run).

### C2. Backup **[READ ONLY on production]** `[tested]`

- [ ] Founder sign-off to take the backup: ____________  date: ________

```
sc_load
sc_dump "$HOME/smartcare-pre-golive-$(date +%Y%m%d-%H%M%S).gz"
ls -l "$HOME"/smartcare-pre-golive-*.gz
sc_forget
```

- [ ] Good: `done dumping` for every collection, no error, a non-empty file whose mode starts `-rw-------`. `sc_dump` never overwrites: if it says the file exists, you already have that backup; run it again and it makes a new name. If a dump fails: do not deploy. Write the file name: ____________
- [ ] Copy the file off the VPS to `<FOUNDER: OFFSITE>`. Check the size matches on both sides.
- [ ] Storage files (photos, PDFs) are not in this dump. The new build never deletes or renames them, so the dump is enough. If you already snapshot the MinIO disk, take one now too. The Tally database is only read: no backup needed.

### C3. Restore test **[WRITES a scratch database only]** `[tested]`

A backup you have not restored is a hope.

```
sc_restore_copy smartcare_restoretest "$HOME/smartcare-pre-golive-<the file name>.gz"
sc_counts "$PROD_DB"; sc_counts smartcare_restoretest
sc_drop_scratch smartcare_restoretest
sc_forget
```

- [ ] Good: `0 document(s) failed`, and `firms`, `users`, `serviceRequests` match. If not: take a new backup; do not deploy on an untested backup.
- [ ] Founder: backup restored OK ____________  date: ________

### C4. Notes

- [ ] The commit running now: ____________ (expected `71e2670`). The old folder `$OLD_DIR` is kept and will NOT be deleted.
- [ ] Open `https://smarttcare.com/` and sign in once, so you know what normal looks like. (The old build has no `/api/health`.)

## Part D. Deploy in shadow mode **[WRITES TO PRODUCTION]**

- [ ] Founder sign-off to deploy: ____________  date: ________

### D1. Environment file for the NEW folder

The new folder gets its OWN copy. You edit the copy, never the live file, so the rollback claim stays true. Copy it (mode 600, never print it), add four lines if they are absent, then check the copy.

```
if [ "$ENV_NEW" = "$ENV_LIVE" ]; then echo "SAME FILE. Read the note below before you go on."; else ( umask 077; cp -n "$ENV_LIVE" "$ENV_NEW" ) && ls -l "$ENV_NEW"; fi
```

Good: one line starting `-rw-------`. Then add the four lines, only if none is there yet (if the command prints lines, edit those by hand with `nano "$ENV_NEW"` so that they say exactly the values below):

```
[ -f "$ENV_NEW" ] && { grep -nE '^(SMARTCARE_EDITION|LIMITS_ENFORCEMENT|ENTITLEMENTS_ENFORCEMENT|BUSINESS_TIMEZONE)=' "$ENV_NEW" || printf '\nSMARTCARE_EDITION=saas\nLIMITS_ENFORCEMENT=on\nENTITLEMENTS_ENFORCEMENT=shadow\nBUSINESS_TIMEZONE=Asia/Kolkata\n' >> "$ENV_NEW"; }
```

Check the copy. The first command must print exactly the four lines; the second must print NOTHING (good: no output):

```
grep -nE '^(SMARTCARE_EDITION|LIMITS_ENFORCEMENT|ENTITLEMENTS_ENFORCEMENT|BUSINESS_TIMEZONE)=' "$ENV_NEW"
grep -oE '^(STORAGE_USE_SSL|STORAGE_PUBLIC_URL|LICENSE_SIGNING_KEY|LICENSE_SIGNING_KEY_FILE|LICENSE_SIGNING_KID|SMARTCARE_INSTANCE_CERT|SMARTCARE_LICENSE_FILE|SETTINGS_ENCRYPTION_KEY)=' "$ENV_NEW" | tr -d '='
```

`[tested]` on a fake file. If the second command prints a name, remove that line from the COPY unless the developer told you to keep it. The live file is not touched.

**If both folders read ONE shared file** (outside the folders): write the SAME path in `ENV_LIVE` and `ENV_NEW` in the helper file. You must edit that file, so keep a copy first, `( umask 077; cp -p "$ENV_LIVE" "$ENV_LIVE.before-golive" )`, and add the four lines to it. This is safe for a rollback: the old build does not read any of these four variables (checked at 5b961a6). Do the edit only now, in D1, not earlier. For rollback, nothing needs undoing. After the switch, every later change of an environment variable (Parts I and J) goes to `ENV_NEW` through `sc_setenv`, in both setups: with your own copy the running build reads the copy, not the old file.

`/api/health` may show the version `0.1.0` or `unknown` (it comes from the package version when started through npm, and from `SMARTCARE_APP_VERSION` otherwise). It is not a commit id. To know what runs, use `git rev-parse HEAD` in the folder.

- [ ] Good: four lines present in the copy; the second command printed nothing. Founder: ____________

### D1b. Settings made outside the file (look BEFORE the switch)

A value set in the process environment beats the `.env` file: a value exported in a terminal, stored by pm2, written as `Environment=` in a systemd unit, or listed under `environment:` in Docker. If `ENTITLEMENTS_ENFORCEMENT` or `LIMITS_ENFORCEMENT` is set there, then Part I and the emergency switch-off (J, case 5) would change the file and do nothing, and `sc_effective` alone would not show it. Look now, so you find it early:

```
sc_pm_check
```

Good: a last line `ok: no override found by this check`. `NOT FULLY CHECKED: ...` (exit code 2) is NOT a clean result: it lists what could not be looked at, and you must read that tool's settings yourself. A line starting `WARNING:` or `OVERRIDE FOUND` means a problem. It looks in this terminal, in pm2 (`pm2 jlist`, only the two names), in systemd (`systemctl cat`, and the `EnvironmentFile=` files), in Docker (`docker inspect`, only the two names), and, on Linux, in what the process listening on `APP_PORT` was started with (`/proc/<pid>/environ`). Only the two names are printed, never other values. `[tested]` on this Mac: the terminal check, the filtering of pm2, systemd and Docker output (with stand-in commands), and the process comparison against a stand-in `/proc` folder. `[not tested]`: real pm2, systemd, Docker, and the real `/proc` on a Linux server. Treat "ok: no override found" as likely, not as proof. To tell which tool runs your app: `pm2 ls`, `systemctl status <unit>`, or `docker ps` (the one that lists your app).

How to read the process lines (Linux): `/proc/<pid>/environ` is what the process was started with. Values that Next.js loads from the `.env` file are set later inside the process and do not appear there (the start command runs in one process, no child, in the Next.js version used here). So `ok: the app was started without X (its value comes from the file)` is the normal good answer. `ok: ... the same value as the file` cannot tell the two sources apart, which is harmless. A line starting `WARNING:` means the process started with a value that differs from the file: an override, or a process started before you edited the file.

If an override is found, remove it AT ITS SOURCE, then run `sc_pm_check` again:
- This terminal: `unset ENTITLEMENTS_ENFORCEMENT LIMITS_ENFORCEMENT`. The running app keeps its old value until `sc_restart`. Also `grep -n ENFORCEMENT ~/.bashrc ~/.profile ~/.bash_profile 2>/dev/null` and remove such lines.
- pm2: delete the two names from the `env:` block of your ecosystem file. `unset` is NOT enough, and `pm2 restart --update-env` does not remove a stored name (it would even store one from your terminal). Do: `pm2 delete <name>`, then `pm2 start <your ecosystem file>`, then `pm2 save`.
- systemd: delete the `Environment=` lines (`sudo systemctl edit --full <unit>`), and delete the names from any `EnvironmentFile=` the check printed (unless that file is your `ENV_NEW`). Then `sudo systemctl daemon-reload` and `sc_restart`.
- Docker: delete them from `environment:` or the `env_file:` in your compose file, then `docker compose up -d --force-recreate`.
- If you cannot remove it: do not rely on `sc_setenv`. Ask the developer to change the value at that source.

- [ ] No override, or removed. Founder: ____________

### D2. Build in the new folder `[build tested locally, and on the VPS with dummy settings; not tested with the production environment file]`

The environment copy is now in place (the build needs the database address and so on). `npm ci` was done in B1; run it again if the folder is new today.

```
cd "$NEW_DIR" && git rev-parse HEAD && sc_target_ok && npm run build:saas && npm run check:edition-build -- saas
```

Good:
- `git rev-parse HEAD` starts with your target id and `OK: ... contains the PR #79 fix.` is printed.
- The build ends with the route list and `ƒ Proxy (Middleware)` (18 seconds on a development Mac; the VPS will differ).
- `check:edition-build` prints five `ok:` lines and no `FAIL`. It proves the build is the SaaS build.

If any step fails: stop. Nothing live has changed. Send the error text.

### D3. Last look before the switch

- [ ] Backup done and restored (C). Old folder kept. Environment copy checked (D1). Build checked (D2).
- [ ] Founder: go: ____________  time: ________

### D4. Switch **[WRITES TO PRODUCTION]**

```
sc_deploy
```

(`sc_deploy` runs your `<FOUNDER: DEPLOY_COMMAND>` from section 3. `[not tested]`: I do not know your setup.)

### D5. First minute `[tested locally in production mode; the live site is not tested]`

- [ ] First prove the log command works: `sc_logs | tail -5`. Good: normal lines (for example `Ready in ...ms`). If it prints nothing or an error, fix the log command before you rely on any filter below.
- [ ] Then: `sc_logs | grep -nE 'Error|\[entitlements\] error|\[migrations\]' | grep -v 'invalid subscriptionExpiryDate'`. Good: no output (there are no migrations on the SaaS). The line `invalid subscriptionExpiryDate` is the known bad-date line from A4a, left out on purpose.
- [ ] `curl -s https://smarttcare.com/api/health` Good: `{"ok":true,...,"edition":"saas","db":"ok","storage":"ok","license":"n/a"}`.
  - `"edition":"single-firm"` or `"license":"problem"`: WRONG BUILD. Roll back now (Part J, case 1).
  - `"storage":"down"`: storage settings wrong. Check A3 and the log. Not fixed in 10 minutes: roll back.
  - `"db":"down"`: check the address in `$ENV_NEW` (the file the new build reads), then roll back.
- [ ] Founder: new build is live: ____________  time: ________

## Part E. Smoke test **[READ ONLY unless marked]**

In order. Use a test firm for anything that creates data. About 20 minutes. The SHORT test (day checklist) is E1, E2, E4, E5, E7, E12.

- [ ] E1. Load `https://smarttcare.com/`. Sign in as master admin. Good: the dashboard with tabs Plans, Limit alerts, Audit log, Licenses. A login error: read the log, then roll back.
- [ ] E2. Sign in as a firm admin and as an employee. Good: normal dashboards, plus "My plan" for the firm admin.
- [ ] E3. As a firm admin open `https://smarttcare.com/api/me/entitlements`. Good: a block of JSON. `Internal server error`: roll back. A login error: sign in again.
- [ ] E4. Open an existing service request, one with an older photo and one with an older PDF link. Good: all open.
- [ ] E5. **[WRITES, test firm only]** Upload a photo to a service request. Good: the link starts `https://storage.smarttcare.com/smart-care/` and opens. Anything else: the storage setting is wrong; roll back and fix A3.
- [ ] E6. **[WRITES, test firm only]** Generate an RMA slip PDF. Good: it opens; link as in E5.
- [ ] E7. WhatsApp inbox (the #74 and #78 check): master admin, tab WhatsApp, open a conversation where a customer sent a document (or send your business number a PDF). Good: a **Download** link; clicking it downloads and does NOT open in the tab. Images show in the page. Audio shows a player. If a customer file ever opens inside the browser: STOP and roll back, it is a security fault.
- [ ] E8. Master admin, Firms tab. Good: the list opens and each firm shows a plan name. Open one ("Plan & access"): the tab "Plan and features" shows Legacy. Change nothing. (First time the Plans tab opens, the five built-in plans are stored: a small harmless write.)
- [ ] E9. Optional **[WRITES, test firm only]**: as the test firm's admin create a data export. Good: it completes and the log shows `[export] the export bucket "smart-care-private" is private`. A storage error: ask whoever runs MinIO to create `smart-care-private` as private (how to check: `LIC-R2.md`, "Private export bucket (SaaS)"). Does not block go-live.
- [ ] E10. Phone with the store app already installed: sign in with a test account and open the job list. Good: as before. (Android and iPhone if you can.)
- [ ] E11. `/register` and `/track` open as before.
- [ ] E12. Log check. First the positive control: `sc_logs | tail -3` shows normal lines. Then `sc_logs | grep -nE '\[entitlements\] error|\[entitlements\] unmapped' | grep -v 'invalid subscriptionExpiryDate'`. Good: no output (the known bad-date line of A4a is left out). `[storage] MINIO_USE_SSL is deprecated...` once is expected if production sets `MINIO_USE_SSL`. `[entitlements] would-deny` lines are what the 7-day review (Part H) is for.
- [ ] E13. Service centre: sign in as a service-centre test account, open its request list and one request. Good: works as before. If it does not: roll back (case 1).
- [ ] E14. **[WRITES, test service centre only]** Skip this step if there is no TEST service centre; never use a real customer. Master admin, tab Service Centers, the test centre, button "Subscription", then Payments: record a small payment (for example 1 month, mode cash). Good: the success screen appears (no error), and the centre's payment History shows it ONCE. A payment cannot be removed in the app; leave it as a test payment, and write down its date and the centre's name so it is not mistaken for a real one: ____________ . An error, or two entries: roll back (case 1) and send the log lines.

If E1 to E8 fails and you cannot see why within 10 minutes: roll back (Part J) and send the log lines.

- [ ] Smoke test passed. Founder: ____________  date: ________

## Part F. Save the support contact **[WRITES TO PRODUCTION]**

- [ ] Founder sign-off: ____________  date: ________
- [ ] Master admin, tab Plans, card "Support contact shown to firms". Enter company name, email, phone. Save. Good: it shows saved. Blocked or read-only firms now see it. (Audited: see the Audit log tab.)

## Part G. Usage report, migration, compare

Run from anywhere: `sc_lic` changes into the new folder itself. Start with `sc_load` and `sc_reports`. Each tool prints `host=... db=...` and asks you to type the database name; type exactly the name printed. Wrong host or database: type nothing, press Ctrl-C. Over SSH you have a terminal; do not use `--yes`. After each tool, `echo "exit code: $?"`.

### G1. Usage report, before **[READ ONLY]** `[tested]`

- [ ] Founder sign-off: ____________  date: ________

```
sc_reports
sc_lic lic:usage-report --db "$PROD_DB" --out "$REPORTS/usage-before"
```

Good: `N firms, M service-center organisations skipped. Read only: nothing was written.` and two files `usage-before.json` and `.csv` in `$REPORTS`. `N` plus `M` equals the firm count in the Firms tab. A firm with a bad expiry date is shown with `invalidExpiry` filled and one `Warning: ...` line is printed; that is expected, not an error. A report made by the older script compares cleanly with this one.
`Refusing to run: Confirmation needed`: you are not in a terminal; open a normal SSH session. Send the CSV to yourself; do not commit or share it.

### G2. Read the report with the Founder

Open `usage-before.csv`; each row is a firm.
- `oldAccessState` against `newAccessState`: `blocked` then `readOnly` is a firm that was locked and now gets read-only days. Its users stay switched off. Decide whom to re-enable when it renews.
- `inactiveUsersWhileExpired`: users the old rule switched off. Together with the "ALREADY LOCKED" lines of A4b this is your re-enable list. Service centres are not in this report (A4b has them).
- `monthlyRequestsDifference` not 0: the old counter was wrong for that firm; positive means it may have been blocked by a stale counter and can work now.
- `storageAccountedBytes` 0 is normal: the storage register starts empty.

How to re-enable a firm's users after the deploy: master admin, Firms, the firm, renewal dialog. The dialog needs an end date too: enter the firm's new end date. Tick only the people who should work again, then save. For a service centre use "Switched-off staff" (J, case 1).

- [ ] Report read; each surprise understood. Founder: ____________  date: ________

### G3. Migration dry run **[READ ONLY]** `[tested]`

- [ ] Founder sign-off for the dry run: ____________  date: ________

```
sc_lic lic:migrate-r1 --db "$PROD_DB" --out "$REPORTS/migrate-dry-run"
```

The default is a dry run and writes nothing. Good: `Mode: dry run (no writes)`, the totals, then `Dry run: nothing was written. Add --execute to apply.` Check:
- `firmsSeen` equals the firms that are not service centres; `serviceCentersSkipped` equals the service-centre count.
- `entitlementsWritten` equals `firmsSeen`; `alreadyMigrated` is 0 the first time.
- `templatesCreated` lists five plans: `legacy-basic`, `legacy-advanced`, `basic`, `pro`, `enterprise` (empty if you already opened the Plans tab; that is fine).
- `deactivationsRecorded` equals the number of firms (not service centres) that the old rule locked, all users off.
- `countersSeeded` equals `firmsSeen`.

Anything else: stop and ask. Nothing was written. (If A4a listed a bad-date firm, a line `[entitlements] error invalid subscriptionExpiryDate ...` is printed here too: known, ignore it.)

### G4. Migration, execute **[WRITES TO PRODUCTION]** `[tested]`

What it writes: five plan documents (`planTemplates`); on each firm without one, a plan and entitlements block; one counter per firm for this month (`usageCounters`); a note on firms whose users the old rule switched off; one audit entry per changed firm (`entitlementAudit`). It never writes to `users`. A second run changes nothing. It was not timed on real data; use the rehearsal time.

- [ ] Backup from Part C is the latest and tested. Dry run reviewed.
- [ ] **Founder sign-off to EXECUTE: ____________  date: ________**

```
sc_lic lic:migrate-r1 --db "$PROD_DB" --execute
echo "exit code: $?"
```

Good: `Mode: EXECUTE (writes)`, the same totals as the dry run, `entitlementsWritten` equal to `firmsSeen`, exit code 0. If it stops half way: run it again; it skips what is done. If it keeps failing: stop and send the text.

### G5. Run it a second time **[WRITES: nothing expected]** `[tested]`

```
sc_lic lic:migrate-r1 --db "$PROD_DB" --execute
```

Good: `entitlementsWritten` 0, `countersSeeded` 0, `deactivationsRecorded` 0, `auditEntries` 0, `alreadyMigrated` equal to `firmsSeen`. (After a rollback and going forward again, `deactivationsRecorded` is NOT 0 for firms the old build locked meanwhile; that is the point, Part J.)

### G6. Usage report, after, and compare **[READ ONLY]** `[tested]`

```
sc_lic lic:usage-report --db "$PROD_DB" --out "$REPORTS/usage-after"
sc_lic lic:usage-report --compare "$REPORTS/usage-before.json" "$REPORTS/usage-after.json" --out "$REPORTS/usage-diff"
echo "exit code: $?"
```

Good: `Firms: N -> N. Added 0, removed 0, changed 0.` and exit code 0. The migration changes no report column except `migrated`, which the compare ignores.

The site is live, so staff may add employees or requests between the two reports. That shows in `employees`, `usersTotal`, `monthlyRequestsActual` and gives exit code 1. That is fine if small and only in those columns. Run G1 and G6 close together.

The known bad-date line of A4a may appear here too. Stop and consider Part J, case 3, if any firm differs in `templateKey`, `modulesOn`, `newAccessState`, `oldAccessState`, `tier` or `expiry`.

- [ ] Compare read. Founder: ____________  date: ________

## Part H. 7-day review in shadow mode

- [ ] Founder sign-off to start the window: ____________  date: ________  (ends: ________)

In shadow mode the new module rules only write log lines and refuse nothing. Once a day (the app writes these lines to the error stream, so the log command must end in `2>&1`, section 3):

```
sc_logs | tail -3
sc_logs | grep -F "[entitlements] would-deny"
sc_logs | grep -F "[entitlements] would-skip"
sc_logs | grep -F "[entitlements] error" | grep -v "invalid subscriptionExpiryDate"
sc_logs | grep -F "[entitlements] unmapped route"
```

First line: the positive control. Normal lines must appear, or the filters below prove nothing. `[tested]` for the stream behaviour (a warning is missed without `2>&1` and found with it); the live log is `[not tested]`. Log strings: `lib/entitlements/guard.ts:92`, `firm-checks.ts:68,84`, `fail-open.ts:6`, `lib/handlers/api-handler.ts:148`.

What counts as unexpected:
- Any `would-deny` with `role=` a firm role (`firmAdmin`, `employee`, `engineer`, `branchManager`) for a firm on a Legacy plan. Every module is on for Legacy firms, so this is a surprise.
- Any `would-deny` with `role=service-center`, for example `FEATURE_DISABLED` where a service centre calls a route meant for firm admins (QA saw this). In shadow nothing is refused, but with enforcement on it WOULD be refused. Every one must be explained by the developer before Part I. A service centre's admin appears as `role=firmAdmin`, so also match every `firm=` id against the service-centre list from A4b (`sc_q_exposure` lists them only when expired; ask the developer for the full list if needed); a firm id that is a service centre counts as a service-centre line.
- A line `[entitlements] error invalid subscriptionExpiryDate ...` is the known bad-date line (A4a): ignore it. Any other `error where=` (the check failed and the request was allowed anyway) and any `unmapped route` (an API route missing from the module table).
- `would-skip` lines are things enforcement would skip silently (a WhatsApp message or a PDF action). Send the first ones; expect few.

What to send, and how: save each day's lines to a file and send the file to the developer (they hold firm ids, routes and roles, no passwords or phone numbers):

```
( umask 077; sc_logs | grep -F "[entitlements]" > "$REPORTS/shadow-day-1.txt" ); wc -l "$REPORTS/shadow-day-1.txt"
```

Copy it to your Mac with `scp` (or paste the lines into your message) together with the day, the count per kind, and any support message that day. If a fix needs a redeploy, the 7 days start again.

| Day | Date | would-deny unexpected | would-skip unexpected | error / unmapped | Sent to developer (yes/no) |
|---|---|---|---|---|---|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |
| 4 | | | | | |
| 5 | | | | | |
| 6 | | | | | |
| 7 | | | | | |

Also during the week: messages from firms about "read-only", "plan limit" or "contact your provider". Those come from section 5, not from shadow mode.

## Part I. Turn module enforcement on **[WRITES TO PRODUCTION]**

- [ ] Seven clean days, every service-centre line explained. Founder sign-off to enforce: ____________  date: ________

1. `sc_setenv ENTITLEMENTS_ENFORCEMENT on`. It edits the file the NEW build reads (`ENV_NEW`, not the old live file) and shows the line. Leave `LIMITS_ENFORCEMENT=on`.
2. `sc_restart` (the variable is read when the process starts), then `sc_effective`. Good: `the app code reads this FILE as: modules on, limits and expiry on`, no line starting `WARNING:`, and `sc_logs | tail -3` ends with a NEW `Ready in` line. If `sc_effective` stops with `STOP`, or shows an override, go to D1b first.
3. **Check what the running app does (the file is not proof).** Master admin, Firms, your TEST firm (on "Legacy (Basic)"), button "Plan & access", tab "Plan and features": switch ONE module off (for example "Installation"), then "Review and save" and "Confirm and save". Wait 60 seconds. Sign in as that test firm's admin in a private window: the tab "Installation" must be gone, and the address `/dashboard?tab=installation` must show "Installation is not in your plan". If the tab is still there, enforcement is NOT in effect: go back to `shadow` (J, case 2) and tell the developer. Then put the test firm back: "Plan & access", "Reset to template", "Review and save", "Confirm and save" (case 4).
4. Repeat E1 to E4, E7 and E13. Watch the log and support messages for the first day.

Good: nothing changes for Legacy firms (every module is on). Enforcement only shows where a module has been switched off for a firm in "Plan and features"; today the Basic, Pro and Enterprise templates are drafts with every module on and no limits, so moving a firm to them changes nothing. When the checks are done, run `sc_forget_env` (it deletes the copies of the environment file that `sc_setenv` made; they hold secrets). Bad: a customer sees a blocked screen they should not: set it back to `shadow`, `sc_restart` (J, case 2).

## Part J. Rollback: cheapest first

The new data: new fields on `firms` (`plan`, `entitlements`, `legacyExpiryDeactivation`), new collections (`planTemplates`, `usageCounters`, `entitlementAudit`, `limitLocks`, `fileObjects`, `rateLimits` entries, `systemSettings` provider record), and new object folders in storage. The old build ignores all of it. Nothing in it is needed to run the old build.

### Case 1. The new build is wrong (any time after D4): put the old build back

- [ ] `sc_previous`. The old folder's environment file is unchanged and is used as it is.
- [ ] Good: the site opens and you can sign in. Do not look for `/api/health`: the old build has none. Nothing in the database needs undoing.

**The trap.** The OLD build, at sign-in, checks the firm: if it is more than 5 days past its expiry, it switches ALL the firm's users to inactive, marks the firm inactive, and refuses the login (`lib/services/login.service.ts:52-80` at 5b961a6). This applies to service centres too: they are rows in `firms` with `type: "service-center"`, and they have users with a `firmId`. The lock stays in the database. Going forward again does not undo it.

**Who is exposed.** The list from A4b (run it again right before the deploy, `sc_q_exposure`): every `AT RISK` firm and service centre. A firm in the new read-only days is exposed at once. A firm that passes day 5 while the old build runs is exposed from then on. Nothing happens until someone of that firm signs in on the old build, so keep the stay short, and tell those firms not to sign in.

**The way back, after you are on the new build again:**
1. `sc_lic lic:migrate-r1 --db "$PROD_DB" --execute` (with the usual type-the-name step). It records, for each firm that has no record yet, the users who are off (`deactivationsRecorded`). It never changes users. A firm that already had a record keeps its OLD list; users that were added since, or only locked now, may be missing from it. The renewal dialog refuses people who are not on the list ("400"): the developer must add them. This can happen when a firm that was already recorded is locked again.
2. Master admin, Firms, the firm, renewal dialog: the dialog also needs an end date, so enter the firm's real new end date (or its current one if it is still in the future); tick only the people who should work again, save. Use the A4b "switched off on purpose?" list so you do not tick them.
3. **Service centres:** the migration skips them and the renewal dialog says "Firm not found" for them, so they have their own way (PR #79). Master admin, tab "Service Centers", button "Switched-off staff" on the card; tick only the people who should work again; "Switch on N people". It lists ALL switched-off staff of the centre, including those switched off on purpose (use the A4b list). It changes no plan or end date and needs no G4 run first.

**WARNING: the OLD settings save.** Do not use the old master-admin "Manage, Settings" save on the old build to "fix" a lock. It sets ALL users of the firm to the new status (`updateFirmSubscriptionDetails`, `firm.service.ts:204` at 5b961a6): all on if the new end date is in the future, so staff you switched off on purpose come back, and all off if it is in the past. The old Payments screen is harmless for users (`transactions/route.ts` at 5b961a6 only inserts the payment and updates the firm), but it also does not unlock anyone. Wait for the new build, and use the new dialog, where you tick people yourself.

Other things that differ on the old build:
- Plan, module and limit changes made in the new screens are ignored (all modules on; the firm's tier decides).
- The old build does not reset the monthly counter by itself; the monthly cron does (T-105). The new build keeps the stored counter current, so it is correct at rollback and then drifts at month end if nothing resets it.
- A payment recorded on the new build is an ordinary `transactions` record (same fields as before; the payment mode is plain text), so the old build lists it in History and shows it correctly. It also moved the end date, which the old build keeps. A payment does not change users on either build.
- Files uploaded while the new build ran are in `<type>/<firmId>/` folders. The old build opens them by their stored link, so they keep working.

### Case 2. Module gating refuses something it should not (after Part I)

`sc_setenv ENTITLEMENTS_ENFORCEMENT off` (or `shadow` to keep logging), `sc_restart`, `sc_effective`. Good: `modules off` (or `shadow`) with no line starting `WARNING:`, and a new `Ready in` line in `sc_logs | tail -3`. Limits and expiry keep working. If `sc_effective` stops or warns about an override, the change is NOT in effect: follow D1b. `sc_effective` shows the file, not the running app; the check on screen is Part I, step 3 (the switched-off module's tab is back). When it is checked, run `sc_forget_env`. This is for the NEW build; the old build ignores these variables.

### Case 3. The migration did something wrong (G4)

You do not need to undo it: the new build works with or without it (lazy Legacy defaults). To go back to the exact data before it, only with the developer, because a restore removes every record written since the backup (new service requests, uploads recorded, and so on). Use the backup file from Part C. Do it in this order `[tested]` on a throwaway database:

```
sc_load && sc_rollback_data "$HOME/smartcare-pre-golive-<the file name>.gz"
```

`sc_rollback_data` does these steps in this order and stops at the first one that fails, so a restore can never start without a good safety copy:
1. `sc_stop`: nobody may write while you restore.
2. `sc_dump` of what is there now (the safety copy, kept in your home folder). If it fails, nothing was changed: the app is started again and the restore is not run.
3. `sc_restore_live` makes you type the live database name, then restores ONLY the collections in the file into the live database, replacing them (`--drop`). Other databases are not touched. A wrong typed name does nothing and the app is started again.
4. If the restore finished: `sc_restart`, then `sc_forget` (deletes the temporary file with the address). Check E1.
5. If the restore itself stopped half-way: some live collections may ALREADY BE GONE (the restore replaces them one by one). The app is left DOWN on purpose, and the site stays down until the developer restores from the safety copy. Do not start the app. Do NOT run `sc_rollback_data` again: it refuses while the note `~/.smartcare-restore-failed` exists. Send the screen to the developer. After the developer has restored the data from the safety copy: `rm ~/.smartcare-restore-failed`, `sc_restart`, check E1.

The safety copy is named with the second (`smartcare-before-restore-YYYYMMDD-HHMMSS.gz`), and a file that exists is never overwritten.

Result: the plan fields are gone from every firm; the new collections stay behind and are harmless; do not drop them. This is a last resort. Founder decision: ____________

### Case 4. One firm has the wrong plan or settings

Master admin, Firms, "Plan & access", tab "Plan and features": press "Reset to template" (or choose "Legacy (Basic)" or "Legacy (Advanced)" with the overrides cleared), then "Review and save" and "Confirm and save". One audited action per firm (`components/master-admin/firm-plan-panel.tsx:171`). `[not tested]` (needs a running app and a master admin session).

### Case 5. Emergency: everything new must stop without a redeploy

`sc_setenv ENTITLEMENTS_ENFORCEMENT off`, `sc_setenv LIMITS_ENFORCEMENT off`, `sc_restart`, `sc_effective`. Good: `modules off, limits and expiry off`, no line starting `WARNING:`, and a new `Ready in` line. If `sc_effective` stops or warns, nothing is in effect: follow D1b (a value set outside the file beats the file). This also removes today's limits (Basic employee cap, request cap) and the expiry lockout; use it only in an emergency.

**Then check on screen, because the file is not proof.** Use a TEST firm on "Legacy (Basic)" that already has 2 employees. With limits ON you see a red banner "Limit reached. You have reached your limit of 2 employees" and a greyed "Add Employee" button. With limits OFF, after `sc_restart` and a page reload: no banner, the button is active, and a third test employee gives "Employee Created". If the banner is still there, stop and ask the developer: the emergency switch is not working.

Afterwards: remove that test employee through the app, then `sc_setenv LIMITS_ENFORCEMENT on`, `sc_restart`, `sc_effective`, reload the page (the banner must be back), then `sc_forget_env` (`lib/entitlements/config.ts:44-47`).

## Part K. Later; none of it blocks this deploy

- License key ceremony (T-186). Do NOT set `LICENSE_SIGNING_KEY*` now. The trusted public-key list in the code is empty (`lib/license/trusted-keys.ts:12`), so the issuer answers `SIGNING_KEY_MISSING` even with a key. It needs a code change and a new build (Appendix 2).
- First lifetime sale needs the ceremony first. Closing MongoDB's public port and rotating the leaked secrets must be re-raised before then (DECISIONS 2026-12-11).
- Moving storage from MinIO to Silo: `SAAS-STORAGE-MIGRATION.md`. Not approved.
- Closing port 27017 of production MongoDB; rotating the leaked secrets: deferred by you.
- New store app release (connects to company servers): separate; the SaaS does not need it.
- Removing the monthly cron scheduler: optional.
- Cleaning the empty `pnpm-lock.yaml`: developer task.

## Appendix 1. The store apps already installed

Not run against the new server. From the code:
- The old app sends no new header. A Bearer-token request counts as a mobile request (`lib/handlers/api-handler.ts`, `mobileClient`), and the mobile module is on for every Legacy firm.
- The login answer only gains fields (`entitlements`, and `mustChangePassword` when set); older fields are unchanged (`app/api/auth/login/route.ts`).
- No API route was removed or renamed between `71e2670` and the target `92101a1` (`git diff --name-status`: only additions and edits under `app/api`).
- Read-only and blocked answers use plain neutral text; a firm in grace or read-only gets `isGracePeriod` at login, so the old app shows its grace banner.
- Check it yourself in E10. A real difference an older app may show: a firm in the 30 read-only days gets "read-only" refusals when it tries to change things.

## Appendix 2. The license issuer on the SaaS

Without a signing key AND a matching public key in the code (`lib/license/trusted-keys.ts:12` is empty), "issue", "revoke" and recovery answer `503 SIGNING_KEY_MISSING` (`licenseIssuer.service.ts:72-78`); "preview" works. It writes nothing at start and nothing live depends on it (`/api/health` says `"license":"n/a"`). The key ceremony (T-186) is a separate release and does not block this deploy.

## Appendix 3. Environment variables

"build" = fixed when you run the build. "run" = read when the process starts (restart after a change).

| Variable | New or changed? | Default if unset | Must the SaaS set it? | When read |
|---|---|---|---|---|
| `SMARTCARE_EDITION` | new | `saas` | Set `saas` anyway (D1). Only `saas` or `single-firm` are accepted; anything else stops the build (`next.config.mjs:5-9`). | build (`npm run build:saas` also forces it) |
| `LIMITS_ENFORCEMENT` | new | `on` | Set `on`. Values `on`/`shadow`/`off`; unknown means `on` (`lib/entitlements/config.ts:37-41`). | run |
| `ENTITLEMENTS_ENFORCEMENT` | new | `shadow` | Set `shadow` now, `on` in Part I. Unknown means `shadow` (`config.ts:26-30`). | run |
| `BUSINESS_TIMEZONE` | new | `Asia/Kolkata` | Set it anyway. A wrong name is logged and falls back (`lifecycle.ts:30-45`). | run |
| `STORAGE_PUBLIC_URL` | new | `MINIO_PUBLIC_URL`, then `https://storage.smarttcare.com` | Leave UNSET. | run |
| `MINIO_PUBLIC_URL` | meaning widened (now also for uploads) | `https://storage.smarttcare.com` | Unset, or exactly that value (A3). | run |
| `STORAGE_USE_SSL` | new | off | Leave UNSET (A3). | run |
| `MINIO_USE_SSL` | deprecated, still read | off | Keep what production has. Honoured only while `STORAGE_USE_SSL` is unset, with the old inverted meaning (`false` means SSL on). One log line `[storage] MINIO_USE_SSL is deprecated...` is expected (`lib/storage/config.ts:61-71`). | run |
| `STORAGE_BUCKET` | new | `smart-care` | Leave unset. | run |
| `STORAGE_PRIVATE_BUCKET` | new | `smart-care-private` | No. Created on the first export if missing (`lib/services/dataExport.service.ts:66`). | run |
| `STORAGE_LEGACY_PUBLIC_URLS` | new | none | No. The SaaS already accepts `https://storage.smarttcare.com` as an old link base. | run |
| `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` | unchanged; a missing key no longer stops the app at start, it fails the upload (`lib/storage/client.ts`) | as before | Keep. | run |
| `CLIENT_IP_HEADER` | code unchanged, but two new public routes depend on it | none | Yes in practice: behind Cloudflare `cf-connecting-ip`. Without it the app falls back to `x-real-ip` or the last `x-forwarded-for`, safe only if your proxy overwrites them. With no address at all every visitor shares one rate-limit bucket and the log says `[instance] the client address is unknown`. | run |
| `CRON_SECRET` | unchanged | none | Keep. | run |
| `JWT_SECRET_KEY`, `MONGODB_URI`, `MONGODB_DB`, `MONGODB_TALLY_*`, `WHATSAPP_*`, `CHATMITRA_*`, `SERIAL_ANCHOR_MODE`, `TALLY_*` | unchanged | as before | Keep. Missing Tally settings no longer stop the app; only Tally screens say "setup needed". | run |
| `LICENSE_SIGNING_KEY`, `LICENSE_SIGNING_KEY_FILE`, `LICENSE_SIGNING_KID`, `SMARTCARE_INSTANCE_CERT` | new, license issuer | none | **No. Do NOT set them now** (Appendix 2). | run |
| `SMTP_*`, `SETTINGS_ENCRYPTION_KEY`, `APP_PUBLIC_URL`, `TRUSTED_HOST_HEADER`, `SMARTCARE_LICENSE_FILE`, `SETUP_CODE_FILE`, `REVOCATION_URL`, `FOUNDER_HOSTED`, `EXPORT_*`, `SMARTCARE_APP_VERSION`, `SMARTCARE_FEATURE_LINE*` | new | none | No. Single-firm settings. The SaaS sends sign-in codes by WhatsApp only (`lib/auth-channels.ts:78-80`). `EXPORT_MAX_PER_DAY` (3) and `EXPORT_ZIP_MAX_BYTES` (3 GB) have defaults. | run |

`/api/health` reports `version` from `SMARTCARE_APP_VERSION`, else the package version when started through npm (`0.1.0`, the same for every commit), else `unknown` (`lib/version.ts:16`). Do not use it to tell builds apart.

## Appendix 4. Facts behind this runbook (for the developer)

| Statement | Where |
|---|---|
| Boot hook does nothing on SaaS; migrations only in single-firm | `instrumentation.ts:10`; `lib/migrations/index.ts`; `proxy.ts:14` |
| Edition: unset is SaaS; bad value stops the build; inlined at build | `next.config.mjs:5-9,25`; `lib/edition.ts:9,16` |
| Switches read on each call; unknown means default | `lib/entitlements/config.ts:26-47` |
| Lifecycle: grace 5, read-only 30; bad date means active and is logged | `templates.ts:13`; `lifecycle.ts:60-82` (bad date `:69`) |
| No tier means Basic | `lib/entitlements/templates.ts:67` (`legacyKeyFor`); old: employee cap only for `basic`/`advanced` at `lib/services/employee.service.ts:35-41` at 5b961a6 |
| Indexes are built lazily on first use of a feature | `limits.ts:66-72`; `entitlementAudit.service.ts:128-140`; `dataExport.service.ts:187`; `licenseIssuer.service.ts:66` |
| Master-admin changes use transactions; the old build needed a replica set too | `firmAccess.service.ts:128`; `transportChallan.service.ts:794` at 5b961a6 |
| Old login locked firm and users (service centres included) | `lib/services/login.service.ts:52-80` at 5b961a6 |
| Old settings save switched every user of the firm to the firm's status; old payment touched no user | `lib/services/firm.service.ts:166-210` at 5b961a6 (`updateMany` on `users` by `firmId`) |
| New renewal excludes service centres ("Firm not found.") and re-enables only recorded users | `lib/services/firmAccess.service.ts` (`loadFirm`, `checkReactivation`) |
| Migration skips service centres; records only firms with no record and all users inactive | `scripts/lic/migrate-r1-legacy.ts:83-90,142-151` |
| Old upload link fixed to storage.smarttcare.com; new follows config | `lib/services/upload.service.ts:23` at 5b961a6; `lib/storage/config.ts:86-103` |
| Old `MINIO_USE_SSL` meaning kept as fallback | `lib/pdf-utils.ts:27` at 5b961a6; `lib/storage/config.ts:61-71` |
| Cron route is a no-op | `app/api/cron/reset-monthly-counts/route.ts` |
| Usage report and migration cope with a bad expiry date (PR #79); before it, the report stopped at `usage-report.ts:180` | `scripts/lic/usage-report.ts` (`readExpiry`), `migrate-r1-legacy.ts` (`deactivatedByOldRule`) |
| Service-centre staff switch-on | `lib/services/firmAccess.service.ts` (`listServiceCenterInactiveUsers`, `reactivateServiceCenterUsers`); `app/api/master-admin/service-centers/[id]/users/route.ts` (PR #79) |
| Migration never writes `users`; idempotent | `scripts/lic/migrate-r1-legacy.ts:1-22,115-151` |
| Compare ignores only `migrated` | `scripts/lic/usage-report.ts` (`compareReports`) |
| Signing keys: public list is empty | `lib/license/trusted-keys.ts:12` |
| 75 new packages, 0 changed, no install scripts | `package-lock.json` diff 5b961a6..4c86ff3 (`71e2670` has the same file as `5b961a6`, and `92101a1` the same as `4c86ff3`) |
| `pnpm-lock.yaml` is a 92-byte stub | `git show 4c86ff3:pnpm-lock.yaml` |

## Appendix 5. What was tested here, and what was not

Tested on throwaway databases whose names end in `_test`, on the shared test mongod (port 27019), with fake firms (Basic with 3 employees, Advanced, an expired firm with all users inactive, an expired firm with active users, a bad expiry, a firm with no tier, two service centres). Production was never touched.
- Helper file (interactive bash, commands pasted line by line): unfilled file, empty database name, missing `MONGODB_DB`, a wrong target id, all good. Every step refused with `STOP.` and nothing ran after it. Restore into the live name, into a name with a wrong ending, and an empty name were refused. `sc_restore_live` refused a wrong typed name and restored only the collections in the file. Other databases stayed.
- Without the guard, an empty database name in `mongodump --db ""` dumped every database on the server (reproduced).
- `ps` check: with the `sc_mongosh` and `sc_dump` helpers the database address does not appear in any process line (`mongorestore` uses the same `--config` form). The old form `mongosh "$MONGODB_URI"` shows it in full.
- `--config` with a URI that holds a different database name than `--db` fails (`Cannot specify different database in connection URI and command-line option`); the helper's form works, including a URI with an encoded password, `authSource`, and several hosts.
- Backup file mode `-rw-------` (dump inside the `umask 077` subshell); report files `-rw-------`.
- Exit code is shown by `echo "exit code: $?"` (0, and 2 for a refusal).
- Queries: replica set name, bad date, exposure (at risk and already locked, firms and service centres, with the "switched off on purpose" line), no-tier firms with counts.
- Usage report before: refused without a terminal; with a terminal and the typed name it ran; crashed on the invalid date before the fix (reproduced); compare 0 changed (exit 0); one added employee gave exit 1. Migration dry run (wrote nothing), execute, second run (0 changes); the migration records a firm only if no record exists yet.
- `mongodump --config`, `mongorestore --nsInclude/--nsFrom/--nsTo`, count check; `mongorestore --drop` of the pre-migration archive removed the plan fields and left the new collections.
- Environment-file steps: copy mode 600, appended four lines once (a second run printed them and added nothing), unwanted-names check printed the name when present and nothing when absent, the live copy was unchanged.
- After the QA round (all in interactive bash, throwaway database on port 27019): `sc_setenv` and `sc_effective` for both D1 setups (own copy: only the copy changes and the app code reads `modules off, limits and expiry off`; one shared file: the same; a missing `ENV_NEW`, a wrong name or a wrong value are refused). This proves the file and what the app code makes of it, not a live process: after `sc_restart` the new `Ready in` line is the proof for the running one. `sc_rollback_data`: a failed safety dump stops the restore and restarts the app; a wrong typed name restores nothing and restarts; a corrupt archive leaves the app DOWN with the message; a good run restored the data (a document added after the backup was gone) and removed the temporary file. `sc_target_ok` passes `a2406ee` (full and short id) in a fresh clone after `git fetch origin`, and refuses `4c86ff3`.
- Third QA round (interactive bash, port 27019, `_test` databases): `sc_effective` and `sc_setenv` refuse with `STOP` when either name is exported in the terminal. `sc_pm_check` with stand-in `pm2`, `systemctl` and `docker` commands finds an override in each, an `EnvironmentFile`, and prints only the two names (a stand-in secret never appeared). `sc_procenv` against a stand-in `/proc`: found a real listener by port with `lsof`, reported "no X at start-up", "same as the file" and "DIFFERENT from the file" correctly. On this Mac, a variable set inside a running Node process (`process.env`) did not appear in the start-up environment shown by `ps eww`, which agrees with the guide's reading of `/proc` (indication only). `sc_setenv`: a read-only file fails and says how to restore by hand; a write that truncates the file and then fails is restored from the copy (file identical to before); the copy and temporary file live in the home folder, mode 600, and `sc_forget` deletes them. `sc_dump` refuses an existing file; two rollbacks in the same second: the second refused to overwrite the safety copy and restored nothing; after a failed restore the next run refuses (note file). NOT tested: real pm2, systemd, Docker, the real `/proc` on Linux, and a live app (the on-screen checks in Part I step 3 and J case 5).
- `sc_target_ok` (interactive bash, real git history): passes for 5337d2e; refuses 0774edb, 0c88cff and 4c86ff3 ("does not contain the PR #79 fix"), an unknown id, and the unfilled placeholder. With the PR #79 code, the usage report and the migration were run on a firm with a bad expiry date (report not stopped, `invalidExpiry` filled, firm not recorded as switched off), and an old-format report compared cleanly with a new one. The PR's payment and service-centre screens were read in the code, not run.
- Log streams: a warning on stderr is missed by `cmd | grep` and found by `cmd 2>&1 | grep`.
- `git ls-remote`, `git cat-file` for the target.
- Build: the production build of `4c86ff3` from a clean export (`npm run build:saas`, 18 s), `check:edition-build -- saas` (5 `ok`), `next start` in production mode with `SMARTCARE_EDITION` unset against unmigrated data: `Ready in 93ms`, `/api/health` `edition: saas`, `license: n/a`, no migration output, no new collection at start. `npm ci --dry-run` and `npm ci --dry-run --include=dev` pass.
- Added 2026-12-16 for the new target `92101a1`, run on `e757ea2` (the branch of PR #81, the same files), on the VPS in a scratch folder with dummy settings and throwaway databases: `npm ci --include=dev`; `npx vitest run` (99 files, 1795 tests pass); the production build for both editions and `check:edition-build` (5 `ok` each). In a browser, with the development server: every master-admin tab and the WhatsApp inbox at phone, tablet and desktop widths. `sc_target_ok` passes `92101a1` (full and short id) and refuses `4c86ff3`; it also passes `a2406ee`, so the helper does not catch that old target.
- Edition check: unset and `saas` give `saas`; `SaaS` and `bogus` stop with an error.

Not tested (no way to here): anything on the real VPS except the 2026-12-16 line above, Cloudflare, real MinIO, a store app build, the WhatsApp inbox page with real customer messages, the new renewal dialog and per-firm reset in a running app, the service-centre dialog in a running app (only the report and migration were run with the PR code), the 7-day log review, pm2, systemd and Docker forms, the `sc_deploy`, `sc_stop`, `sc_restart`, `sc_previous`, `sc_logs` commands (they are yours).
