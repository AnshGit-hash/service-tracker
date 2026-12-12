# Running SmartCare day to day

For the person who looks after the server. All commands are run from the install folder (these guides use `/opt/smartcare`) with `./smartcare ...`. Run `./smartcare help` to list them.

> Status: backup and restore ran successfully in the project's automatic tests on a clean build machine, but everything in this guide is not yet tested on a real server. Sections that have not run even in the automatic tests (upgrade, cron and off-server copies, owner recovery, moving servers, import) say so again at the top of the section.

| Command | What it does |
|---|---|
| `./smartcare status` | Shows containers, the installed release, health, disk and backups. It also warns if an upgrade or a restore did not finish. |
| `./smartcare logs [service] [--no-follow]` | Shows logs. Services: `app`, `mongo`, `minio` (this is Silo (MinIO-compatible object storage)), `caddy`. |
| `./smartcare backup [--keep N]` | Makes a backup. |
| `./smartcare restore <backup-folder> [--yes] [--with-support] [--project NAME] [--skip-safety-backup]` | Replaces this server's data with a backup, after saving the current data first. `--with-support` also puts back the `.env`, the release files, the proxy settings and the `smartcare` command saved in the backup. `--project` is for a practice restore in a new folder. |
| `./smartcare upgrade --package <unpacked-release-folder> [--yes] [--dry-run]` | Installs a newer release, with a backup and automatic rollback. |
| `./smartcare upgrade --recover` | Puts the install back after an upgrade that did not finish (you type `recover` to confirm; it refuses while the site is open). |
| `./smartcare start` | Starts everything again (the site opens only once the app is healthy). Refuses if an upgrade or a restore did not finish. Exit code 2 means the app is healthy but the web front door could not open: check `./smartcare logs caddy`, then run it again. |
| `./smartcare setup-code [--new]` | Shows the one-time setup code, only until the setup wizard is finished. |
| `./smartcare import --from <export-folder> [--execute] [--undo <id>]` | Moves a firm's earlier history in from the hosted SmartCare service (done by the provider). |

<!-- Source: docker/smartcare usage() and main(); cmd_status; cmd_start -->

After a server reboot everything starts by itself (the containers are set to restart) as long as Docker starts at boot, which is the default on Ubuntu. If something is stopped, run `./smartcare start`.

<!-- Source: docker/docker-compose.yml (restart: unless-stopped); docker/smartcare cmd_start -->

## 1. Backups

### What a backup contains

Each backup is a folder `backups/<UTC date and time>` (for example `backups/20270105T210000Z`) containing:

| File or folder | What it is |
|---|---|
| `mongo-smartcare.archive.gz`, `mongo-smartcare_tally.archive.gz` | The two databases. (The database's own user accounts are not included; they are recreated from the secrets.) |
| `minio/` | A copy of both file buckets: the public one (photos, logos, PDFs) and the private one (data exports), from Silo (MinIO-compatible object storage). |
| `app-data.tar` | The app's own data folder. |
| `env` | A copy of the server's `.env`. **This holds your secrets**, including the key that unlocks saved WhatsApp and email passwords. |
| `mongo-keyfile` | The database's internal key. **A secret.** |
| `support/` | The program files of the release that was installed when the backup was made (compose file, helper scripts, the `smartcare` command). They let a rollback bring the old release back too. |
| `manifest.txt` | When it was made, which version, the project name and the domain. |
| `SHA256SUMS` | Checksums to detect a damaged copy. |

So a backup holds your **data and your secrets**. That is what makes a full restore on a new server possible, and it is also why a backup must be kept private. Treat it like the key to the office: anyone who gets it can read your data.

The backup runs while SmartCare is running. It is not an exact "freeze" of the databases and the files at the same instant, so run it at a quiet hour (night time).

<!-- Source: docker/smartcare cmd_backup (steps 1/4 to 4/4, file names, umask 077, manifest) -->

### Make a backup by hand

```
cd /opt/smartcare
./smartcare backup --keep 14
```

Only one backup, restore or upgrade can run at a time in a folder; a second one stops with "another smartcare ... is running". It prints "1/4 Database", "2/4 Files", "3/4 App data and secrets", "4/4 Checksums" and then `Backup written: ... (size)`. `--keep 14` deletes older backups so that only the newest 14 complete ones remain; leave it out to delete nothing. A backup that is still being written lives in a folder ending in `.partial` and is never counted or kept. If a backup fails, the half-made folder is removed and you see "backup failed, partial folder removed".

### Schedule a daily backup (cron)

> Status: not yet tested on a real server.

Edit the schedule of the user who runs SmartCare (that user must be allowed to use Docker):

```
crontab -e
```

Add this line to run at 02:30 server time every night and keep 14 days:

```
30 2 * * * cd /opt/smartcare && ./smartcare backup --keep 14 >> /opt/smartcare/backup-cron.log 2>&1
```

Check next morning: `tail /opt/smartcare/backup-cron.log` and `./smartcare status` (it shows the number of backups and the latest). A backup that has not run for more than a day is a problem to look at.

### Backups that SmartCare makes for you

Besides your own backups, SmartCare makes one **before every upgrade** and one **before every manual restore** (a "safety backup" of the data you are about to replace). Each backup's `manifest.txt` records its kind: `normal` (made by you or by cron), `upgrade` or `safety`. Making an upgrade or safety backup never deletes anything.

`backup --keep N` counts and removes only **normal** backups: the newest N normal ones stay. It also always keeps the **newest upgrade backup and the newest safety backup**, and removes the older ones of those two kinds. So at most one of each stays behind, besides your N. (Older backups made before this rule have no kind and count as normal.) Without `--keep`, nothing is ever removed and every upgrade and restore backup piles up and uses disk.

When is it safe to delete one by hand (`rm -rf backups/<folder>`)? An upgrade backup: after the new version has run well for a week or so and you have a good newer normal backup copied off the server. A safety backup: after you have checked that the restore it belongs to gave you the data you wanted. Keep a copy off the server of any you might still need.

Make sure there is room: a backup is about the size of your data (database plus files). Fourteen of them need fourteen times that, plus one upgrade and one safety backup. `df -h /opt/smartcare` shows free space.

### Copy backups off the server (essential)

> Status: not yet tested on a real server.

A backup that sits only on the same server does not protect you from a lost or broken server. Copy each night's backup somewhere else: another server, an office computer, or cloud storage. Because backups contain secrets, **encrypt them before they leave**. One simple way, with the placeholders replaced by yours:

```
cd /opt/smartcare/backups
latest="$(ls -1d */ | sort | tail -n1 | tr -d /)"
tar -cf - "$latest" | gpg --symmetric --cipher-algo AES256 -o "/tmp/$latest.tar.gpg"
scp "/tmp/$latest.tar.gpg" backupuser@backup.example.com:/srv/smartcare-backups/
rm "/tmp/$latest.tar.gpg"
```

`gpg --symmetric` asks for a passphrase: store that passphrase in your password manager, separately from the server. To open one later: `gpg -d <file>.tar.gpg | tar -xf -`. You may use any other tool you trust (rsync to a server you control, `rclone` with encryption, your hosting company's snapshot service), as long as the copy is encrypted and is somewhere else.

Also keep, off the server, the two files from the install day: `.env` and `secrets/mongo-keyfile`. (Every backup contains a copy of them, but keep them separately as well.)

**Test your backups.** At least once, restore a backup on a spare server (see "Moving to a new server") or as a practice restore (see "Restore"). A backup you have never restored is a hope, not a backup.

## 2. Restore

> Status: restore ran successfully in the project's automatic tests (CI); not yet tested on a real server.

Restore **replaces everything** on this server (databases, files, app data) with the backup. Anything done after the backup is lost, so a manual restore takes these steps in order: it **closes the site** (so nothing can be saved meanwhile), then makes a **safety backup** of the current data and prints where it is ("Safety backup of the current data: ..."), then (only with `--with-support`) puts back the release files, then replaces the data. If the safety backup cannot be made, the site is opened again and nothing was replaced. If you repeat a restore after one that did not finish, no second safety backup is made ("An earlier restore did not finish, so no new safety backup is made"): the first one holds your real data.

**Low disk space.** Before anything is touched, restore checks that the free space is at least the size of the backup. If not, it stops with "not enough free disk space ... Nothing was changed." Free some space (old backups, old Docker images) and run it again. Only if you do not need a copy of the current data, repeat with `--skip-safety-backup`: then there is no safety backup, the check is only a warning, and the restore may fail for lack of space. Use it also when the database cannot be read at all.

On the same server (for example after a mistake):

```
cd /opt/smartcare
./smartcare restore backups/20270105T210000Z
```

(or just the folder name: `./smartcare restore 20270105T210000Z`). It checks the checksums and the free disk space, asks you to type `restore` to continue, closes the site, saves the current data, puts the data back, starts the app, and only when the app is healthy opens the site and prints "Restore finished". Use `--yes` to skip the question in a script.

`./smartcare restore <backup> --with-support` also puts back the `.env`, the release files, the proxy settings (`caddy-global.d`) and the `smartcare` command that were saved in the backup (the `support/` folder). Use it to go back to the older release as well, for example after an interrupted upgrade, or when an upgrade was refused for being a lower version. Without it only the data comes back, and the command warns you if the backup was made with a different release than the one installed (a newer app then migrates the restored data again). Older backups have no `support/` folder; `--with-support` then refuses.

If the backup was made with different secrets than the ones installed here, it refuses ("this backup was made with different secrets..."): restore it in an empty folder instead (next section).

### If the site does not open (exit code 2)

If the data is back and the app is healthy but only the web front door (Caddy) could not open, `restore` and `start` print "the site (Caddy) could not be opened" and end with exit code 2. Nothing is lost. Look at `./smartcare logs caddy` (most often another program already uses port 80 or 443), fix that, then run `./smartcare start`. (`upgrade` says the same in its own words and tells you to run `start`.)

### If a restore does not finish

While data is being replaced, a marker file `.restore-unfinished` exists. If the restore stops half way (power loss, a lost connection, the app does not become healthy), the data may be half restored, so `./smartcare start`, `backup`, `upgrade` and `import` all refuse with "a restore did not finish", and `./smartcare status` warns. Run the same restore again: `./smartcare restore <that backup> --yes`. The marker goes away when the app is healthy again. Do not delete it by hand.

### Practice restore (check that a backup works, without touching the live copy)

> Status: not yet tested on a real server.

The safest place to practise is a **spare server**: unpack the matching release package, copy a backup over, and run `./smartcare restore <backup>` as in the next section. If you only have the live server, you can do it on the same machine, in a **new folder, with its own name and its own ports**:

```
mkdir -p /opt/smartcare-practice
tar -xzf smartcare-<same-version>.tar.gz --strip-components=1 -C /opt/smartcare-practice
cd /opt/smartcare-practice
HTTP_PORT=8081 HTTPS_PORT=8443 ./smartcare restore /opt/smartcare/backups/20270105T210000Z --project practice
./smartcare status
```

Rules for doing this safely:

- It must be a **new folder with no `.env`**, with `--project` set to a name the live copy does not use. Restoring into a new folder under the live copy's name is refused ("the project name ... is already used on this server by another SmartCare folder"), because it would take over the live containers and data. Use the **same release** as the backup, so the package holds the image the backup needs.
- Give it ports the live copy does not use (here 8081 and 8443; not 80 and 443). The ports are saved in the practice folder's `.env`.
- The practice copy has the live copy's secrets and data, including saved WhatsApp and email settings. It can send real messages if someone uses it, and its certificate cannot be issued for your domain on those ports (Caddy logs errors; that is harmless). Do not give staff its address. Treat the folder as secret.
- A good result is `Restore finished`, then `./smartcare status` shows `"ok":true`. You do not need to sign in.
- When done, remove it. From inside **the practice folder only** (check with `pwd` first): `docker compose down -v`, then `cd / && rm -rf /opt/smartcare-practice`. `-v` deletes that copy's data, so never run it in the live folder.

<!-- Sources: docker/smartcare cmd_restore (safety backup, marker .restore-unfinished, --project, --skip-safety-backup, --with-support incl. caddy-global.d and the script, check_project_free, ports from HTTP_PORT/HTTPS_PORT), refuse_if_unfinished, cmd_status -->

## 3. Moving to a new server (or recovering from a lost server)

> Status: not yet tested on a real server.

You need: a recent backup folder (decrypt it first if you encrypted it) and the release package (so that the images and the `smartcare` command are available). The `.env` and the key come **from the backup**.

1. Prepare the new server exactly as in [INSTALL.md](INSTALL.md) sections 1, 3 and 4 (CPU, Docker, firewall, unpack the package into `/opt/smartcare`). Use the package of the **same version as the backup** (the backup remembers which program image it needs, and the package must contain it). Upgrade afterwards if you want a newer version.
2. Copy the backup folder to the new server, for example into `/opt/smartcare/backups/`.
3. Do **not** run `install`. Run:
   ```
   cd /opt/smartcare
   ./smartcare restore backups/20270105T210000Z
   ```
   With no `.env` present, restore takes the secrets from the backup, rebuilds the data and starts everything. Type `restore` when asked.
4. Point the domain's DNS at the new server (lower the DNS "TTL" a day before to switch quickly). Caddy gets a new certificate automatically once DNS points to the new server and ports 80 and 443 are open.
5. Open the site and sign in. Check **License** and `./smartcare status`.

**Keep the same domain.** Your license is made for one web address. If you restore under a different domain, the license shows a "wrong address" problem and, after a warning period, locks the app; you would need a new key for the new address from your provider. The restored `.env` still holds the old domain.

The mobile apps keep working without any change when the domain stays the same.

The proxy settings in `caddy-global.d` (the email address for certificate notices and any trusted proxies) are part of every backup and come back with a restore onto a new server.

<!-- Sources: docker/smartcare cmd_restore (fresh=1 branch: no .env, uses backup env and keyfile; load_bundled_images); docs/ARCHITECTURE.md P2.13.3 (domain binding, warning then lock); docker/smartcare cmd_backup and cmd_restore (caddy-global.d is saved and restored) -->

## 4. Upgrades

> Status: not yet tested on a real server. `smartcare upgrade` has not been run on a real firm's server.

### Before you start

Your provider sends you a new release package (`smartcare-<version>.tar.gz` with its `.sha256`). **Unpack it into its own folder, never over your install folder.** The upgrade command compares the two and replaces your program files itself, only after a backup is safely taken.

1. Make sure the last nightly backup worked and is copied off the server.
2. Pick a quiet time. **The site is closed from the moment you confirm until the new version is healthy**, because nothing may be saved while the backup is taken. The backup alone can take many minutes on a big firm.
3. Run it in a way that survives a lost connection (a `screen` or `tmux` session), though an interrupted upgrade also puts itself right (see below).

```
mkdir -p /opt/smartcare-releases
cd /opt/smartcare-releases
# copy smartcare-<new-version>.tar.gz and its .sha256 here first
sha256sum -c smartcare-<new-version>.tar.gz.sha256
tar -xzf smartcare-<new-version>.tar.gz          # makes the folder smartcare-<new-version>
cd /opt/smartcare
./smartcare upgrade --package /opt/smartcare-releases/smartcare-<new-version> --dry-run
./smartcare upgrade --package /opt/smartcare-releases/smartcare-<new-version>
```

Plain `./smartcare upgrade` with nothing after it does not do anything: it prints how to use it. An upgrade also refuses to start while an earlier upgrade or restore is unfinished. `--dry-run` only checks and says what it would do, changing nothing. The real run asks "Upgrade now?" (use `--yes` to skip). Your `.env`, `secrets/`, `backups/` and the Docker data are never replaced.

### What the real run does

1. Checks the new folder, loads its images (and checks them against `SHA256SUMS`), and checks that its settings fit this server.
2. Reads the new version. **It refuses a version lower than the one installed** ("the new version ... is LOWER than the installed one"; an older app on newer data is not supported) and points you to `./smartcare restore <backup> --with-support` with a backup made before the upgrade. Then it checks that your license covers it (next section).
3. Checks free disk space **before** closing the site: about twice the size of your newest backup must be free ("not enough free disk space for a safe upgrade ... Nothing was changed"). If you have no earlier backup it only warns. Then it closes the site (the web front door and the app), then **takes a full backup** and tells you where it is. From here everything it prints is also written to a log file `upgrade-<time>.log` in the install folder; the command prints its path first ("Everything is also written to ..."). Read it if your connection drops.
4. Installs the new program files, and adds any new setting the new release needs to `.env`.
5. Starts the database, storage and the app **without opening the site**, and waits for the app to be healthy. Database updates ("migrations") run during this start. It waits up to 600 seconds; for a very large database allow longer: `SMARTCARE_UPGRADE_WAIT=1800 ./smartcare upgrade --package ...`.
6. Only when the app is healthy and really running the new version, it opens the site again.

If your local copies of program files (for example the `Caddyfile`) were edited, it warns that they will be replaced and that your copies are saved in the backup's `support/` folder.

### How it ends

| What you read | What it means | What to do |
|---|---|---|
| `Upgrade finished: https://... now runs <version>.` | It worked. The site is open. The backup taken first and the previous version stay on the server. | Open the site, check **License** shows the new "Software version", run `./smartcare status`. After a few days you may remove the old image (`docker image ls`, then `docker image rm <old image>`). |
| `... was rolled back: the backup (data, files and settings) and <old version> are back and running.` (the first words say `FAILED` or `was interrupted`) | The new version did not start or you stopped it. Everything was put back as it was when you confirmed. Normally the site was closed the whole time, so nothing was lost; if the message instead says the site was OPEN while this ran, anything saved after the backup is lost. | Do not try again yet. Send the output of `./smartcare logs app --no-follow` to your provider and wait for their advice. |
| `... the upgrade ... before anything was changed. Starting the site again ...` then `The site is running again on <version>. Nothing was upgraded.` | It stopped (for example the backup failed) before any program file was replaced. The old site was simply started again. | Fix the cause it printed (often disk space) and run the upgrade again. |
| `the new version is installed and healthy, but the site (Caddy) could not be opened. Nothing was rolled back.` | The upgrade worked, only the front door did not start. | Run `./smartcare start`. |
| `... the automatic rollback ALSO failed ... Your backup is safe at <folder>. The site is NOT running correctly.` | Both the upgrade and the automatic way back failed. The site is down. Your data is safe in the backup folder. | 1. Run `./smartcare upgrade --recover`. 2. If that also fails, run `./smartcare restore <backup folder> --yes --with-support` (use the folder it printed). 3. If that fails too, do not delete anything. Send the printed messages, plus `./smartcare logs app --no-follow`, to your provider, and keep the backup folder and your off-server copy of `.env`. |

### If the upgrade is interrupted

Ctrl+C, a lost SSH connection or a crash during an upgrade starts the same automatic way back. If that did not happen (for example the server lost power), you will see it: `./smartcare status` warns "an upgrade did not finish", and `./smartcare start` refuses. Run:

```
./smartcare upgrade --recover
```

If the upgrade stopped before anything was replaced (the site was closed or the backup was running), `--recover` only starts the old site again: there is nothing to lose, so it neither asks nor refuses. If the new release had already been put in, it restores the backup and the old release. In that case it asks you to type `recover` to continue (`--yes` skips the question), and **it refuses while the site is open** (the web front door is running): people may have saved data since the backup, and recovering would replace it. It writes its own log, `upgrade-recover-<time>.log`, in the install folder. If the new version works, nothing needs recovering. If you really want to go back, stop the front door first (`docker compose stop caddy`), then run it again. If there is nothing unfinished it says so and does nothing. The upgrade log and the backup path are in the install folder.

<!-- Sources: docker/smartcare cmd_upgrade, upgrade_recover, upgrade_on_exit, write_state, start_stack_staged, cmd_status, cmd_start (messages quoted above; SMARTCARE_UPGRADE_WAIT default 600; "usage: ./smartcare upgrade --package ..."; "unpack the new release into its OWN folder") -->

### What if the "updates period" has ended?

Your license lists **Updates until** a date (see the License page). Think of it as how long new versions are included.

- **Your software keeps working.** After that date SmartCare runs fully with everything you bought. Nothing is switched off and the mobile app shows no warning. The License page shows a note: "Updates and support ended on <date>. The software keeps working with everything listed here. New versions are not included."
- **Fixes for your current version always install.** A release on the same feature line as the one you run with the same release date, or a patch on your current feature line, installs even after the updates period has ended. The command says so, for example "fixes on your own line are always included" or "patch on your current feature line".
- **Newer versions need a covering updates period.** Each release belongs to a "feature line" with a release date. A newer release installs only if that date is on or before your "Updates until". If not, the command stops and changes nothing, with a message like: "your updates period ended on <date>; this release ... needs an AMC renewal." (AMC is the yearly support renewal; ask your provider.) It also reminds you that fixes for your current line can still be installed.
- **If your license is no longer active**, newer versions are refused but fixes for your current version still install. The command says: "This license is no longer active for new versions. Fixes for your current version can still be installed. Please contact your provider."
- If it says the license state could not be read, fix that first (License page) and try again; nothing was changed.

<!-- Sources: docker/smartcare coverage_decision (rules and messages incl. the "no longer active" message); components/license/messages.ts updatesNote(); docs/PRD.md US-018 -->

## 5. Checking health

### The quick look

```
./smartcare status
```

It shows each container, the web address, the health answer, free disk space, how many backups exist (and the latest), and whether the setup wizard is still waiting. The line `Health:` should look like `{"ok":true,"version":"...","featureLine":"...","edition":"single-firm","db":"ok","storage":"ok","license":"ok"}`.

### From outside (monitoring)

The address `https://service.yourfirm.com/api/health` needs no sign-in. It answers `200` when all is well, and `503` with the same text when the database or storage is down or the license has a problem (`"ok":false`). It shows no business data. Point a free uptime monitor at it, with an alert to your phone or email.

### Warning signs

| What you see | What it means |
|---|---|
| `"db":"down"` | The database container is not running. `./smartcare logs mongo --no-follow`, then `./smartcare start`. |
| `"storage":"down"` | Silo (MinIO-compatible object storage) is not running or not reachable. `./smartcare logs minio --no-follow`. |
| `"license":"problem"` | See "The license page" below. |
| Disk almost full | Delete old backups (or lower `--keep`), remove old Docker images, or add disk. A full disk stops the database. |
| A container keeps restarting | `./smartcare logs <service> --no-follow` and send the output to your provider. |

<!-- Sources: docker/smartcare cmd_status; docs/API.md L4 GET /api/health -->

## Behind Cloudflare or another front proxy

> Status: not yet tested on a real server.

Normally SmartCare sees each visitor's own address, and uses it for limits such as "too many wrong passwords from one address". If you put a proxy in front of SmartCare (Cloudflare, a load balancer), every visitor looks like the proxy unless you tell SmartCare which proxies it may believe. Nothing is trusted by default, so a visitor cannot pretend to be someone else.

At install time list the proxy's addresses (IP addresses or ranges, separated by spaces or commas; or the word `private_ranges` for a proxy inside your own private network):

```
./smartcare install --domain service.yourfirm.com --trusted-proxies "203.0.113.0/24 198.51.100.7"
```

A range that matches everyone (ending in `/0`) is refused, because then any visitor could choose the address SmartCare sees. The word `private_ranges` trusts every private address and gives a warning: list your proxy's exact address instead when you can. This writes the file `caddy-global.d/trusted-proxies.caddy`. Only list a proxy that sees and re-sends the visitor's request itself (such as Cloudflare or a load balancer that ends HTTPS and adds an `X-Forwarded-For` header). Never list one that passes HTTPS through unopened. For Cloudflare, use Cloudflare's published list of its IP ranges (Cloudflare keeps it on its "IP ranges" page), and then also add one line telling Caddy to read the visitor's address from Cloudflare's header. Edit `/opt/smartcare/caddy-global.d/trusted-proxies.caddy` so it reads:

```
servers {
	trusted_proxies static <the ranges you listed>
	trusted_proxies_strict
	client_ip_headers CF-Connecting-IP
}
```

Then restart the front door: `cd /opt/smartcare && docker compose restart caddy`. The folder `caddy-global.d` is part of every backup and comes back with a restore.

<!-- Sources: docker/smartcare cmd_install (--trusted-proxies, writes caddy-global.d/trusted-proxies.caddy with trusted_proxies static and trusted_proxies_strict; valid_proxies accepts addresses, CIDR ranges and private_ranges); docker/Caddyfile (header_up X-Real-IP {client_ip}; comment about CF-Connecting-IP) -->

## 6. Logs

```
./smartcare logs app                  follow the app's log live (press Ctrl+C to stop)
./smartcare logs app --no-follow      print the latest 200 lines and stop
./smartcare logs caddy --no-follow    web front door: certificate and access problems
./smartcare logs mongo --no-follow    database
./smartcare logs minio --no-follow    file storage
```

Without a service name you get all of them together. The logs rotate automatically (three files of 10 MB per service), so they never fill the disk. When you send logs to your provider, read them first: they should not contain passwords, but check.

<!-- Sources: docker/smartcare cmd_logs; docker/docker-compose.yml x-logging (json-file, max-size 10m, max-file 3) -->

## 7. The license page

Sign in as the owner or a firm admin and open **License** (the button at the top of Administration, or the address `https://service.yourfirm.com/license`). It shows:

- **Details**: Issued to, Web address, License number, Issued on, **Updates until**, **Software version** (with "Feature line"), and Branding.
- **Limits and usage**: for example number of staff, with how many you use.
- **Features**: what is on.
- **Add features or raise a limit**: ask your provider for a new key, then the owner pastes it into **New license key** and presses **Apply key**. The new key replaces the old one at once, with no restart. A refused key leaves the current one in place.

If there is a problem you see a red box "There is a problem with your license." with a plain reason and the provider's contact. The most common cause is the website being opened under an address the license does not name. You first get a warning period during which everything works. Nothing is ever deleted. Contact your provider with the reason shown.

If your license asks for it, the copy contacts your provider's server about once a month to check the license. If it cannot connect, nothing changes and it keeps working.

If a newer key exists, you see "A newer license key exists for this install. Paste it below." Nothing is locked.

<!-- Sources: components/license/license-view.tsx (headings and row labels: "Issued to", "Web address", "License number", "Issued on", "Updates until", "Software version", "Branding", "Limits and usage", "Features", "Add features or raise a limit", notices); components/license/paste-key-form.tsx ("New license key", "Apply key"); components/owner/owner-administration.tsx (License button); docs/API.md L4 GET/POST /api/license -->

## 8. If the owner's password is lost

> Status: not yet tested on a real server.

The owner account cannot be reset by anyone inside the firm, not even by a firm admin, and there is no "master" override for it. This protects you from a staff member taking over. The way back is a **recovery code from your provider**.

1. Phone or write to your provider (the contact on the License page, or the one in your agreement). They will check that it is really you; expect to be asked questions only the owner can answer.
2. They create a recovery code for your license and your web address. It works **once**, for **48 hours**, and only on your address. Send it to you by a safe route.
3. Open `https://service.yourfirm.com/recover`. The page is **Recover the owner login**. Fill in **Recovery code**, **New password** (12 or more characters with letters and numbers), **Type it again**, and, only if they changed, **New email (optional)** and **New mobile number (optional)**. Press **Reset password**.
4. You see "Password changed". Press **Go to sign in** and sign in with the new password. All older owner sessions are signed out.
5. SmartCare tells the **old** owner contact by WhatsApp (needs template `smartcare_recovery_notice`, see [WHATSAPP.md](WHATSAPP.md)) and by email, so a stranger cannot do this unnoticed. For 14 days a banner reminds the owner that a recovery happened (it can be dismissed for the current browser session). If you did not ask for it, contact your provider at once.

Note: to recover the owner login the license must be valid. With a missing or damaged license ask your provider to fix that first.

If it is a **staff** member who forgot a password: the owner resets firm admins' passwords (**Administration, Firm admins**), and firm admins reset the passwords of their staff, as usual.

<!-- Sources: components/license/recover-view.tsx (page title and labels); docs/API.md L4 POST /api/license/recover, owner/admins password; docs/ARCHITECTURE.md P2.10.7 and P2.9 (no override for the owner; 48-hour signed token); lib/license/recovery-notice.ts -->

## 9. Moving a firm's earlier history in

> Status: not yet tested on a real server. This is done by the provider, not by the firm.

If you were a customer of the hosted SmartCare service first, the provider can move your history to your own server. The provider gives you (or copies to the server) an export folder, then, **after setup wizard steps 1 to 4** (license, web address, owner login, your firm) and before the data is used, runs from the install folder:

```
./smartcare import --from /path/to/export-folder            # dry run: checks and shows the plan, writes nothing
./smartcare import --from /path/to/export-folder --execute  # does it
./smartcare import --undo <id> --execute                    # removes an unfinished import (the id is printed by the failed run)
```

The dry run is the default. A real run stops the app for its duration, checks your license limits (it stops with a clear message and changes nothing if a limit would be exceeded) and starts the app again only after a clean finish. If it stops half way, the app stays stopped: run the `--undo` command it prints, then `./smartcare start`. Customers carry over without passwords and set a new one with "Forgot password".

<!-- Sources: docker/smartcare cmd_import, import_finish; scripts/lic/import-firm.ts header; docs/PRD.md US-019 -->

## 10. Quick reference: what to keep safe, off the server

| Keep | Why |
|---|---|
| `.env` and `secrets/mongo-keyfile` | Without them a backup cannot be restored and saved WhatsApp and email passwords are lost. Never share or email them. |
| The latest encrypted backups | Your data. |
| The backup passphrase | Without it the encrypted backups cannot be opened. Keep it apart from the server. |
| Your license key | To reinstall. Your provider also has it. |
| The provider's contact, and the "recovery" note from the wizard | For lost passwords. |
