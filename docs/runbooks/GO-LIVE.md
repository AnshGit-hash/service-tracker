# Go-live runbook: smarttcare.com (Releases 1, 2 and 3, live since 17 December 2026)

**The go-live is done.** Releases 1, 2 and 3 went live on 17 December 2026, and the customer data was migrated the same day. Start with "What is left to do". To put a newer version live, use section 4. If something is wrong, use Part J.

## Where things stand

| What | Today |
|---|---|
| Live now | `2fe0c81` (`2fe0c81230d0d53e32e6813d9644cff5049c1f6e`), since 30 December 2026, 16:45 India time. It is `2a5de70` plus PR #95: saving a contact with a number the firm already has says whose it is and offers that contact. That day a Tally connector was sending bills (HTTP 200 all day in the Apache log) |
| Runs from | `/var/www/smart-care-2fe0c81`, pm2 app `smartcare`, port 3005, behind Apache and Cloudflare. It starts again by itself after a server restart |
| Tutorial files | `/var/www/smartcare-tutorial-4daa84d869e2` (79 MB, 168 chapters, build `4daa84d869e2`). They are not in the code folder: the line `TUTORIAL_DIR=` in the running version's settings file names this folder. Do not delete it while a version points at it. Replacing it: [`TUTORIAL.md`](TUTORIAL.md) |
| Way back | `2a5de70` in `/var/www/smart-care-2a5de70`, built and ready. Going back only brings back the old "Failed to save new contact" error (Part J, case 1a). `5c7a34d` in `/var/www/smart-care-5c7a34d`, `7d289ec` in `/var/www/smart-care-7d289ec`, `71287f0` in `/var/www/smart-care-71287f0`, `d69ad5a` in `/var/www/smart-care-d69ad5a`, `8d7bca6` in `/var/www/smart-care-8d7bca6`, `6694f98` in `/var/www/smart-care-6694f98` and `92101a1` in `/var/www/smart-care-92101a1` are still there too |
| Last resort only | `71e2670` in `/var/www/smart-care`, the version from before Releases 1 to 3. On 17 December it would have locked 5 firms at their next sign-in (Part J, case 1b) |
| Customer data | Migrated: all 12 firms have a plan. Compare before and after: no differences |
| Switches | `LIMITS_ENFORCEMENT=on`, `ENTITLEMENTS_ENFORCEMENT=shadow` |
| Backups | `/root/smartcare-pre-golive-20261217-071651.gz` (restore tested) and `/root/smartcare-pre-migration-20261217-072800.gz`, and from before the 21, 24, 25, 26, 28 and 30 December switches (two on the 28th) `/root/smartcare-pre-deploy-8d7bca6-20261221-061244.gz`, `/root/smartcare-pre-deploy-d69ad5a-20261224-072821.gz` `/root/smartcare-pre-deploy-71287f0-20261225-061120.gz`, `/root/smartcare-pre-deploy-7d289ec-20261226-130517.gz`, `/root/smartcare-pre-deploy-5c7a34d-20261228-073258.gz`, `/root/smartcare-pre-deploy-2a5de70-20261228-124034.gz` and `/root/smartcare-pre-deploy-2fe0c81-20261230-111117.gz` (not restore tested; those versions change no stored data at the switch). From 26 December also `/root/smartcare-tally-pre-connector-20261226-130517.gz`: the Tally database (6 collections) as it was before any connector wrote to it. All ten are also in the Google Drive folder `MongoDB_Backups` |
| Reports | `/root/smartcare-reports` on the server. They hold firm data: do not share them |

Whoever puts a newer version live updates this table the same day.

## What is left to do

- [x] The helper file is on the server since 21 December 2026 (`~/smartcare-golive.sh`, both blocks). `sc_load` says `READY`. On 24 December it was compared with the two blocks printed on this page: the same, line for line, apart from the two version lines, which this page now shows as they are on the server.
- [ ] **Now:** save the support contact (Part F). Until then firms see "Contact your provider" with no name or number.
- [ ] **Now:** connect the Tally Connector: [`TALLY_CONNECTOR.md`](../TALLY_CONNECTOR.md), "Setting it up" and "Bills imported before". Connect it under one firm (master admin, Firms, "Plan & access", tab "Tally") and import each Tally company into the collection the screen suggests (`rkdk`, `ansh_corporation`, `tcs`, `zoel_india`, `yash`, `smart-care`).
- [ ] **Now:** the short smoke test on the version that is live now, `2fe0c81`: E1, E2, E4, E5, E7, E12 (Part E). Also open Tally Billing as a firm admin and search a serial number, a party and a bill number. The last signed-in test was on 17 December, on `92101a1`. After the 21 December switch only `/api/health`, the home page, `/track`, `/register` and the log were checked; after the 24 December switch the same, plus the sign-in screen (not signed in) and the tutorial; after the 25 December switch `/api/health`, `/`, `/home`, `/track`, `/register`, `/tutorial` and the log; after the 26 December switch the same, and the connector's two addresses from outside (they refuse a request without a token, as they should); after both 28 December switches and the 30 December switch the same, and `/warranty`. In a new service request, type the number of a saved contact as a new one: the form must name that contact and offer it. Also press "Check warranty" in a firm admin's and an employee's dashboard and check one registered serial number. The new on-site ticket form has not been opened on the live site: open one on-site ticket to create and one to edit, and walk through the steps.
- [ ] **For each new brand** (Zoel India was the first, on 28 December): switch on Brand Warranty for its firm (master admin, Firms, "Plan & access"), then as that firm's admin add the brand, upload its logo, add one product and one serial number, and check that serial at `https://smarttcare.com/warranty`. The logo upload has not been tried against the live file storage.
- [ ] **17 to 24 December:** the 7-day log review (Part H). **Decide:** new versions went live inside the window, on 21 and on 24 December. Does the review start again? (Part H, at the top.)
- [ ] **24 December at the earliest, after a clean review:** turn on full feature blocking (Part I). If the review starts again, that date moves with it.
- [ ] **Before 1 January 2027:** one firm's subscription ends that day. Master admin, Firms, the firm, "Plan & access". If the firm paid: tab "Payments", record the payment. That also moves the end date by the months you choose, so do NOT change the date yourself as well. If there is no payment to record: tab "Plan and features", button "Renew or change end date". Check the new end date afterwards.
- [ ] **Any time:** delete the old monthly job on the server. Run `crontab -e` and remove the line with `reset-monthly-counts`. It does nothing now, and the line holds a password, so do not copy it anywhere.
- [ ] **Keep all ten `smart-care` folders until 6 January 2027** (7 days after the 30 December switch). After that, do not simply delete `/var/www/smart-care`: other work is stored inside it, in `.claude/worktrees`. Ask the developer first. `/var/www/smartcare-tutorial-4daa84d869e2` is not an old folder: the live site reads the tutorial from it.

Who runs this page: the Founder, on the VPS, signed in as `root`.

## Read this first: five stop signs

1. Never start a step while a variable is empty. An empty database name makes some tools act on EVERY database. The helper file in section 3 stops you. If you see `STOP.`, do not run the next line.
2. Never build inside the folder the live site runs from.
3. Never delete the old release folder before the new build has run well for 7 days.
4. Never deploy `4c86ff3` or `a2406ee`. On `4c86ff3`, recording a payment for a service centre shows an error and its settings do not save. `a2406ee` lacks the phone layout fix, so the WhatsApp "Send" button can go off screen. The helper refuses both (`sc_target_ok`).
5. If a step does not give the good result: stop, do not retry in a loop, send the text on screen to the developer.

How to use this page:
- Parts A to E and Part G were done for the 17 December go-live. Part F is still to do. Each one starts with a **Status** line that says what happened. The steps stay here because the next deploy uses many of them (section 4 says which).
- Every step has a box. Tick it when done. Do not skip a step.
- Every step says what a good result looks like, and what to do if you do not get it. "Good: no output" means exactly that: nothing printed is the good result.
- **[WRITES TO PRODUCTION]** changes live data or the site. It has a sign-off line. Do not start it until you have signed. **[READ ONLY]** only looks and is safe to repeat.
- `[tested]` means it was run (Appendix 5 says where). `[not tested]` says why.
- To see whether a command worked, type `echo "exit code: $?"` as the very next line. `0` is good.
- Passwords: you never type one. The address of the database is read by the program from the environment, so it does not appear in your shell history or in the process list (checked with `ps`, Appendix 5).
- Reports hold firm data. They go to `$REPORTS` (a folder in your home directory, not in the code folder, so git cannot pick them up). Do not share them.

## 1. What went live, in short

Until 17 December production ran `71e2670`: PR #74, plus #78 (WhatsApp inbox polish) and the phone layout fix of #81, without the releases. `92101a1` added Release 1 (#75 plans and limits), Release 2 (#76 licenses, single-firm mode), Release 3 (#77 install package, mobile connect), and the fix PR (#79). `6694f98` added PR #83: "See your plan" on the "not in your plan" page now opens the plan page instead of the first tab. `8d7bca6` (21 December) added PR #85: our PDFs are uploaded to WhatsApp at send time. `d69ad5a` (24 December) added PR #86: the public tutorial at `/tutorial`. `71287f0` (25 December) added PR #88: the on-site ticket create/edit form is a vertical stepper, with the same fields and rules. `7d289ec` (26 December) added PR #89: the Tally Connector's two addresses, the Tally connection screen, and a changed Tally Billing search (a bill found by party, number or reference shows all its items; a bill found by serial number shows the items with that serial; cancelled bills and bills deleted in Tally are left out once a connector marks them). `5c7a34d` (28 December) added PR #91: the Brand Warranty module and the public page `/warranty`. `2a5de70` (also 28 December) added PR #93: "Check warranty" in every dashboard. `2fe0c81` (30 December) added PR #95: a contact number that is already saved is recognised and offered.

On this page "the old build" means `71e2670`, unless a step says otherwise. Where the page says "at 5b961a6", it describes that old build too: between the two only the master-admin dashboard layout, the WhatsApp inbox, its file headers (`lib/whatsapp-media.ts`) and tests changed (`git diff --stat 5b961a6 71e2670`).

Checked in the code and by starting the build against unmigrated data: nothing happens to the database when a build starts on the SaaS (migrations run only in a single-firm build, `instrumentation.ts:10`, `proxy.ts:14`); an unset `SMARTCARE_EDITION` builds the SaaS and a wrong value stops the BUILD; no new environment variable is required (Appendix 3; since `d69ad5a` the tutorial page needs `TUTORIAL_DIR`, the rest of the site does not); the database changes are additive, so the old build runs on the new data (Part J); the license issuer does nothing without a key (Appendix 2); the installed store apps keep working (Appendix 1).

## 2. Things that will surprise you

1. **Do not build in the live folder.** `next build` rebuilds `.next`; the live site can show errors for the whole build. Build in a NEW folder, then switch (Part D).
2. **Upload links follow `MINIO_PUBLIC_URL`.** The order is `STORAGE_PUBLIC_URL`, else `MINIO_PUBLIC_URL`, else `https://storage.smarttcare.com` (`lib/storage/config.ts:86-103`). Production sets neither, so new links use `https://storage.smarttcare.com`. Keep it that way (A3).
3. **Do not copy `.env.example` over the production environment file.** It holds `STORAGE_USE_SSL=false` and `STORAGE_PUBLIC_URL=http://localhost:9000`, which would break storage. A new folder gets a copy of the live file (D1).
4. **Each folder has its own settings file.** Going back to an older folder also brings back that folder's switches. Example: `/var/www/smart-care-8d7bca6` still says `ENTITLEMENTS_ENFORCEMENT=shadow`, whatever you set later for `2fe0c81`, and it has no `TUTORIAL_DIR` line (only the `d69ad5a`, `71287f0`, `7d289ec`, `5c7a34d`, `2a5de70` and `2fe0c81` files have one).
5. **Going back to `71e2670` has a real trap (Part J, case 1b).** It locks a firm, and a service centre, that is more than 5 days past its expiry at the next sign-in, and the lock stays after you go forward again. `92101a1` does not do this.
6. **Switched-off features already disappear from the web screens, even in shadow mode.** Tabs hide as soon as a feature is off for a firm. Shadow mode only means the server does not refuse yet. So a missing tab does not prove that blocking is on (Part I, step 3 has the real check).
7. Users who are switched off in the database stay off. No build switches anyone back on by itself.
8. Use `npm ci --include=dev`, not pnpm. `pnpm-lock.yaml` is an empty 92-byte stub. `--include=dev` is needed because the server runs with `NODE_ENV=production`, which would otherwise skip the tools the migration needs.
9. A local `master` may be old. Deploy by commit id only: `git checkout --detach "$TARGET"`.
10. This server also runs mail and three other sites. Touch only the pm2 app `smartcare`. Never run `pm2 restart all`, `pm2 delete all` or `pm2 kill`.
11. Port 27017 of production MongoDB is public. You accepted this risk for now; it is "later" work (Part K).
12. **The tutorial's files are not in the code folder.** `/tutorial` reads them from the folder that `TUTORIAL_DIR` names in the settings file. A new version normally gets that line with its copy of the settings file; D1 checks it. If the line or the folder is missing, `/tutorial` says "The tutorial is not available right now" and the Tutorial buttons still show; the rest of the site works. [`TUTORIAL.md`](TUTORIAL.md) has the steps.

## 3. The values, and the helper file

The values below are already in the helper file. For a newer version you change only the first two.

| Name | Meaning | Value today |
|---|---|---|
| `TARGET` | The version that runs, or that you are about to put live. Full commit id | `2fe0c81230d0d53e32e6813d9644cff5049c1f6e` |
| `PREVIOUS` | The version that was live before it. First 7 characters | `2a5de70` |
| `NEW_DIR`, `ENV_NEW` | The folder of `TARGET` and its settings file | `/var/www/smart-care-2fe0c81`, with `.env.local` in it |
| `OLD_DIR`, `ENV_LIVE` | The folder of `PREVIOUS` and its settings file. Until the switch this is the live one; after it, the way back | `/var/www/smart-care-2a5de70`, with `.env.local` in it |
| `REPO_URL` | Where the code comes from. The server can already read it | `https://github.com/AnshGit-hash/service-tracker.git` |
| `APP_PORT`, `CHECK_PORT` | The live port, and a spare port for the private check | `3005`, `3016` |
| `PM_NAME` | The name in pm2 | `smartcare` |
| `REPORTS` | Where reports go | `/root/smartcare-reports` |
| Backups off the server | Google Drive, through `rclone` (C2) | `gdrive:MongoDB_Backups` |
| `MINIO_PUBLIC_URL` | Must stay unset (A3) | not set |
| `CLIENT_IP_HEADER` | The header with the visitor's address (A5) | `cf-connecting-ip` |
| `TUTORIAL_DIR` | The folder with the tutorial's files. A line in the settings file, not in the helper file ([`TUTORIAL.md`](TUTORIAL.md)) | `/var/www/smartcare-tutorial-4daa84d869e2` |
| Node | `node -v` on the server | 20.19.4 |

The helper file is on the server since 21 December 2026, with both blocks, and since 24 December with the two values above. The file as it was before that day is kept beside it as `~/smartcare-golive.sh.before-d69ad5a`. If it is ever missing, create it again, in bash (type `bash` first): open it with `nano ~/smartcare-golive.sh`, paste the block below, paste the second block (step A4) under it, save. Parts H and J use the second block. After loading the file, `type -t sc_q_exposure` must print `function`.

```
# smartcare-golive.sh - helper functions for the go-live runbook. Needs bash.
# ---- STEP 1: for a newer version, change these two lines. Nothing else. ----
export TARGET="2fe0c81230d0d53e32e6813d9644cff5049c1f6e"
export PREVIOUS="2a5de70"

# ---- STEP 2: do not edit below this line ----
[ -n "$BASH_VERSION" ] || echo "STOP: open bash first (type: bash)"
export NEW_DIR="/var/www/smart-care-${TARGET:0:7}"
export OLD_DIR="/var/www/smart-care-$PREVIOUS"
export ENV_NEW="$NEW_DIR/.env.local"
export ENV_LIVE="$OLD_DIR/.env.local"
export REPO_URL="https://github.com/AnshGit-hash/service-tracker.git"
export APP_PORT="3005"
export CHECK_PORT="3016"
export PM_NAME="smartcare"
export REPORTS="$HOME/smartcare-reports"
sc_livedir() { local p; p="$(sc_apppid)"; [ -z "$p" ] || readlink "${PROC_ROOT:-/proc}/$p/cwd"; }
sc_healthy() {
  # A build from before 17 December 2026 has no /api/health (404). There the home page must answer.
  local out; out="$(curl -s -m 5 -w ' %{http_code}' "http://127.0.0.1:$1/api/health")"
  case "$out" in
    *'"ok":true'*'"edition":"saas"'*' 200') return 0;;
    *' 404') [ "$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$1/")" = 200 ];;
    *) return 1;;
  esac
}
sc_wait_healthy() { local end=$((SECONDS + ${SC_WAIT:-30})); while [ "$SECONDS" -lt "$end" ]; do sc_healthy "$1" && return 0; sleep 0.5; done; return 1; }
sc_marklog() { local f; for f in error out; do wc -c 2>/dev/null < "$HOME/.pm2/logs/$PM_NAME-$f.log" || echo 0; done > "$HOME/.smartcare-log-mark"; }
sc_has_build() { [ -f "$1/.next/BUILD_ID" ] && [ -f "$1/.env.local" ] || { echo "STOP. $1 has no finished build or no .env.local. Nothing was changed."; return 1; }; }
sc_pm2() {
  # In its own session, so Ctrl-C or a closed window cannot cut pm2 off half way. With a clean environment, so nothing from this terminal is stored.
  setsid -w env -i HOME="$HOME" USER="$(id -un)" LOGNAME="$(id -un)" SHELL=/bin/bash LANG="${LANG:-C.UTF-8}" PATH="$PATH" pm2 "$@" >/dev/null 2>&1
}
sc_start_from() (
  # Re-creates the pm2 app in folder $1. Runs in a subshell that ignores Ctrl-C and a closed window.
  trap '' HUP INT
  sc_has_build "$1" || return 1
  [ "$2" = keepmark ] || sc_marklog
  sc_pm2 delete "$PM_NAME"
  for i in $(seq 40); do [ -z "$(sc_apppid)" ] && break; sleep 0.25; done
  sc_pm2 start /usr/bin/npm --name "$PM_NAME" --cwd "$1" --interpreter /usr/bin/node -- start -- -p "$APP_PORT"
  if sc_wait_healthy "$APP_PORT" && [ "$(sc_livedir)" = "$(readlink -f "$1")" ]; then
    if sc_pm2 save; then echo "RUNNING from $1, and saved for a server restart."; else echo "RUNNING from $1, but NOT saved for a server restart. Type: pm2 save"; fi
    return 0
  fi
  echo "NOT GOOD: no healthy app from $1. Port $APP_PORT is used by: [$(sc_livedir)]. Not saved for a server restart."
  echo "The app's own answer: [$(curl -s -m 5 "http://127.0.0.1:$APP_PORT/api/health")]. If it shows \"storage\":\"down\" or \"db\":\"down\", the file storage or the database does not answer. Another version will not help: call the developer."
  return 1
)
sc_deploy() {
  local pid ok=1 why="" live log="$REPORTS/last-private-check.log"; live="$(sc_livedir)"
  [ "$live" = "$OLD_DIR" ] || { echo "STOP. The live app runs from [$live], not from $OLD_DIR. Check TARGET and PREVIOUS. Nothing was changed."; return 1; }
  sc_has_build "$NEW_DIR" || return 1
  pid="$(APP_PORT="$CHECK_PORT" sc_apppid)"
  [ -z "$pid" ] || { echo "STOP. Process $pid already uses port $CHECK_PORT. Nothing was changed. If you stopped an earlier sc_deploy with Ctrl-C, this is its left-over check: type  kill $pid  and run sc_deploy again."; return 1; }
  ( umask 077; mkdir -p "$REPORTS" && : > "$log" ) || return 1
  echo "Checking the new build privately on port $CHECK_PORT..."
  ( cd "$NEW_DIR" && exec env -i HOME="$HOME" PATH="$PATH" NODE_ENV=production node node_modules/next/dist/bin/next start -p "$CHECK_PORT" -H 127.0.0.1 ) > "$log" 2>&1 &
  pid=$!
  if sc_wait_healthy "$CHECK_PORT"; then ok=0; else why="$(curl -s -m 5 "http://127.0.0.1:$CHECK_PORT/api/health")"; fi
  kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
  [ "$ok" = 0 ] || { tail -n 20 "$log"; echo "The new build's own answer: [$why]. If it shows \"storage\":\"down\" or \"db\":\"down\", the file storage or the database does not answer, or its settings in $ENV_NEW are wrong. If it is empty, the build crashed (see the lines above) or the database does not answer."; echo "STOP. The new build failed the private check. The live site was NOT touched. Send this screen to the developer."; return 1; }
  echo "Private check good. Switching now."
  # A closed window or Ctrl-C must not leave the site half switched.
  ( trap '' HUP INT
    if sc_start_from "$NEW_DIR"; then echo "THE NEW VERSION IS LIVE."; exit 0; fi
    echo "Putting the version from $OLD_DIR back."
    if sc_start_from "$OLD_DIR" keepmark; then echo "THE OLD VERSION IS BACK. Send this screen and the output of sc_newlogs to the developer."
    else echo "STOP. Neither version gave a good answer. Read the line \"The app's own answer\" above. If it is empty, THE SITE IS DOWN: run sc_previous. If that fails, call the developer."; fi
    exit 1 )
}
sc_previous() { sc_start_from "$OLD_DIR" && echo "Now do the rest of Part J, case 1a: swap TARGET and PREVIOUS, and do not use sc_previous again until the next new version is live."; }
sc_stop() { sc_pm2 stop "$PM_NAME" && echo "The app is stopped. The site is DOWN until sc_restart."; }
sc_restart() {
  sc_marklog
  sc_pm2 restart "$PM_NAME" || { echo "STOP. pm2 could not restart $PM_NAME. If pm2 does not know the app any more, start it with: sc_start_from <the folder it should run from>"; return 1; }
  if sc_wait_healthy "$APP_PORT"; then echo "Restarted and healthy."; else echo "STOP. Restarted, but NOT healthy. Read sc_newlogs."; return 1; fi
}
sc_logs() { cat "$HOME/.pm2/logs/$PM_NAME-error.log" "$HOME/.pm2/logs/$PM_NAME-out.log"; }
sc_newlogs() {
  # Only what was logged since the last sc_deploy, sc_previous, sc_start_from or sc_restart. Without a mark: everything.
  local e=0 o=0; [ ! -f "$HOME/.smartcare-log-mark" ] || { read -r e; read -r o; } < "$HOME/.smartcare-log-mark"
  tail -c "+$((e + 1))" "$HOME/.pm2/logs/$PM_NAME-error.log"; tail -c "+$((o + 1))" "$HOME/.pm2/logs/$PM_NAME-out.log"
}
sc_runs_new() { local d; d="$(sc_livedir)"; [ -z "$d" ] || [ "$d" = "$NEW_DIR" ] || { echo "STOP. The live app runs from $d, not from $NEW_DIR. Correct TARGET and PREVIOUS (section 3), then load the helper file again."; return 1; }; }
sc_load() {
  # Kept as plain shell variables, NOT exported: a restart command with --update-env would store an exported address (with its password) in pm2.
  # Read from the folder the live app runs from, so this still works after an old folder is deleted.
  local live f; live="$(sc_livedir)"; f="$live/.env.local"; [ -f "$f" ] || f="$ENV_LIVE"; [ -f "$f" ] || f="$ENV_NEW"
  MONGODB_URI="$(grep -m1 '^MONGODB_URI=' "$f" 2>/dev/null | cut -d= -f2- | tr -d '"')"; export -n MONGODB_URI
  PROD_DB="$(grep -m1 '^MONGODB_DB=' "$f" 2>/dev/null | cut -d= -f2- | tr -d '"')"; export -n PROD_DB
  echo "database name: [$PROD_DB]   address length: ${#MONGODB_URI}   target: [$TARGET]"
  echo "the live app runs from: [$live]"
  sc_need && echo "READY. The checks passed."
}
sc_need() {
  local bad="" t
  [ -n "$PROD_DB" ] || bad="$bad PROD_DB"
  [ -n "$MONGODB_URI" ] || bad="$bad MONGODB_URI"
  [ -f "$ENV_LIVE" ] || [ -f "$ENV_NEW" ] || bad="$bad ENV_LIVE"
  case "$TARGET" in *[!0-9a-f]*|"") bad="$bad TARGET";; *) [ "${#TARGET}" -ge 7 ] || bad="$bad TARGET";; esac
  for t in mongosh mongodump mongorestore node npm git; do command -v "$t" >/dev/null 2>&1 || bad="$bad $t(not-installed)"; done
  if [ -n "$bad" ]; then echo "STOP. Not ready:$bad. Do NOT run the next step. Go back to section 3."; return 1; fi
}
sc_target_ok() {
  sc_need || return 1
  [ "$(sc_livedir)" != "$NEW_DIR" ] || { echo "STOP. The live site runs from $NEW_DIR. Set TARGET to the new version and PREVIOUS to the live one (section 4, step 2), then load the helper file again."; return 1; }
  git -C "$NEW_DIR" cat-file -e "$TARGET^{commit}" 2>/dev/null || { echo "STOP. The new folder does not know commit $TARGET. Run git fetch origin there first."; return 1; }
  if git -C "$NEW_DIR" merge-base --is-ancestor 92101a1 "$TARGET"; then echo "OK: $TARGET contains Releases 1 to 3 and their fixes."; else echo "STOP. $TARGET does not contain 92101a1 (Releases 1 to 3 and their fixes). Do NOT deploy it. Ask the developer for the right commit."; return 1; fi
}
sc_envfile() { if [ -f "$ENV_NEW" ]; then echo "$ENV_NEW"; else echo "STOP. ENV_NEW is not a file: $ENV_NEW" >&2; return 1; fi; }
sc_override_check() {
  if [ -n "${ENTITLEMENTS_ENFORCEMENT+x}${LIMITS_ENFORCEMENT+x}" ]; then
    echo "STOP. ENTITLEMENTS_ENFORCEMENT or LIMITS_ENFORCEMENT is set in THIS terminal. A value set outside the file beats the file, and a restart with --update-env would store it in pm2. Type:  unset ENTITLEMENTS_ENFORCEMENT LIMITS_ENFORCEMENT   (a running app keeps its old value until sc_restart). Then run sc_pm_check (step D1b)."
    return 1
  fi
}
sc_setenv() {
  local f tmp bak; sc_runs_new && f="$(sc_envfile)" || return 1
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
  local f e l rc=0; sc_runs_new && f="$(sc_envfile)" || return 1
  sc_override_check || return 1
  e="$(grep -m1 '^ENTITLEMENTS_ENFORCEMENT=' "$f" | cut -d= -f2- | tr -d '"')"; l="$(grep -m1 '^LIMITS_ENFORCEMENT=' "$f" | cut -d= -f2- | tr -d '"')"
  echo "file read by the running build: $f"
  ( cd "$NEW_DIR" && env ENTITLEMENTS_ENFORCEMENT="$e" LIMITS_ENFORCEMENT="$l" npx tsx -e 'import { enforcementMode, limitsEnforcementMode } from "./lib/entitlements/config"; console.log("the app code reads this FILE as: modules " + enforcementMode() + ", limits and expiry " + limitsEnforcementMode())' ) || return 1
  sc_procenv || { [ $? = 2 ] || rc=1; }
  echo "This shows the FILE (and, on Linux, what the process started with). It does not prove what the running app does: do the check in the browser (Part I, step 3)."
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
  local a; read -r -p "This REPLACES the live database [$PROD_DB] with the file. Type the database name to go on, or press only Enter to stop: " a
  [ "$a" = "$PROD_DB" ] || { echo "Not the same. Nothing was done."; return 3; }
  sc_cfg && setsid -w mongorestore --config="$HOME/.smartcare-mongo.yaml" --gzip --archive="$1" --nsInclude "${PROD_DB}.*" --drop
}
sc_rollback_data() (
  # Runs in a subshell that ignores Ctrl-C and a closed window. Only the safety copy can be cancelled: then nothing is restored and the app starts again.
  trap '' HUP INT
  sc_need || return 1
  mark="$HOME/.smartcare-restore-failed"
  [ ! -e "$mark" ] || { echo "STOP. A restore FAILED earlier ($(cat "$mark")). Do NOT run this again. The developer must restore from the safety copy; then delete $mark."; return 1; }
  [ -f "$1" ] || { echo "STOP. Backup file not found: $1. Nothing was done."; return 1; }
  sc_stop || { echo "STOP. The app did not stop. Nothing was changed."; return 1; }
  safety="$HOME/smartcare-before-restore-$(date +%Y%m%d-%H%M%S).gz"
  if ! sc_dump "$safety"; then
    echo "The safety copy FAILED, so the restore was NOT started. The data is untouched. Starting the app again."; sc_restart; sc_forget; return 1
  fi
  ( umask 077; echo "restore started on $(date); safety copy $safety" > "$mark" )
  sc_restore_live "$1"; rc=$?
  sc_forget
  if [ "$rc" = 0 ]; then
    rm -f "$mark"
    if sc_restart; then echo "Done. Check E1 now."; return 0; fi
    echo "The data is restored, but the app is NOT healthy. Send this screen to the developer."; return 1
  fi
  if [ "$rc" = 3 ]; then rm -f "$mark"; echo "Nothing was restored (the data is untouched). Starting the app again."; sc_restart; return 1; fi
  echo "THE RESTORE DID NOT FINISH. Some live collections may ALREADY BE GONE (the restore replaces them one by one). The site stays DOWN until the developer restores from the safety copy $safety. Do NOT start the app. Do NOT run sc_rollback_data again (it will refuse). Send this screen to the developer."
  return 1
)
sc_lic() { sc_need && [ -d "$NEW_DIR" ] && ( cd "$NEW_DIR" && umask 077 && MONGODB_URI="$MONGODB_URI" PROD_DB="$PROD_DB" npm run "$1" -- "${@:2}" ); }
sc_reports() { ( umask 077; mkdir -p "$REPORTS" ) && echo "reports go to $REPORTS"; }
sc_forget() { rm -f "$HOME/.smartcare-mongo.yaml"; echo "temporary database file removed"; }
sc_forget_env() { rm -f "$HOME"/.smartcare-env-before.* "$HOME"/.smartcare-env-new.*; echo "copies of the environment file removed"; }
```

Then, in EVERY new terminal on the VPS, and after every change to the file:

```
bash
. ~/smartcare-golive.sh
sc_load
```

Good: `READY. The checks passed.` and a database name in the brackets, an address length above 0 (the address itself is never printed), and your target commit. Anything else says `STOP. Not ready: ...` and names what is missing. Fix that, do not go on.

Type `sc_load` on a line of its own. Do not send its output through another command (`sc_load | tail -1`): the values it reads are then lost, and the next step says `STOP. Not ready: PROD_DB MONGODB_URI`. That happened on 24 December; nothing was changed by it.

What the helpers do: `sc_deploy` checks the new build privately, switches the site to it, and puts the old version back if the new one is not healthy. `sc_previous` goes back to the version before. `sc_restart` and `sc_stop` act on the running version. `sc_logs` prints the whole app log, `sc_newlogs` only what came since the last switch or restart made with these helpers (before the first one it prints the whole log). All of these touch only the pm2 app `smartcare`. `sc_setenv` and `sc_effective` refuse to work when the live app does not run from `NEW_DIR`.

The helpers that touch the database start with the same check (`sc_need`) and refuse to run with an empty or wrong name; `sc_lic` runs the license tools in the new folder; `sc_dump` backs up one database (file mode 600); `sc_restore_copy` restores into a scratch database whose name ends `_rehearsal` or `_restoretest` and only that database's collections; `sc_restore_live` is the last resort and makes you type the live name; `sc_forget` deletes the temporary file with the address. `sc_envfile` prints the file the NEW build reads, `sc_setenv` changes one enforcement switch in that file, and `sc_effective` shows what the app code makes of the file (and refuses if a value is set in your terminal), `sc_pm_check` looks for settings made outside the file, `sc_dump` never overwrites an existing file. `sc_load` keeps the database address in plain shell variables that are NOT exported, so your deploy and restart commands (and `pm2 restart --update-env`) never see it and cannot store it. `sc_forget_env` deletes the copies of the environment file that `sc_setenv` makes. `sc_rollback_data` is the data restore of Part J, case 3 (chained: no restore without a good safety copy).

If your database address contains a database name (for example `/admin?...`), the helper moves it to `authSource` so the tools do not fail with "Cannot specify different database in connection URI and command-line option". `[tested]`

## 4. Putting a newer version live (checklist)

The go-live itself is done. Use this list for every later version, for example a fix.

- [ ] 1. The change is merged into `master`. GitHub's checks are green, or you know why they are not. (On 17 December they could not run because of a GitHub billing problem.)
- [ ] 2. In `~/smartcare-golive.sh` set `PREVIOUS` to the version that is live now (first 7 characters) and `TARGET` to the full id of the new one. Then `. ~/smartcare-golive.sh` and `sc_load`. Good: `READY`.
- [ ] 3. Ask the developer whether the new version changes stored data. If yes, they give you the steps for it; Part G was only for 17 December.
- [ ] 4. Backup, and copy it to Google Drive (C2). If the version changes stored data, also do the restore test (C3).
- [ ] 5. New folder and code (B1), settings file (D1), settings made outside the file (D1b), build (D2). The live site is not touched by any of these. The tutorial: D1 checks that the copy names the tutorial folder. A new tutorial needs no new version of the app ([`TUTORIAL.md`](TUTORIAL.md)).
- [ ] 6. Founder says "go" (D3). `sc_deploy` (D4). It puts the old version back by itself if the new one is not healthy.
- [ ] 7. First minute (D5), then the short smoke test: E1, E2, E4, E5, E7, E12. If one fails: `sc_previous` (J, case 1a).
- [ ] 8. Update "Where things stand" at the top. Keep the old folder for 7 days. If the 7-day review (Part H) is running, it starts again, unless you decide that the change cannot affect it.

What happened on 17 December 2026 (India time):

| Time | Step | Result |
|---|---|---|
| 12:47 | Switch from `71e2670` to `92101a1` | Healthy. The site did not answer for about 1.0 second |
| before 12:58 | Founder's sign-in test: master admin, firm admin, employee, an older request, a new photo, WhatsApp document, phone app | All worked |
| about 13:00 | Live data migration and compare (Part G) | 12 of 12 firms, no differences |
| 13:57 | Switch from `92101a1` to `6694f98` (PR #83) | Healthy. The site did not answer for about 1.4 seconds |

What happened on 21 December 2026 (India time):

| Time | Step | Result |
|---|---|---|
| 11:42 | Backup, copied to Google Drive | 38 collections, `smartcare-pre-deploy-8d7bca6-20261221-061244.gz` |
| 11:46 | Switch from `6694f98` to `8d7bca6` (PR #85, WhatsApp file upload) | Healthy. The break was not measured. GitHub's checks could not run (billing); both editions were built and the tests run on the developer's PC instead |

What happened on 24 December 2026 (India time):

| Time | Step | Result |
|---|---|---|
| 12:56 | PR #86 merged into `master` as `d69ad5a` | GitHub's checks ran again: 6 of 6 passed |
| 12:57 | Tutorial folder copied to the server, outside the code folders | `/var/www/smartcare-tutorial-4daa84d869e2`; the check in `TUTORIAL.md` said `OK: 319 files, build 4daa84d869e2` |
| 12:58 | Helper file set to the new version. Backup, copied to Google Drive | 38 collections, `smartcare-pre-deploy-d69ad5a-20261224-072821.gz`, 1,588,665 bytes on the server and in Google Drive |
| 12:59 to 13:02 | New folder, `npm ci`, settings copy with the `TUTORIAL_DIR` line added, `sc_pm_check`, build (B1, D1, D1b, D2) | All good: the build listed `/tutorial`, five `ok:` lines, no override found |
| 13:02 | Extra look before the switch: the new build started by hand on port 3016, then stopped | `/tutorial` answered 200, its files were served, a file that is not on the list answered 404 |
| 13:03 | `sc_deploy`: switch from `8d7bca6` to `d69ad5a` (PR #86, the tutorial) | `THE NEW VERSION IS LIVE.` The whole command, with its private check, took 7 seconds; the break itself was not measured. The automatic return was not needed |
| after 13:03 | First minute (D5), and a look from outside | `/api/health` good, no line in the log filter. The home page, `/track`, `/register` and the sign-in screen open; `/tutorial` plays in a browser with its pictures, and a chapter link opens its chapter. Nobody signed in: the short smoke test is still to do |

What happened on 25 December 2026 (India time):

| Time | Step | Result |
|---|---|---|
| 11:38 | PR #88 merged into `master` as `71287f0` | GitHub's checks: 6 of 6 passed on the PR, and the run on `master` passed. Both finished after the merge and before the switch |
| 11:41 | Backup, copied to Google Drive | 38 collections, `smartcare-pre-deploy-71287f0-20261225-061120.gz` |
| 11:42 to 11:45 | New folder, `npm ci`, settings copy, `sc_pm_check`, build (B1, D1, D1b, D2) | All good: the copy is the same as the live file, with one `TUTORIAL_DIR` line and its folder found; the build listed `/tutorial`, five `ok:` lines; no override found |
| 11:45 | `sc_deploy`: switch from `d69ad5a` to `71287f0` (PR #88, the on-site ticket form) | `THE NEW VERSION IS LIVE.` The whole command, with its private check, took 5 seconds; the break itself was not measured. The automatic return was not needed |
| after 11:45 | First minute (D5), and a look from outside | `/api/health` good, no line in the log filter. `/`, `/home`, `/track`, `/register` and `/tutorial` answer 200. Nobody signed in: the new form was not opened on the live site, and the short smoke test is still to do |

What happened on 26 December 2026 (India time):

| Time | Step | Result |
|---|---|---|
| before 18:30 | A look at the live Tally database, reading only, before the merge | It showed what the first version of PR #89 did not handle: a collection named `smart-care`, the old importer's own serial-number index, collection names that differ from the firm names (`rkdk`, `zoel_india`, `yash`), and two firms whose books come from one Tally. All four were fixed in the PR before it was merged |
| 18:34 | PR #89 merged into `master` as `7d289ec` | GitHub's checks: 6 of 6 passed on the PR's last commit. The first run had one failing test (a list of routes that do not use a user session); the two new addresses were added to it |
| 18:35 | Helper file set to the new version (the file as it was is `~/smartcare-golive.sh.before-7d289ec`). Backup, copied to Google Drive | 38 collections, `smartcare-pre-deploy-7d289ec-20261226-130517.gz`, 1,612,095 bytes on the server and in Google Drive. Also the Tally database, 6 collections, `smartcare-tally-pre-connector-20261226-130517.gz`, 9,727,882 bytes in both places |
| 18:36 to 18:39 | New folder, `npm ci`, settings copy, `sc_pm_check`, build (B1, D1, D1b, D2) | All good: the copy is the same as the live file, with one `TUTORIAL_DIR` line and its folder found; the build listed the two connector addresses and `/tutorial`, five `ok:` lines; no override found |
| 18:39 | Extra look before the switch: the new build started by hand on port 3016, then stopped | Healthy. Both connector addresses answered 401 "Invalid or revoked connector token" without a good token, the admin address 401 without a sign-in, `/` and `/tutorial` 200 |
| 18:40 | `sc_deploy`: switch from `71287f0` to `7d289ec` (PR #89, the Tally Connector) | `THE NEW VERSION IS LIVE.` The whole command, with its private check, took 8 seconds; the break itself was not measured. The automatic return was not needed |
| after 18:40 | First minute (D5), and a look from outside | `/api/health` good, no line in the log filter. `/`, `/home`, `/track`, `/register` and `/tutorial` answer 200. Through Cloudflare both connector addresses answer 401 without a good token, also for a request of 1.9 MB (the connector sends at most 2 MB at a time). Nobody signed in, and no connector is connected yet |

What happened on 28 December 2026 (India time):

| Time | Step | Result |
|---|---|---|
| 12:58 | PR #91 merged into `master` as `5c7a34d` | GitHub's checks: 6 of 6 passed on the PR, and the run on `master` passed before the switch |
| 13:02 | Helper file set to the new version (the file as it was is `~/smartcare-golive.sh.before-5c7a34d`). Backup, copied to Google Drive | 40 collections, `smartcare-pre-deploy-5c7a34d-20261228-073258.gz`, 1,625,459 bytes on the server and in Google Drive |
| about 13:05 | New folder, `npm ci`, settings copy, `sc_pm_check`, build (B1, D1, D1b, D2) | All good: the copy is the same as the live file, with its tutorial folder found; the build listed `/warranty` and its addresses, five `ok:` lines; no override found |
| 13:07 | Extra look before the switch: the new build started by hand on port 3016, then stopped | Healthy. `/warranty` 200, no brand listed, an unknown brand 404, the brand screens' address 401 without a sign-in, the connector address 401 without a token |
| 13:07 | `sc_deploy`: switch from `7d289ec` to `5c7a34d` (PR #91, Brand Warranty) | `THE NEW VERSION IS LIVE.` The whole command, with its private check, took 6 seconds; the break itself was not measured. The automatic return was not needed |
| after 13:07 | First minute (D5), and a look from outside | `/api/health` good, no line in the log filter. `/`, `/home`, `/track`, `/register`, `/tutorial` and `/warranty` answer 200; in a browser `/warranty` says "No brand can be checked here yet." Nobody signed in |

The second switch on 28 December 2026 (India time):

| Time | Step | Result |
|---|---|---|
| 18:10 | PR #93 merged into `master` as `2a5de70` | GitHub's checks: 6 of 6 passed on the PR |
| 18:10 | Helper file set to the new version (the file as it was is `~/smartcare-golive.sh.before-2a5de70`). Backup, copied to Google Drive | 45 collections, `smartcare-pre-deploy-2a5de70-20261228-124034.gz`, 1,632,654 bytes on the server and in Google Drive |
| 18:11 to 18:13 | New folder, `npm ci`, settings copy, `sc_pm_check`, build (B1, D1, D1b, D2) | All good: the copy is the same as the live file, with its tutorial folder found; the build listed `/api/warranty/lookup`, five `ok:` lines; no override found |
| 18:13 | Extra look before the switch: the new build started by hand on port 3016, then stopped | Healthy. The pages 200, one brand listed, the dashboards' warranty address 401 without a sign-in |
| 18:13 | `sc_deploy`: switch from `5c7a34d` to `2a5de70` (PR #93) | `THE NEW VERSION IS LIVE.` The whole command, with its private check, took 9 seconds; the break itself was not measured. The automatic return was not needed |
| after 18:13 | First minute (D5), and a look from outside | `/api/health` good, no line in the log filter. `/`, `/home`, `/track`, `/register`, `/tutorial` and `/warranty` answer 200; `/warranty` offers the brand Zoel India. Nobody signed in |

The switch on 30 December 2026 (India time):

| Time | Step | Result |
|---|---|---|
| 16:41 | PR #95 merged into `master` as `2fe0c81` | GitHub's checks: 6 of 6 passed on the PR |
| 16:41 | Helper file set to the new version (the file as it was is `~/smartcare-golive.sh.before-2fe0c81`). Backup, copied to Google Drive | 45 collections, `smartcare-pre-deploy-2fe0c81-20261230-111117.gz`, 1,650,362 bytes on the server and in Google Drive |
| 16:41 to 16:45 | New folder, `npm ci`, settings copy, `sc_pm_check`, build (B1, D1, D1b, D2) | All good: the copy is the same as the live file, with its tutorial folder found; five `ok:` lines; no override found |
| 16:45 | Extra look before the switch: the new build started by hand on port 3016, then stopped | Healthy. The pages 200, the contacts and service request addresses 401 without a sign-in |
| 16:45 | `sc_deploy`: switch from `2a5de70` to `2fe0c81` (PR #95) | `THE NEW VERSION IS LIVE.` The whole command, with its private check, took 5 seconds; the break itself was not measured. The automatic return was not needed |
| after 16:45 | First minute (D5), and a look from outside | `/api/health` good, no line in the log filter. `/`, `/home`, `/track`, `/register`, `/tutorial` and `/warranty` answer 200. Nobody signed in |

## 5. What users and you will see right away

These apply since 17 December 2026 (they follow `LIMITS_ENFORCEMENT=on`). Turning `ENTITLEMENTS_ENFORCEMENT` on later adds more (Part I).

For firms and their staff:
1. A firm whose subscription ended gets 5 days of grace (as before), then 30 days of read-only (view and export only), then is blocked. Before, it was blocked after day 5. (`lib/entitlements/lifecycle.ts:60-82`, `templates.ts:13`.)
2. The system no longer switches a firm's users off when the firm expires. Users the old code already switched off stay off. You re-enable them by hand when you renew the firm (your decision of 11 December 2026; G2 says how). The migration records who was switched off (`legacyExpiryDeactivation`).
3. The monthly request cap counts the real requests of the calendar month (India time). A firm stuck by an old counter can work again (`limits.ts:139`).
4. A subscription runs to the end of its expiry day (India time). Less than a day more.
5. Service-centre organisations never expire.
6. The web "Add employee" button for Basic firms stops at 2, as the server always did. Rejected employees no longer count.
7. A firm with the Tally module on but no Tally collections sees a "not connected" notice instead of an error tab.
8. Firm admins get a "My plan" page. Master admin gets tabs Plans, Limit alerts, Audit log, Licenses. The firm button "Plan & access" opens the tabs "Plan and features", "Payments" and "Tally". A service-centre card has "Subscription" (end date, Tally, Payments) and "Switched-off staff".
9. New uploads are stored in a folder per firm (`<type>/<firmId>/...`). Old files and links are unchanged.
10. The WhatsApp inbox shows images and audio in the page. A customer's file shows a "Download" link and is only downloaded, never opened in a tab (#78 on top of #74). This was live before 17 December.

For the public and Cloudflare:
11. New public addresses: `/api/health` (not rate limited; version, database, storage, edition), `/api/instance` (60 a minute per client), `/api/directory/<code>`, `/api/licenses/status` (60 an hour).
12. New web pages that do nothing on the SaaS and are not linked: `/license`, `/license-problem`, `/setup`, `/recover`, `/connect`. Their APIs answer 404. `/not-included` is different: it is the "not in your plan" page. A user sees it after opening a saved link to a feature that is switched off for the firm. That is correct.
13. The monthly reset cron `/api/cron/reset-monthly-counts` answers 200 "nothing to reset". Remove its line from the crontab ("What is left to do").
14. Every API answer has an extra header `X-SC-Entitlements-Version`.

For service centres and payments:

15. The service-centre settings form no longer shows Tier and WhatsApp (they do nothing for a service centre); it keeps the end date and Tally.
16. A payment for a service centre extends its end date but switches nobody on or off. Nobody is switched on by a payment, on the old build or the new one (the old payment screen only recorded the payment and moved the end date), so a locked centre stays locked after paying. To switch people on, use "Switched-off staff" (J, case 1).
17. A payment of 0 or less, a duration that is not a whole number from 1 to 120 months, or a payment mode that is empty or longer than 40 characters is refused with a message.

Not part of this deploy: the Android change that hides the Transactions tab from firm admins (next store release).

## Part A. Before the day

**Status: done for 17 December.** Node 20.19.4, all tools present, replica set `rs0`, no storage address set, 0 firms with a bad expiry date, 0 firms without a saved tier. For a later version, skip this part unless the server or its settings changed.

### A1. Decisions on record

- [ ] Read DECISIONS 2026-12-10 and 2026-12-11 (5 days grace, 30 days read-only, users never switched off by expiry, no automatic re-enabling, Basic employee cap 2). Section 5 is the release note.
- [ ] Founder approves section 5 as the release note: ____________  date: ________

### A2. Facts about the server **[READ ONLY]**

- [ ] `node -v` in the folder the app runs from. Good: 20.19 or newer. (The 75 new packages are plain JavaScript; none runs an install script; `canvas` and `bcrypt` are unchanged.)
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
- [ ] `git -C "$OLD_DIR" rev-parse --short HEAD`. Good: the same id as `PREVIOUS`. If not, tell the developer before you go on.
- [ ] Git access from the VPS (read-only, changes nothing). `[tested]`

```
git ls-remote "$REPO_URL" HEAD
```

  Good: one line with a hash. An error or a password prompt: fix the access first (deploy key or login) and ask the developer. Nothing is downloaded yet.

### A3. Storage check **[READ ONLY]** `[tested]` (production, 17 December: no output, which is good)

Prints only these storage lines, never keys. It reads the file of `PREVIOUS`, which is the live one until the switch. After a switch the live site reads `$ENV_NEW`: put that name in the command instead (in A5 too).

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

This block goes at the END of `~/smartcare-golive.sh` (so every new terminal has it). Then `. ~/smartcare-golive.sh` and `sc_load`. All of it only reads. `[tested]` against a throwaway database with an expired firm, a locked firm, a service centre at risk, a locked service centre, a firm with no tier and a bad date.

```
# Read-only questions to the database. Paste at the END of ~/smartcare-golive.sh. They change nothing.
sc_q_firms() { sc_mongosh 'db.getSiblingDB(process.env.PROD_DB).firms.find({}, { name: 1, type: 1 }).sort({ name: 1 }).toArray().forEach(f => print(f._id.toHexString() + " | " + (f.type === "service-center" ? "SERVICE CENTRE" : "FIRM") + " | " + f.name))'; }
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

**A4b. Who is exposed if you go back to `71e2670`, and who is locked already.** `sc_q_exposure`. Firms and service centres more than 5 days past expiry:
- `AT RISK` (some users still on): the OLD build locks the whole firm at the next sign-in of any of its users, and the lock stays when you go forward again.
- `ALREADY LOCKED` (all users off): stays locked after the deploy. Nothing in the deploy switches them on. You re-enable them after the deploy (G2).
- The line "switched off on purpose?" appears only for firms more than 5 days past expiry that still have users on, and names the users who are off there. Staff switched off on purpose in other firms are not listed; ask the firm if in doubt. Remember them. The OLD settings save would switch them on again.

Service centres are included here on purpose: the usage report skips them, and the migration does not record them.

- [ ] List read. Firms at risk: ____  service centres at risk: ____  firms already locked: ____  service centres already locked: ____
- [ ] Decision on record: there is no safe change to make before the deploy. Giving a service centre a future date would need the OLD settings save, which switches on every user, including staff you switched off. So the plan is: keep any return to `71e2670` short (Part J, case 1b) and, if you can, avoid it while any `AT RISK` line exists. Going back to the version before (case 1a; on 17 December `92101a1`, today `8d7bca6`) locks nobody. Founder: ____________

### A5. Client address **[READ ONLY]**

- [ ] `grep -n '^CLIENT_IP_HEADER=' "$ENV_LIVE"`. Good: `CLIENT_IP_HEADER=cf-connecting-ip`. Checked on 17 December: it is set, and port 3005 did not answer from outside. The web server (Apache) can still be reached without Cloudflare, so a caller who does that can fake the address that rate limits use. Not a blocker; Part K has it as later work.

### A6. Firms with no saved tier **[READ ONLY]** `[tested]`

The old code did not cap a firm whose `subscriptionTier` is missing. The new code treats it as Basic (`templates.ts:67`): 2 employees, 100 requests a month. Run `sc_q_notier`.

Good: `0 firm(s) with no saved plan tier`. If it lists firms, a line ending `OVER 2` or `AT OR OVER 100` is a firm that will notice at once: it cannot add another employee, or new requests are refused once the month's count reaches 100. Existing staff and data are not touched. Decide for each such firm whether it should be Basic or Advanced and set it after the deploy in master admin, Firms, "Plan & access", tab "Plan and features" (an audited action). Do not set it in the OLD screen (it also changes users).

- [ ] No-tier firms: none, or decided: ____________  Founder: ____________

### A7. Cloudflare

- [ ] No rule is needed. Check that none blocks `/api/me/*`, `/api/meta/*`, `/api/health`, `/api/instance` (the smoke test shows it).

## Part B. Rehearsal on a COPY of the data

**Status: done on 17 December 2026** on a copy of the live data: no errors, 12 firms before and after, no differences. The copy was deleted. For a later version you need only B1 (the new folder), unless it changes stored data.

Goal: run the report, the migration and the compare on a copy, and read the output with a calm head. The app is not started. Never start the app against the copy with the real environment: it would use the real WhatsApp and storage keys.

The copy is a database on the same MongoDB server whose name ends in `_rehearsal` (the tools print the name and make you type it). Another computer is possible, but not covered here.

### B1. The new folder, with the code **[WRITES: a new folder only]**

This is the folder the new version will run from. `[tested]` on the VPS on 17 December (`npm ci` took 31 seconds).

- [ ] Founder OK: ____________  date: ________

```
test ! -e "$NEW_DIR" && git clone "$REPO_URL" "$NEW_DIR"
cd "$NEW_DIR" && git fetch origin && git checkout --detach "$TARGET" && git rev-parse HEAD && sc_target_ok && npm ci --include=dev
```

Good: the first line makes the folder. (If it already exists, that line does nothing and the second line still runs; `sc_target_ok` then stops it if it is the folder of the live site.) `git rev-parse HEAD` starts with your target id, `OK: ... contains Releases 1 to 3 and their fixes.` is printed (a `STOP.` there means the wrong commit), and `npm ci` ends without errors (it needs the same system libraries as today for `canvas`; nothing new is native). On 24 December `npm ci` also printed lines starting `npm warn install-scripts` that name `esbuild` and `unrs-resolver`: they are warnings, not errors. The build and the checks after it were good, and `canvas` and `sharp` loaded in the new folder. If any line fails: stop, nothing live has changed.

### B2. Make the copy **[READ ONLY on production]** `[tested]`

- [ ] Founder OK to read production for the copy: ____________  date: ________

```
sc_load
sc_dump "$HOME/smartcare-rehearsal-$(date +%Y%m%d-%H%M%S).gz"; sc_forget
```

Good: `done dumping ...` for each collection, no error. Then `sc_forget` (removes the temporary file with the address) and `ls -l "$HOME"/smartcare-rehearsal-*.gz` shows a file that is not empty and starts with `-rw-------`.

### B3. Restore into the rehearsal database **[WRITES the rehearsal database only]** `[tested]`

```
sc_restore_copy smartcare_rehearsal "$HOME/<the file name>"
sc_counts "$PROD_DB"; sc_counts smartcare_rehearsal
```

`<the file name>` is the whole name from `ls -l`, without the folder.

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

**Status: done on 17 December 2026.** The two backups are listed in "Where things stand". The first one was restored into a test database and matched the live data. A nightly backup also goes to Google Drive. For a later version: do C2 again.

### C1. Pick the time

- [ ] A quiet hour. Staff told. The only planned break is the switch in D4. On 17 December it took 1.0 and 1.4 seconds.

### C2. Backup **[READ ONLY on production]** `[tested]`

- [ ] Founder sign-off to take the backup: ____________  date: ________

```
sc_load
sc_dump "$HOME/smartcare-pre-golive-$(date +%Y%m%d-%H%M%S).gz"
ls -l "$HOME"/smartcare-pre-golive-*.gz
sc_forget
```

- [ ] Good: `done dumping` for every collection, no error, a non-empty file whose mode starts `-rw-------`. `sc_dump` never overwrites: if it says the file exists, you already have that backup; run it again and it makes a new name. If a dump fails: do not deploy. Write the file name: ____________
- [ ] Copy the file off the VPS: `rclone copy "$HOME/<the file name>" gdrive:MongoDB_Backups`, then `rclone ls gdrive:MongoDB_Backups | grep smartcare-pre`. Good: the file is listed with the same size as in `ls -l`.
- [ ] Storage files (photos, PDFs) are not in this dump. The new build never deletes or renames them, so the dump is enough. If you already snapshot the MinIO disk, take one now too. The Tally database: until 26 December it was only read. Since a connector can write to it, back it up too before a version that changes how bills are stored (the nightly backup covers it otherwise).

### C3. Restore test **[WRITES a scratch database only]** `[tested]`

A backup you have not restored is a hope.

```
sc_restore_copy smartcare_restoretest "$HOME/<the file name>"
sc_counts "$PROD_DB"; sc_counts smartcare_restoretest
sc_drop_scratch smartcare_restoretest
sc_forget
```

`<the file name>` is the whole name from C2, for example `smartcare-pre-golive-20261217-071651.gz`.

- [ ] Good: `0 document(s) failed`, and `firms`, `users`, `serviceRequests` match. If not: take a new backup; do not deploy on an untested backup.
- [ ] Founder: backup restored OK ____________  date: ________

### C4. Notes

- [ ] `sc_livedir` prints the folder the live app runs from. Good: the same as `$OLD_DIR`. That folder is kept and will NOT be deleted.
- [ ] Open `https://smarttcare.com/` and sign in once, so you know what normal looks like.

## Part D. Build and switch **[WRITES TO PRODUCTION]**

**Status: done twice on 17 December 2026** (section 4 has the times). For a later version: do D1 to D5 again.

- [ ] Founder sign-off to deploy: ____________  date: ________

### D1. Environment file for the NEW folder

The new folder gets its OWN copy of the live file. You edit the copy, never the live file, so going back stays safe. Copy it (mode 600, never print it), then check the copy.

```
if [ "$ENV_NEW" = "$ENV_LIVE" ]; then echo "STOP. TARGET and PREVIOUS are the same version."; else ( umask 077; cp -n "$ENV_LIVE" "$ENV_NEW" ) && ls -l "$ENV_NEW"; fi
```

Good: one line starting `-rw-------`. (On 24 December `cp` also printed `warning: behavior of -n is non-portable`. That is harmless: the copy was made.) The live file has held the four switch lines since 17 December, so they come along with the copy. The next command prints them. Leave their values as they are: they are what the live site uses now. (Only if none is there, it adds them with the values of 17 December.)

```
[ -f "$ENV_NEW" ] && { grep -nE '^(SMARTCARE_EDITION|LIMITS_ENFORCEMENT|ENTITLEMENTS_ENFORCEMENT|BUSINESS_TIMEZONE)=' "$ENV_NEW" || printf '\nSMARTCARE_EDITION=saas\nLIMITS_ENFORCEMENT=on\nENTITLEMENTS_ENFORCEMENT=shadow\nBUSINESS_TIMEZONE=Asia/Kolkata\n' >> "$ENV_NEW"; }
```

Check the copy. The first command must print four lines, the same as in the live file; the second must print NOTHING (good: no output):

```
grep -nE '^(SMARTCARE_EDITION|LIMITS_ENFORCEMENT|ENTITLEMENTS_ENFORCEMENT|BUSINESS_TIMEZONE)=' "$ENV_NEW"
grep -oE '^(STORAGE_USE_SSL|STORAGE_PUBLIC_URL|LICENSE_SIGNING_KEY|LICENSE_SIGNING_KEY_FILE|LICENSE_SIGNING_KID|SMARTCARE_INSTANCE_CERT|SMARTCARE_LICENSE_FILE|SETTINGS_ENCRYPTION_KEY)=' "$ENV_NEW" | tr -d '='
```

`[tested]` on the VPS. If the second command prints a name, remove that line from the COPY unless the developer told you to keep it. The live file is not touched.

The tutorial line. The settings file of `d69ad5a` holds one `TUTORIAL_DIR=` line, so while that version (or a later one) is the live one, the line comes along with the copy. A file from before 24 December has no such line: after a way back to `8d7bca6` or older (Part J), the copy for the next version will not have it either. This prints the line and checks the folder it names (it only reads):

```
grep -n '^TUTORIAL_DIR=' "$ENV_NEW"; T="$(grep '^TUTORIAL_DIR=' "$ENV_NEW" | tail -n 1 | cut -d= -f2- | tr -d '"\r')"; [ -n "$T" ] && [ -f "$T/build.json" ] && echo "tutorial folder found: $T" || echo "NO TUTORIAL FOLDER"
```

Good: exactly one `TUTORIAL_DIR=` line, then `tutorial folder found: ...`, and the folder is the one in "Where things stand" (row "Tutorial files"). If it names an older tutorial folder, change the line in the COPY by hand.
- `NO TUTORIAL FOLDER` and no line printed: the copy has no tutorial line. The site will still work, but `/tutorial` will say "not available". Add the line before the switch: [`TUTORIAL.md`](TUTORIAL.md), "First time", steps 2 and 3 (the folder is already on the server: step 1 is not needed).
- `NO TUTORIAL FOLDER` under a printed line: the folder is missing or not complete, or the line is not plain. Write it as `TUTORIAL_DIR=/the/folder`, with no quotes, no space and no comment after it. Then use the folder check in `TUTORIAL.md`, step 2.
- Two lines: the app uses the LAST one, and so does this check. Remove the other line from the COPY by hand.

`[tested]` on the VPS on 24 December, after the switch: with the live file (one line, folder found) and with the older folder's file, which has no such line (`NO TUTORIAL FOLDER`). Two lines, quotes and other forms were tried only on a development PC, with stand-in files.

After the switch, every later change of a switch (Parts I and J) goes to `ENV_NEW` through `sc_setenv`: the running build reads the copy in its own folder, not the old file.

`/api/health` may show the version `0.1.0` or `unknown` (it comes from the package version when started through npm, and from `SMARTCARE_APP_VERSION` otherwise). It is not a commit id. To know what runs, use `git rev-parse HEAD` in the folder.

- [ ] Good: four lines present in the copy; the second command printed nothing; one tutorial line and its folder found. Founder: ____________

### D1b. Settings made outside the file (look BEFORE the switch)

A value set in the process environment beats the `.env` file: a value exported in a terminal, stored by pm2, written as `Environment=` in a systemd unit, or listed under `environment:` in Docker. If `ENTITLEMENTS_ENFORCEMENT` or `LIMITS_ENFORCEMENT` is set there, then Part I and the emergency switch-off (J, case 5) would change the file and do nothing, and `sc_effective` alone would not show it. Look now, so you find it early:

```
sc_pm_check
```

Good: a last line `ok: no override found by this check`. `NOT FULLY CHECKED: ...` (exit code 2) is NOT a clean result: it lists what could not be looked at, and you must read that tool's settings yourself. A line starting `WARNING:` or `OVERRIDE FOUND` means a problem. It looks in this terminal, in pm2 (`pm2 jlist`, only the two names), in systemd (`systemctl cat`, and the `EnvironmentFile=` files), in Docker (`docker inspect`, only the two names), and, on Linux, in what the process listening on `APP_PORT` was started with (`/proc/<pid>/environ`). Only the two names are printed, never other values. `[tested]` on the VPS on 17 December with the real pm2 and the real `/proc`: no override found. Your app runs under pm2; the systemd and Docker parts matter only if that ever changes. `sc_deploy` starts the app with a clean environment, so it cannot store a value from your terminal.

How to read the process lines (Linux): `/proc/<pid>/environ` is what the process was started with. Values that Next.js loads from the `.env` file are set later inside the process and do not appear there (the start command runs in one process, no child, in the Next.js version used here). So `ok: the app was started without X (its value comes from the file)` is the normal good answer. `ok: ... the same value as the file` cannot tell the two sources apart, which is harmless. A line starting `WARNING:` means the process started with a value that differs from the file: an override, or a process started before you edited the file.

If an override is found, remove it AT ITS SOURCE, then run `sc_pm_check` again:
- This terminal: `unset ENTITLEMENTS_ENFORCEMENT LIMITS_ENFORCEMENT`. The running app keeps its old value until `sc_restart`. Also `grep -n ENFORCEMENT ~/.bashrc ~/.profile ~/.bash_profile 2>/dev/null` and remove such lines.
- pm2: `unset` is NOT enough, and `pm2 restart --update-env` does not remove a stored name (it would even store one from your terminal). Start the app again with a clean environment: `sc_start_from "$(sc_livedir)"` (about 2 seconds of downtime).
- systemd: delete the `Environment=` lines (`sudo systemctl edit --full <unit>`), and delete the names from any `EnvironmentFile=` the check printed (unless that file is your `ENV_NEW`). Then `sudo systemctl daemon-reload` and `sc_restart`.
- Docker: delete them from `environment:` or the `env_file:` in your compose file, then `docker compose up -d --force-recreate`.
- If you cannot remove it: do not rely on `sc_setenv`. Ask the developer to change the value at that source.

- [ ] No override, or removed. Founder: ____________

### D2. Build in the new folder `[tested]` on the VPS with the production settings

The settings copy is now in place (the build needs the database address and so on). `npm ci` was done in B1. The build runs at low priority with a memory limit, so the live site stays fast.

```
cd "$NEW_DIR" && git rev-parse HEAD && sc_target_ok && systemd-run --quiet --scope -p MemoryMax=3G -p MemorySwapMax=1G -p CPUWeight=10 nice -n 15 npm run build:saas && npm run check:edition-build -- saas
```

Good:
- `git rev-parse HEAD` starts with your target id and `OK: ... contains Releases 1 to 3 and their fixes.` is printed.
- The build ends with the route list and `ƒ Proxy (Middleware)` (52 to 57 seconds on the VPS; the live site answered normally the whole time).
- `check:edition-build` prints five `ok:` lines and no `FAIL`. It proves the build is the SaaS build.

If any step fails: stop. Nothing live has changed. Send the error text.

### D3. Last look before the switch

- [ ] Backup done and copied to Google Drive (C2). If this version changes stored data: also restored (C3). Old folder kept. Environment copy checked (D1). Build checked (D2).
- [ ] Founder: go: ____________  time: ________

### D4. Switch **[WRITES TO PRODUCTION]**

```
sc_deploy
```

What it does, in this order:
1. Stops with `STOP.` if the live app does not run from `OLD_DIR`, or the new folder has no finished build.
2. Starts the new build privately on port 3016 and checks it. If that fails, the live site is not touched.
3. Replaces the pm2 app `smartcare` with one that runs from the new folder, waits until it is healthy, and saves it for a server restart.
4. If the new version is not healthy within 30 seconds, it starts the old one again by itself. Wait for the last line; that can take up to two minutes.

Good: `THE NEW VERSION IS LIVE.` The same steps were used for both switches on 17 December, and `sc_deploy` itself, as printed in section 3, made the switch on 24 December. The automatic return was not needed on the live site; it was tested only with stand-in programs (Appendix 5).

### D5. First minute `[tested]` on the live site

- [ ] First prove the log command works: `sc_newlogs | tail -5`. Good: normal lines (for example `Ready in ...ms`). If it prints nothing or an error, do not rely on any filter below.
- [ ] Then: `sc_newlogs | grep -nE 'Error|\[entitlements\] error|\[migrations\]' | grep -vE 'invalid subscriptionExpiryDate|Server Reference ID'`. Good: no output (there are no migrations on the SaaS). Two known lines are left out on purpose: `invalid subscriptionExpiryDate` (A4a) and `The Server Reference ID did not match the expected format`, which comes from odd requests sent by strangers. It is harmless and was already in the log before 17 December's switch.
- [ ] `curl -s https://smarttcare.com/api/health` Good: `{"ok":true,...,"edition":"saas","db":"ok","storage":"ok","license":"n/a"}`.
  - `"edition":"single-firm"` or `"license":"problem"`: WRONG BUILD. Go back now: `sc_previous` (Part J, case 1a).
  - `"storage":"down"`: the file storage does not answer, or its settings are wrong. Run the A3 command with `$ENV_NEW` in place of `$ENV_LIVE`, and read `sc_newlogs`. If the settings are the same as in the old folder, going back will not help: call the developer. Otherwise, not fixed in 10 minutes: roll back.
  - `"db":"down"`: check the address in `$ENV_NEW` (the file the new build reads), then roll back.
- [ ] `curl -s -o /dev/null -w '%{http_code}\n' https://smarttcare.com/tutorial` Good: `200`. `404`: only the tutorial is not being served; the rest of the site is fine, so do NOT roll back for this. Use [`TUTORIAL.md`](TUTORIAL.md), "If /tutorial says not available". `[tested]` on the live site on 24 December (`200`).
- [ ] Founder: new build is live: ____________  time: ________

## Part E. Smoke test **[READ ONLY unless marked]**

**Status on 17 December 2026:** the Founder signed in as master admin, firm admin and employee, opened an older request with its file, uploaded a new photo, downloaded a WhatsApp document and used the phone app: all worked. That was on `92101a1`, before the second switch at 13:57. `/register` and `/track` open. Not checked on the live site: E3 signed in, E6, E9, E13 and E14.

"Roll back" in this part means `sc_previous` (Part J, case 1a).

In order. Use a test firm for anything that creates data. About 20 minutes. The SHORT test (section 4, step 7) is E1, E2, E4, E5, E7, E12.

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
- [ ] E11. `/register` and `/track` open as before. `/tutorial` opens and plays: pictures show behind the steps. The Tutorial button is on the public header (`/home`) and at the top right of the sign-in screen.
- [ ] E12. Log check. First the positive control: `sc_newlogs | tail -3` shows normal lines. Then `sc_newlogs | grep -nE '\[entitlements\] error|\[entitlements\] unmapped' | grep -v 'invalid subscriptionExpiryDate'`. Good: no output (the known bad-date line of A4a is left out). `[storage] MINIO_USE_SSL is deprecated...` once is expected if production sets `MINIO_USE_SSL`. `[entitlements] would-deny` lines are what the 7-day review (Part H) is for.
- [ ] E13. Service centre: sign in as a service-centre test account, open its request list and one request. Good: works as before. If it does not: roll back (case 1).
- [ ] E14. **[WRITES, test service centre only]** Skip this step if there is no TEST service centre; never use a real customer. Master admin, tab Service Centers, the test centre, button "Subscription", then Payments: record a small payment (for example 1 month, mode cash). Good: the success screen appears (no error), and the centre's payment History shows it ONCE. A payment cannot be removed in the app; leave it as a test payment, and write down its date and the centre's name so it is not mistaken for a real one: ____________ . An error, or two entries: roll back (case 1) and send the log lines.

If E1 to E8 fails and you cannot see why within 10 minutes: roll back (Part J) and send the log lines.

- [ ] Smoke test passed. Founder: ____________  date: ________

## Part F. Save the support contact **[WRITES TO PRODUCTION]**

**Status: still to do.**

- [ ] Founder sign-off: ____________  date: ________
- [ ] Master admin, tab Plans, card "Support contact shown to firms". Enter company name, email, phone. Save. Good: it shows saved. Within a few minutes firm admins see it on their "My plan" page, and users see it on the "not in your plan" page. **A blocked firm does not see it:** it cannot sign in and reads only "Please contact support", without your number. Give those firms your number yourself. (Audited: see the Audit log tab.)

## Part G. Usage report, migration, compare

**Status: done on 17 December 2026. Nothing here needs to be run again.** 12 firms seen: 9 written by the migration, 3 already had a plan because "Plan & access" had been saved for them after the switch. Those 3 were not altered. A second run changed nothing. Compare: `Firms: 12 -> 12. Added 0, removed 0, changed 0.` The 35 users and 2,490 service requests were unchanged. The steps stay here as a record, and for Part J, case 1b.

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

How to re-enable a firm's users after the deploy: master admin, Firms, the firm, "Plan & access", tab "Plan and features", button "Renew or change end date". The dialog needs an end date too: enter the firm's new end date. Tick only the people who should work again, then save. **Tick them all in one go, the firm's own admin included: after a save with anyone ticked, the list is gone.** Forgot an employee? The firm's admin can switch them on (tab Employees, the pencil on the card, Status: Active, "Save Changes"). Do not use tab "Firm Admins", "Edit Admin" for this: saving there with Status Active switches on EVERY employee of the firm, also those switched off on purpose. For a service centre use "Switched-off staff" (J, case 1b).

- [ ] Report read; each surprise understood. Founder: ____________  date: ________

### G3. Migration dry run **[READ ONLY]** `[tested]`

- [ ] Founder sign-off for the dry run: ____________  date: ________

```
sc_lic lic:migrate-r1 --db "$PROD_DB" --out "$REPORTS/migrate-dry-run"
```

The default is a dry run and writes nothing. Good: `Mode: dry run (no writes)`, the totals, then `Dry run: nothing was written. Add --execute to apply.` Check:
- `firmsSeen` equals the firms that are not service centres; `serviceCentersSkipped` equals the service-centre count.
- `entitlementsWritten` plus `alreadyMigrated` equals `firmsSeen`. A firm counts as already migrated as soon as its "Plan & access" screen was saved on the new build.
- `templatesCreated` lists five plans: `legacy-basic`, `legacy-advanced`, `basic`, `pro`, `enterprise` (empty if you already opened the Plans tab; that is fine).
- `deactivationsRecorded` equals the number of firms (not service centres) that the old rule locked, all users off.
- `countersSeeded` is at most `firmsSeen`. Firms that already have a counter for this month are left out.

Anything else: stop and ask. Nothing was written. (If A4a listed a bad-date firm, a line `[entitlements] error invalid subscriptionExpiryDate ...` is printed here too: known, ignore it.)

### G4. Migration, execute **[WRITES TO PRODUCTION]** `[tested]`

What it writes: five plan documents (`planTemplates`); on each firm without one, a plan and entitlements block; one counter per firm for this month (`usageCounters`); a note on firms whose users the old rule switched off; one audit entry per changed firm (`entitlementAudit`). It never writes to `users`. A second run changes nothing. It was not timed on real data; use the rehearsal time.

- [ ] Backup from Part C is the latest and tested. Dry run reviewed.
- [ ] **Founder sign-off to EXECUTE: ____________  date: ________**

```
sc_lic lic:migrate-r1 --db "$PROD_DB" --execute
echo "exit code: $?"
```

Good: `Mode: EXECUTE (writes)`, the same totals as the dry run, exit code 0. If it stops half way: run it again; it skips what is done. If it keeps failing: stop and send the text.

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

**Status: running.** It started on 17 December 2026, 13:57 India time, and ends on 24 December 2026, 13:57. At the start the log held no `[entitlements]` lines at all.

**To decide, Founder.** Two newer versions went live inside this window: `8d7bca6` on 21 December (WhatsApp file upload) and `d69ad5a` on 24 December at 13:03, 54 minutes before the end (the tutorial). By section 4, step 8, the 7 days start again after a new version, unless you decide that the change cannot affect these rules. What `d69ad5a` changed: only `/tutorial`, a public page, and two buttons. It changed no plan, limit or feature rule (the files: `lib/tutorial.ts`, `app/tutorial`, the public header and the sign-in form). A third version, `71287f0`, went live on 25 December, after the window had ended: it changed only the layout of the on-site ticket form (`components/modals/on-site-ticket-form-modal.tsx`), no plan, limit or feature rule. `7d289ec` (26 December, Tally Connector) and `5c7a34d` (28 December) followed. `5c7a34d` does touch the feature rules: it adds one feature that is off for every firm until switched on, and the server refuses it itself, also in shadow mode. `2a5de70` (28 December, the button in the dashboards) changed no plan, limit or feature rule. `2fe0c81` (30 December, the contact number fix) changed no plan, limit or feature rule. Decision: ____________  date: ________

- [ ] Founder sign-off for the window: ____________  date: ________

In shadow mode the server only writes log lines for the new module rules and refuses nothing. (The web screens already hide switched-off features, so most lines will come from the phone app or an open old page.) Once a day, after loading the helper file:

```
sc_logs | tail -3
sc_logs | grep -F "[entitlements] would-deny"
sc_logs | grep -F "[entitlements] would-skip"
sc_logs | grep -F "[entitlements] error" | grep -v "invalid subscriptionExpiryDate"
sc_logs | grep -F "[entitlements] unmapped route"
```

The lines name a firm only by its id (`firm=...`). `sc_q_firms` prints every id with its type and name; it only reads.

First line: the positive control. Normal lines must appear, or the filters below prove nothing. `sc_logs` prints the whole log, so each day shows the earlier days too: look at what is new. `[tested]` on the live log. Log strings: `lib/entitlements/guard.ts:92`, `firm-checks.ts:68,84`, `fail-open.ts:7`, `lib/handlers/api-handler.ts:148`.

What counts as unexpected:
- Any `would-deny` with `role=` a firm role (`firmAdmin`, `employee`, `engineer`, `branchManager`) for a firm with every feature on. That is a surprise.
- Three firms have features switched off on purpose since 17 December (Master admin, Audit log shows which). A `FEATURE_DISABLED` line for one of them means someone there still uses a feature you switched off, and will be refused after Part I. Decide for each: switch the feature back on, or tell the firm.
- Any `would-deny` with `role=service-center`, for example `FEATURE_DISABLED` where a service centre calls a route meant for firm admins (QA saw this). In shadow nothing is refused, but with enforcement on it WOULD be refused. Every one must be explained by the developer before Part I. A service centre's admin appears as `role=firmAdmin`, so look up every `firm=` id with `sc_q_firms`: an id marked `SERVICE CENTRE` counts as a service-centre line.
- A line `[entitlements] error invalid subscriptionExpiryDate ...` is the known bad-date line (A4a): ignore it. Any other `error where=` (the check failed and the request was allowed anyway) and any `unmapped route` (an API route missing from the module table).
- `would-skip` lines are things enforcement would skip silently (a WhatsApp message or a PDF action). Send the first ones; expect few.

What to send, and how: save each day's lines to a file and send the file to the developer (they hold firm ids, routes and roles, no passwords or phone numbers):

```
( umask 077; sc_logs | grep -F "[entitlements]" > "$REPORTS/shadow-day-1.txt" ); wc -l "$REPORTS/shadow-day-1.txt"
```

Copy it to your computer with `scp` (or paste the lines into your message) together with the day, the count per kind, and any support message that day. If a fix needs a redeploy, the 7 days start again, unless you decide that the fix cannot affect these rules.

| Day | Date | would-deny unexpected | would-skip unexpected | error / unmapped | Sent to developer (yes/no) |
|---|---|---|---|---|---|
| 1 | 18 December | | | | |
| 2 | 19 December | | | | |
| 3 | 20 December | | | | |
| 4 | 21 December | | | | |
| 5 | 22 December | | | | |
| 6 | 23 December | | | | |
| 7 | 24 December | | | | |

Also during the week: messages from firms about "read-only", "plan limit" or "contact your provider". Those come from section 5, not from shadow mode.

## Part I. Turn module enforcement on **[WRITES TO PRODUCTION]**

**Status: not yet. 24 December 2026 at the earliest.**

- [ ] Seven clean days, every service-centre line explained, the three firms with switched-off features decided (Part H). Founder sign-off to enforce: ____________  date: ________

1. `sc_setenv ENTITLEMENTS_ENFORCEMENT on`. It edits the file the NEW build reads (`ENV_NEW`, not the old live file) and shows the line. Leave `LIMITS_ENFORCEMENT=on`.
2. `sc_restart` (the variable is read when the process starts), then `sc_effective`. Good: `the app code reads this FILE as: modules on, limits and expiry on`, no line starting `WARNING:`, and `sc_newlogs` shows a new `Ready in` line. If `sc_effective` stops with `STOP`, or shows an override, go to D1b first.
3. **Check what the running app does (the file is not proof).** Two checks:
   - Sign in to smarttcare.com as master admin and open `https://smarttcare.com/api/me/entitlements` in the same browser. Good: the text contains `"enforcement":{"modules":"on","limits":"on"}`. This is the running app's own answer. `"modules":"shadow"` means blocking is NOT in effect: go to D1b.
   - Master admin, Firms, your TEST firm, button "Plan & access", tab "Plan and features": switch ONE feature off (for example "Installation"), then "Review and save" and "Confirm and save". Wait 60 seconds. Sign in as that test firm's admin in a private window and open `https://smarttcare.com/api/installation/requests`. Good: the answer contains `FEATURE_DISABLED`. If you see data or `[]` instead, the server is not refusing: go back to `shadow` (J, case 2) and tell the developer. Then put the test firm back: "Plan & access", "Reset to template", "Review and save", "Confirm and save" (case 4).
   - Do not use a missing tab as proof. Tabs of switched-off features are hidden in every mode.
4. Repeat E1 to E4, E7 and E13. Watch the log and support messages for the first day.

Good: nothing changes for firms with every feature on. Enforcement only shows where a feature has been switched off for a firm in "Plan and features" (three firms on 17 December); the Basic, Pro and Enterprise plans are drafts with every feature on and no limits, so blocking refuses nothing for a firm on them. **Do not move a firm to them yet:** it would remove the firm's employee and request limits, switch back on every feature you switched off for it, and switch its WhatsApp messages on. When the checks are done, run `sc_forget_env` (it deletes the copies of the environment file that `sc_setenv` made; they hold secrets). Bad: a customer sees a blocked screen they should not: set it back to `shadow`, `sc_restart` (J, case 2).

## Part J. Rollback: cheapest first

The new data: new fields on `firms` (`plan`, `entitlements`, `legacyExpiryDeactivation`), new collections (`planTemplates`, `usageCounters`, `entitlementAudit`, `limitLocks`, `fileObjects`, `rateLimits` entries, `systemSettings` provider record), and new object folders in storage. The old build ignores all of it. Nothing in it is needed to run the old build.

First, in a new terminal: `bash`, then `. ~/smartcare-golive.sh`, then `sc_load`. If the file does not exist, create it (section 3).

Which case do I need?

| Problem | Use |
|---|---|
| Something broke right after putting a newer version live | Case 1a |
| `2a5de70`, `5c7a34d`, `7d289ec`, `71287f0`, `d69ad5a`, `8d7bca6`, `6694f98` and `92101a1` are all broken, and the developer agrees | Case 1b |
| A firm is refused a feature it should have | Case 4 for one firm, case 2 for all |
| Everything new must stop at once | Case 5 |

### Case 1. The new build is wrong: put an older build back

#### Case 1a. Back to the version before (normal case)

- [ ] `sc_previous`. Good: `RUNNING from ...` with the older folder. Today that is `2a5de70`. It takes a few seconds, and nothing in the database needs undoing. `2a5de70` has the same plans and limits and does NOT lock firms. What it does not have is the contact number fix. Further back, `5c7a34d` does not have the "Check warranty" button in the dashboards, and `7d289ec` does not have Brand Warranty: the brand screens and `/warranty` are gone (a printed link or QR code to it shows "not found") until you go forward again. Brands, products and serial numbers already entered stay in the database. The Tally Connector and the tutorial keep working. Further back still, on `71287f0`, the Tally Connector is missing too: a connected connector is refused (404) and sends nothing until you go forward again, and Tally Billing search also shows bills it had marked cancelled or deleted.
- [ ] Check `https://smarttcare.com/api/health` (`"ok":true`) and sign in once.
- [ ] In `~/smartcare-golive.sh` swap the two versions: `TARGET` gets the full id of the version that runs now (for `2a5de70`: `2a5de70fed23c73dc4aaa8a2ce229fdcf2c29fdd`), `PREVIOUS` the first 7 characters of the one you left. Load the file again. Until you do, `sc_setenv` and `sc_effective` refuse to work, so you cannot change the wrong file by mistake.
- [ ] **After this swap, do not use `sc_previous` until the next new version is live: it would start the version you just left.** If something is still wrong, call the developer.
- [ ] Run `sc_effective`. The older folder has its own settings file, so a switch you changed later (for example Part I) is back at its old value there. Set it again if you need it.
- [ ] The tutorial: after a way back to `d69ad5a` there is nothing to do, because its settings file has the `TUTORIAL_DIR` line. Only if you go further back: the settings file of `8d7bca6` (and of every older folder) has no `TUTORIAL_DIR` line. Nothing to do then either, because these versions have no tutorial page. But the next new version gets its settings from this file: at D1 the tutorial check will say `NO TUTORIAL FOLDER`, and you add the line then (`TUTORIAL.md`, "First time", steps 2 and 3). If the older file does have a line, D1 also asks you to compare its folder with "Where things stand".

#### Case 1b. Back to `71e2670` (last resort)

Only if none of the newer versions that are still built (`2a5de70`, `5c7a34d`, `7d289ec`, `71287f0`, `d69ad5a`, `8d7bca6`, `6694f98`, `92101a1`) works either, and together with the developer.

- [ ] `sc_q_exposure` first, to see who would be locked. On 17 December: 5 firms at risk, 0 service centres.
- [ ] `sc_start_from /var/www/smart-care`. Good: `RUNNING from /var/www/smart-care`. The folder's settings file is unchanged and is used as it is.
- [ ] Good: the site opens and you can sign in. Do not look for `/api/health`: this build has none. Nothing in the database needs undoing.

The rest of case 1 is about `71e2670` only ("the old build").

**The trap.** The OLD build, at sign-in, checks the firm: if it is more than 5 days past its expiry, it switches ALL the firm's users to inactive, marks the firm inactive, and refuses the login (`lib/services/login.service.ts:52-80` at 5b961a6). This applies to service centres too: they are rows in `firms` with `type: "service-center"`, and they have users with a `firmId`. The lock stays in the database. Going forward again does not undo it.

**Who is exposed.** The list from A4b (`sc_q_exposure`): every `AT RISK` firm and service centre. A firm in the new read-only days is exposed at once. A firm that passes day 5 while the old build runs is exposed from then on. Nothing happens until someone of that firm signs in on the old build, so keep the stay short, and tell those firms not to sign in.

**To put a fixed version live from here:**
1. In `~/smartcare-golive.sh` set `TARGET` to the full id of the fixed version and `PREVIOUS` to `92101a1` (not `71e2670`: its folder has another name). Load the file, then `sc_load`.
2. Do section 4, steps 3 to 5.
3. In the same terminal type `OLD_DIR=/var/www/smart-care` and then `sc_deploy`. If the fixed version is not healthy, `71e2670` comes back by itself.
4. When it says `THE NEW VERSION IS LIVE.`, do section 4, steps 7 and 8, with one difference: if a check fails, do NOT use `sc_previous`. In this terminal it would start `71e2670` (which locks firms), in a new terminal `92101a1` (which did not work). Call the developer instead.
5. Run `sc_effective`. The settings were copied from the `92101a1` folder, so if Part I was already done and it says `modules shadow`, turn blocking on again (Part I, steps 1 and 2). That file has no `TUTORIAL_DIR` line either: in step 2 (D1) the tutorial check says `NO TUTORIAL FOLDER`, and you add the line before `sc_deploy` (`TUTORIAL.md`, "First time", steps 2 and 3).

To go back to a version that is already built instead: `sc_start_from /var/www/smart-care-<first 7 characters>`.

**Unlocking firms, after you are on a new build again:**
1. `sc_lic lic:migrate-r1 --db "$PROD_DB" --execute` (with the usual type-the-name step). It records, for each firm that has no record yet, the users who are off (`deactivationsRecorded`). It never changes users. A firm that already had a record keeps its OLD list; users that were added since, or only locked now, may be missing from it. The renewal dialog refuses people who are not on the list ("400"): the developer must add them. This can happen when a firm that was already recorded is locked again.
2. Master admin, Firms, the firm, "Plan & access", tab "Plan and features", button "Renew or change end date": the dialog also needs an end date, so enter the firm's real new end date (or its current one if it is still in the future); tick only the people who should work again, save. Tick them all in one go: the list is gone after that save (G2). Use the A4b "switched off on purpose?" list so you do not tick them.
3. **Service centres:** the migration skips them and the renewal dialog says "Firm not found" for them, so they have their own way (PR #79). Master admin, tab "Service Centers", button "Switched-off staff" on the card; tick only the people who should work again; "Switch on N people". It lists ALL switched-off staff of the centre, including those switched off on purpose (use the A4b list). It changes no plan or end date and needs no G4 run first.

**WARNING: the OLD settings save.** Do not use the old master-admin "Manage, Settings" save on the old build to "fix" a lock. It sets ALL users of the firm to the new status (`updateFirmSubscriptionDetails`, `firm.service.ts:204` at 5b961a6): all on if the new end date is in the future, so staff you switched off on purpose come back, and all off if it is in the past. The old Payments screen is harmless for users (`transactions/route.ts` at 5b961a6 only inserts the payment and updates the firm), but it also does not unlock anyone. Wait for the new build, and use the new dialog, where you tick people yourself.

Other things that differ on the old build:
- Plan, module and limit changes made in the new screens are ignored (all modules on; the firm's tier decides). The three firms with switched-off features see them again.
- The old build does not reset the monthly counter by itself; the monthly cron does (T-105), so it needs that job if it stays live over the end of a month. If you have already deleted the job, ask the developer to reset the counters on the 1st; otherwise firms that reached 100 (Basic) or 200 (Advanced) requests stay refused. The new build keeps the stored counter current, so it is correct at rollback and then drifts at month end if nothing resets it.
- A payment recorded on the new build is an ordinary `transactions` record (same fields as before; the payment mode is plain text), so the old build lists it in History and shows it correctly. It also moved the end date, which the old build keeps. A payment does not change users on either build.
- Files uploaded while the new build ran are in `<type>/<firmId>/` folders. The old build opens them by their stored link, so they keep working.

### Case 2. Module gating refuses something it should not (after Part I)

`sc_setenv ENTITLEMENTS_ENFORCEMENT off` (or `shadow` to keep logging), `sc_restart`, `sc_effective`. Good: `modules off` (or `shadow`) with no line starting `WARNING:`, and a new `Ready in` line in `sc_newlogs`. Limits and expiry keep working. If `sc_effective` stops or warns about an override, the change is NOT in effect: follow D1b. `sc_effective` shows the file, not the running app. The real check is Part I, step 3: `/api/me/entitlements` must say `"modules":"off"` (or `"shadow"`). When it is checked, run `sc_forget_env`.

What this does not do: the tab of a switched-off feature stays hidden on the web. To give a firm the feature back, switch it on for that firm (case 4).

### Case 3. The migration did something wrong (G4)

You do not need to undo it: the new build works with or without it (lazy Legacy defaults). To go back to the exact data before it, only with the developer, because a restore removes every record written since the backup (new service requests, uploads recorded, and so on). Use the backup made right before the migration. Everything saved since 17 December 2026, 12:58 India time would be lost. Do it in this order `[tested]` on a throwaway database:

```
sc_load && sc_rollback_data "$HOME/smartcare-pre-migration-20261217-072800.gz"
```

`sc_rollback_data` does these steps in this order and stops at the first one that fails, so a restore can never start without a good safety copy:
1. `sc_stop`: nobody may write while you restore. From here Ctrl-C does not stop the steps, with one exception: during the safety copy (step 2) it can cancel the copy. Then nothing is restored, the data is untouched and the app is started again.
2. `sc_dump` of what is there now (the safety copy, kept in your home folder). If it fails, nothing was changed: the app is started again and the restore is not run.
3. `sc_restore_live` makes you type the live database name (or press only Enter to stop), then restores ONLY the collections in the file into the live database, replacing them (`--drop`). Other databases are not touched. A wrong typed name does nothing and the app is started again.
4. If the restore finished: `sc_restart`, then `sc_forget` (deletes the temporary file with the address). Check E1.
5. If the restore itself stopped half-way: some live collections may ALREADY BE GONE (the restore replaces them one by one). The app is left DOWN on purpose, and the site stays down until the developer restores from the safety copy. Do not start the app. Do NOT run `sc_rollback_data` again: it refuses while the note `~/.smartcare-restore-failed` exists. Send the screen to the developer. After the developer has restored the data from the safety copy: `rm ~/.smartcare-restore-failed`, `sc_restart`, check E1.

The safety copy is named with the second (`smartcare-before-restore-YYYYMMDD-HHMMSS.gz`), and a file that exists is never overwritten.

Result: the data is as it was at 12:58. The 9 firms that the migration wrote have no plan fields again. The 3 firms whose plan was saved by hand keep it if it was saved before 12:58. New collections that are not in the backup stay behind and are harmless; do not drop them. This is a last resort. Founder decision: ____________

### Case 4. One firm has the wrong plan or settings

Master admin, Firms, the firm, "Plan & access", tab "Plan and features". Do ONE of these, then "Review and save", read the list of changes, and "Confirm and save":

- **One feature:** switch it on in the list "Features". Nothing else changes, unless the screen asks to switch on another feature that it needs.
- **Everything back to the firm's plan:** "Reset to template". This also switches on every feature you switched off for this firm, and removes its own limits. On a Legacy plan its WhatsApp switch stays as it is.
- **The wrong plan:** choose the right one in the list "Plan". This removes all the firm's own settings. **It also switches the firm's WhatsApp messages ON, even with "Legacy (Basic)" and "Legacy (Advanced)".** If the firm had WhatsApp off, switch it off again under "Features" before "Review and save".

Each save is written to the Audit log (`components/master-admin/firm-plan-panel.tsx`). `[not tested]` on the live site.

### Case 5. Emergency: everything new must stop without a redeploy

`sc_setenv ENTITLEMENTS_ENFORCEMENT off`, `sc_setenv LIMITS_ENFORCEMENT off`, `sc_restart`, `sc_effective`. Good: `modules off, limits and expiry off`, no line starting `WARNING:`, and a new `Ready in` line. If `sc_effective` stops or warns, nothing is in effect: follow D1b (a value set outside the file beats the file). This also removes today's limits (Basic employee cap, request cap) and the expiry lockout; use it only in an emergency.

**Then check the running app, because the file is not proof.** Signed in as master admin, `https://smarttcare.com/api/me/entitlements` must contain `"enforcement":{"modules":"off","limits":"off"}`. You can also see it on screen. Use a TEST firm on "Legacy (Basic)" that already has 2 employees. Sign in as that firm's admin with the test account's OWN password, not with your master-admin password: a session opened with the master password never shows the banner or the greyed button. With limits ON you see a red banner "Limit reached. You have reached your limit of 2 employees" and a greyed "Add Employee" button. With limits OFF, after `sc_restart` and a page reload: no banner, the button is active, and a third test employee gives "Employee Created". If the banner is still there, stop and ask the developer: the emergency switch is not working.

Afterwards: switch that test employee off (tab Employees, the pencil on the card, Status: Inactive, "Save Changes"). Employees cannot be deleted. This one still counts, so the test firm now shows 3 of 2; that is fine. Then set BOTH switches back: `sc_setenv LIMITS_ENFORCEMENT on` and `sc_setenv ENTITLEMENTS_ENFORCEMENT shadow` (use `on` instead of `shadow` if Part I was already done). Then `sc_restart` and `sc_effective`. Good: `modules shadow, limits and expiry on` (or `modules on`). Reload the page (the banner must be back), then `sc_forget_env` (`lib/entitlements/config.ts:44-47`). If the 7-day review (Part H) was running, it starts again: while the switch is off, nothing is logged.

## Part K. Later

- Security updates for Next.js and the MongoDB packages: a deploy of their own (section 4).
- The web server can be reached without Cloudflare. Limiting it to Cloudflare's addresses closes that. It also serves your other sites, so plan it with the developer.
- `/var/www/smart-care/.env.local` can be read by every account on the server. `chmod 600` fixes it. The settings files of the four newer folders are already closed (mode `-rw-------`, looked at on 24 December); D1 makes every new one that way.
- GitHub's automatic checks did not run for PR #83 and PR #85 because of a billing problem. They ran again for PR #86 on 24 December (6 of 6 passed). If they stop again: GitHub, "Billing & plans"; until that is solved no change is checked there.
- License key ceremony (T-186). Do NOT set `LICENSE_SIGNING_KEY*` now. The trusted public-key list in the code is empty (`lib/license/trusted-keys.ts:12`), so the issuer answers `SIGNING_KEY_MISSING` even with a key. It needs a code change and a new build (Appendix 2).
- First lifetime sale needs the ceremony first. Closing MongoDB's public port and rotating the leaked secrets must be re-raised before then (DECISIONS 2026-12-11).
- Moving storage from MinIO to Silo: `SAAS-STORAGE-MIGRATION.md`. Not approved.
- Closing port 27017 of production MongoDB; rotating the leaked secrets: deferred by you. **Careful:** the app itself reaches the database through the server's public address, because the database is registered under a host name that points there (checked on 17 December). Binding MongoDB to `127.0.0.1`, or changing that name, would take the site down. Plan it with the developer and test it first.
- New store app release (connects to company servers): separate; the SaaS does not need it.
- Cleaning the empty `pnpm-lock.yaml`: developer task.

## Appendix 1. The store apps already installed

The Founder signed in and opened the job list with the installed app on 17 December: it worked. From the code:
- The old app sends no new header. A Bearer-token request counts as a mobile request (`lib/handlers/api-handler.ts`, `mobileClient`), and the mobile module is on for every Legacy firm.
- The login answer only gains fields (`entitlements`, and `mustChangePassword` when set); older fields are unchanged (`app/api/auth/login/route.ts`).
- No API route was removed or renamed between `71e2670` and `6694f98` (`git diff --name-status`: only additions and edits under `app/api`).
- Read-only and blocked answers use plain neutral text; a firm in grace or read-only gets `isGracePeriod` at login, so the old app shows its grace banner.
- Check it yourself in E10. A real difference an older app may show: a firm in the 30 read-only days gets "read-only" refusals when it tries to change things.

## Appendix 2. The license issuer on the SaaS

Without a signing key AND a matching public key in the code (`lib/license/trusted-keys.ts:12` is empty), "issue", "revoke" and recovery answer `503 SIGNING_KEY_MISSING` (`licenseIssuer.service.ts:72-78`); "preview" works. It writes nothing at start and nothing live depends on it (`/api/health` says `"license":"n/a"`). The key ceremony (T-186) is a separate release.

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
| `TUTORIAL_DIR` | new on 24 December (PR #86) | a folder `tutorial-files` in the folder the app runs from | Yes, for the tutorial only: the folder with the tutorial's files, outside the code folders. Without it `/tutorial` says "not available"; nothing else depends on it (`lib/tutorial.ts`, [`TUTORIAL.md`](TUTORIAL.md)). | run. The files in the folder are read again on every request, so new files need no restart |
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
| The running app reports its switches to every signed-in user | `lib/entitlements/client-view.ts:43`; `app/api/me/entitlements/route.ts` |
| Tabs of switched-off features are hidden in every mode; only the server's refusal follows the switch | `components/entitlements/surfaces.ts` (`visibleTabs`), `components/entitlements/access.ts:21`; `lib/entitlements/guard.ts` (`applyEnforcement`) |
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
| 75 new packages, 0 changed, no install scripts | `package-lock.json` diff 5b961a6..4c86ff3 (`71e2670` has the same file as `5b961a6`, and `92101a1` and `6694f98` the same as `4c86ff3`) |
| `pnpm-lock.yaml` is a 92-byte stub | `git show 4c86ff3:pnpm-lock.yaml` |

## Appendix 5. What was tested here, and what was not

The tests down to "Added 17 December 2026" were done with earlier versions of the helper file. Where they differ from that last part, the last part is right (for example: the helper now refuses `a2406ee`).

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
- Third QA round (interactive bash, port 27019, `_test` databases): `sc_effective` and `sc_setenv` refuse with `STOP` when either name is exported in the terminal. `sc_pm_check` with stand-in `pm2`, `systemctl` and `docker` commands finds an override in each, an `EnvironmentFile`, and prints only the two names (a stand-in secret never appeared). `sc_procenv` against a stand-in `/proc`: found a real listener by port with `lsof`, reported "no X at start-up", "same as the file" and "DIFFERENT from the file" correctly. On this Mac, a variable set inside a running Node process (`process.env`) did not appear in the start-up environment shown by `ps eww`, which agrees with the guide's reading of `/proc` (indication only). `sc_setenv`: a read-only file fails and says how to restore by hand; a write that truncates the file and then fails is restored from the copy (file identical to before); the copy and temporary file live in the home folder, mode 600, and `sc_forget_env` deletes them. `sc_dump` refuses an existing file; two rollbacks in the same second: the second refused to overwrite the safety copy and restored nothing; after a failed restore the next run refuses (note file). NOT tested: real pm2, systemd, Docker, the real `/proc` on Linux, and a live app (the on-screen checks in Part I step 3 and J case 5).
- `sc_target_ok` (interactive bash, real git history): passes for 5337d2e; refuses 0774edb, 0c88cff and 4c86ff3 ("does not contain the PR #79 fix"), an unknown id, and the unfilled placeholder. With the PR #79 code, the usage report and the migration were run on a firm with a bad expiry date (report not stopped, `invalidExpiry` filled, firm not recorded as switched off), and an old-format report compared cleanly with a new one. The PR's payment and service-centre screens were read in the code, not run.
- Log streams: a warning on stderr is missed by `cmd | grep` and found by `cmd 2>&1 | grep`.
- `git ls-remote`, `git cat-file` for the target.
- Build: the production build of `4c86ff3` from a clean export (`npm run build:saas`, 18 s), `check:edition-build -- saas` (5 `ok`), `next start` in production mode with `SMARTCARE_EDITION` unset against unmigrated data: `Ready in 93ms`, `/api/health` `edition: saas`, `license: n/a`, no migration output, no new collection at start. `npm ci --dry-run` and `npm ci --dry-run --include=dev` pass.
- Added 2026-12-16 for the new target `92101a1`, run on `e757ea2` (the branch of PR #81, the same files), on the VPS in a scratch folder with dummy settings and throwaway databases: `npm ci --include=dev`; `npx vitest run` (99 files, 1795 tests pass); the production build for both editions and `check:edition-build` (5 `ok` each). In a browser, with the development server: every master-admin tab and the WhatsApp inbox at phone, tablet and desktop widths. `sc_target_ok` passes `92101a1` (full and short id) and refuses `4c86ff3`; it also passes `a2406ee`, so the helper does not catch that old target.
- Edition check: unset and `saas` give `saas`; `SaaS` and `bogus` stop with an error.

Added 17 December 2026, the day of the go-live:
- On the real server, changing data or the site: both switches, the backups, the restore test, the rehearsal, the live migration with its second run and compare. These were run with scripts that do the same steps as the helper file, with extra checks.
- On the real server, only looking, with the helper file exactly as printed in section 3 and A4: `sc_load`, `sc_livedir`, `sc_healthy`, `sc_has_build`, `sc_target_ok`, `sc_pm_check` (real pm2 and `/proc`: no override), `sc_effective` (`modules shadow, limits and expiry on`), `sc_logs`, `sc_newlogs`, `sc_q_firms`, `sc_q_replset`, `sc_q_baddate`, `sc_q_notier`, `sc_q_exposure`.
- On a development PC, in bash, with stand-in programs for pm2, the builds and the database tools (107 checks, all passed):
  - `sc_deploy`: a good switch. A new build that crashes, is the wrong edition or has no storage in the private check leaves the live site alone and shows the reason. A build that is unhealthy, crashes or hangs only after the switch brings the old version back. If pm2 itself fails, it does not claim success. A missing build, a wrong `PREVIOUS` and a left-over private check are refused.
  - `sc_previous`, `sc_start_from` (also with a build that has no `/api/health`), `sc_stop`, `sc_restart`, `sc_newlogs`, `sc_load` after the old folder was deleted, `sc_setenv` and `sc_effective` refusing when another version runs, and the way forward from case 1b.
  - `sc_rollback_data`: a good run, only Enter at the question, a failed safety copy, a failed restore, and an app that is not healthy afterwards.
  - Ctrl-C and a closed window during the switch in `sc_deploy`, during `sc_start_from`, and while `sc_rollback_data` waits at its question: the steps finish. Not tested: Ctrl-C during the safety copy with the real `mongodump`. No value from the terminal reached pm2.
- `sc_target_ok` asks for `92101a1` or later: it passes `92101a1` and `6694f98` and refuses `a2406ee`, `4c86ff3` and `71e2670`. On the real server it refuses the folder that the live site runs from.
- PR #83: the full test suite on a Windows PC (1,791 of 1,798 pass; the same 7 fail there without the change), both edition builds, and the link in a browser on a development server. GitHub's own checks did not run (billing problem).

Added 24 December 2026, the day `d69ad5a` (PR #86, the tutorial) went live:
- The helper file on the server was compared with the two blocks printed on this page (section 3 and A4): the same, line for line, apart from the two version lines.
- On the real server, exactly as printed here: `sc_load`, `sc_dump`, `sc_forget`, `sc_target_ok`, `sc_pm_check` (no override), `sc_deploy` (a good switch; its automatic return was not needed), `sc_newlogs`, `sc_livedir`; `sc_start_from` only inside `sc_deploy` (its good path, with the new folder); the commands of B1, C2 (with another file name, and with the copy to Google Drive), D1 (with its new tutorial check, also on a settings file without the line: `NO TUTORIAL FOLDER`), D1b, D2 (the build's output went to a file) and D5. The D1 tutorial check was changed once after its first run (it now reads the last `TUTORIAL_DIR` line, as the app does) and run again in both cases. Run by the developer's assistant over SSH from scripts, not typed line by line.
- The tutorial on the live site: the folder check of `TUTORIAL.md`; `/tutorial` and its files through Cloudflare (a picture file arrived with the same checksum as on the list; a file that is not on the list, and `build.json` itself, answered 404); the page in a browser.
- PR #86 before the merge: GitHub's checks (6 of 6), both edition builds and `check:edition-build` on a development PC, 24 tests for the tutorial page.
- Not done that day: a sign-in on the live site, and any way back.

Added 25 December 2026, the day `71287f0` (PR #88, the on-site ticket form) went live:
- On the real server, exactly as printed here: `sc_load`, `sc_dump`, `sc_forget`, `sc_target_ok`, `sc_pm_check` (no override), `sc_deploy` (a good switch; its automatic return was not needed), `sc_newlogs`, `sc_livedir`; the commands of B1, C2 (with another file name, and with the copy to Google Drive), D1 with its tutorial check (one line, folder found; `cp --update=none` in place of `cp -n`), D1b, D2 (the build's output went to a file) and D5. Run by the developer's assistant over SSH from scripts, not typed line by line.
- PR #88: GitHub's checks (6 of 6 on the PR, and the run on `master`).
- From outside, through Cloudflare: `/api/health`, `/`, `/home`, `/track`, `/register` and `/tutorial` answered 200.
- Not done that day: a sign-in on the live site, opening the new on-site ticket form there, and any way back.

Added 26 December 2026, the day `7d289ec` (PR #89, the Tally Connector) went live:
- On the real server, exactly as printed here: `sc_load`, `sc_dump`, `sc_forget`, `sc_target_ok`, `sc_pm_check` (no override), `sc_deploy` (a good switch; its automatic return was not needed), `sc_newlogs`, `sc_livedir`, `sc_mongosh` (reading only); the commands of B1, C2 (with another file name, and with the copy to Google Drive), D1 with its tutorial check, D1b and D2. The Tally database was backed up with `mongodump --config` in the same form as `sc_dump`.
- PR #89: GitHub's checks (6 of 6 on the last commit); 20 tests of its own; the connector's own sync code (Quote Manager 1.26.0) run on a development PC against a local SmartCare with a stand-in for TallyPrime.
- From outside, through Cloudflare: `/api/health`, `/`, `/home`, `/track`, `/register` and `/tutorial` answered 200; `/api/integrations/tally/status` and `/push` answered 401 without a good token, also for a 1.9 MB request.
- Not done that day: a sign-in on the live site, the Tally connection screen on the live site, a real connector against the live site, and any way back.

Added 28 December 2026, the day `5c7a34d` (PR #91, Brand Warranty) went live:
- On the real server, exactly as printed here: `sc_load`, `sc_dump`, `sc_forget`, `sc_target_ok`, `sc_pm_check` (no override), `sc_deploy` (a good switch; its automatic return was not needed), `sc_newlogs`; the commands of B1, C2 (with another file name, and with the copy to Google Drive), D1 with its tutorial check, D1b, D2 and D5. Run by the developer's assistant over SSH from scripts.
- PR #91: GitHub's checks (6 of 6 on the PR, and the run on `master`); 21 tests of its own; the brand and customer screens in a browser on a development PC with sample data.
- From outside, through Cloudflare: the pages in the section 4 table, the public brand list (empty), and 401 without a sign-in on the brand screens' address.
- Not done that day: a sign-in on the live site, switching the module on for a firm, a logo upload to the live file storage, and any way back.

Added 28 December 2026, evening, when `2a5de70` (PR #93, "Check warranty" in every dashboard) went live:
- On the real server: the same helpers and commands as earlier that day.
- PR #93: GitHub's checks (6 of 6 on the PR); three tests of its own; the button tried as each of the seven roles in a browser on a development PC.
- From outside, through Cloudflare: the pages in the section 4 table, and 401 without a sign-in on `/api/warranty/lookup`.
- Not done: a sign-in on the live site, a check from a live dashboard, and any way back.

Added 30 December 2026, the day `2fe0c81` (PR #95, contact numbers already saved) went live:
- On the real server: the same helpers and commands as on 28 December. Before the fix, read only: 11 contact saves answered 500 that afternoon, and the unique `{ firmId, phone }` index on `contacts`. The numbers typed are not in any log, so the cause was found by ruling out the others and reproducing it on a development PC.
- PR #95: GitHub's checks (6 of 6 on the PR); 35 tests of its own; both request forms and the Contacts tab tried in a browser on a development PC.
- From outside, through Cloudflare: the pages in the section 4 table, and 401 without a sign-in on `/api/firm-admin/contacts`.
- Not done: a sign-in on the live site, a contact saved there, and any way back.

Not tested: `sc_previous`, `sc_stop`, `sc_restart` and `sc_setenv` exactly as printed here on the real server; `sc_start_from` typed on its own, with an older folder, or after a failure; the automatic return of `sc_deploy` on the real server; replacing the tutorial folder on the real server; going back on the real server; turning on full blocking (Part I) on the live site; the new renewal dialog and per-firm reset on the live site; the service-centre dialog on the live site; the "See your plan" link on the live site; the 7-day log review; the systemd and Docker forms.
