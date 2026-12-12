# Install SmartCare on your own server

This guide is for a firm owner, or the small IT shop helping them. You do not need to know how to program. You do need to be able to log in to a Linux server and type a few commands.

> Status: not yet tested on a real server. The install, backup and restore commands have run successfully in the project's automatic tests (a clean Ubuntu build machine). No firm has installed this on its own server yet, so expect to report small problems to your provider.

Related guides in this folder: [WHATSAPP.md](WHATSAPP.md), [EMAIL.md](EMAIL.md), [OPERATIONS.md](OPERATIONS.md). If your provider hosts SmartCare for you, you do not need this guide.

## What you are installing

One SmartCare "copy" for one firm. It runs as five small programs (called containers) on your server:

| Part | What it does |
|---|---|
| SmartCare app | The website and the mobile app's back end. |
| MongoDB | The database. |
| Silo (MinIO-compatible object storage) | Keeps photos, PDFs and logos. |
| Caddy | The front door. It gets the HTTPS padlock (a free Let's Encrypt certificate) automatically and sends visitors to the app. |
| A one-time helper | Creates the storage folders at start-up and then exits. |

Your data stays on your server. Nothing is sent to the provider, except an optional license check if your license turns it on.

<!-- Source: docker/docker-compose.yml (services app, mongo, minio, minio-init, caddy); docker/THIRD_PARTY.md (naming) -->

## 1. What you need before you start

| Item | Requirement |
|---|---|
| Server | A Linux server (a cloud VPS is fine) that you can log in to with administrator rights (`sudo`). |
| CPU | 2 cores or more, 64-bit x86 (Intel or AMD). The CPU must support AVX (a standard feature of almost every x86 server made since about 2013). See the check below. The current package is built for x86 only; an ARM server cannot run it yet and the installer says so. |
| Memory (RAM) | 4 GB. The installer warns if the server has less. |
| Disk | 40 GB free as a minimum. Backups also use disk (see [OPERATIONS.md](OPERATIONS.md)), so a bigger disk or a second disk for backups is wise. |
| Operating system | 64-bit Ubuntu Server 22.04 LTS or 24.04 LTS is what we recommend. The scripts use ordinary Linux tools, but other systems are not part of the tests. |
| Docker | Docker Engine with the "compose" plugin. The command `docker compose version` must print a version. Install it by following Docker's own instructions for Ubuntu (search for "Install Docker Engine on Ubuntu"). The installer also needs `openssl` and `curl`, which Ubuntu already has. |
| Ports | 80 and 443 (TCP) open to the internet, and not used by another program on the server. Port 80 is needed to get the HTTPS certificate. |
| A domain name | A web address you control, for example `service.yourfirm.com`. SmartCare needs a real name, not a bare IP address. |
| The release package | A file named `smartcare-<version>.tar.gz` and a matching `.sha256` file, sent to you by your provider. |
| Your license key | A long block of text starting with `SCL1`, sent to you by your provider. It is made for one web address (your domain). |

<!-- Sources: docker/docker-compose.yml header (2 vCPU, 4 GB, 40 GB; only Caddy publishes 80/443); docker/smartcare check_cpu, preflight, cmd_install (RAM warning under 4 GB); components/license/wizard.tsx (placeholder "SCL1...") -->

Ubuntu LTS version and the "40 GB free" figure are our recommendation. The repository only states the 2 CPU, 4 GB and 40 GB minimum.

### Check the CPU (30 seconds)

Log in to the server and run:

```
grep -m1 -o -w avx /proc/cpuinfo
```

If it prints `avx`, you are fine. If it prints nothing, the installer will stop with a clear message and change nothing. On a virtual machine, ask your hosting company to set the CPU type to "host" (or to allow AVX), or pick another plan.

The current package is built for x86-64 servers only. On an ARM server the installer stops with a message that the release is built for another type of computer. Ask your provider for an ARM package, or use an x86 server.

<!-- Source: docker/smartcare check_cpu -->

## 2. Point your domain at the server (DNS)

Do this first. It can take from a few minutes to a few hours to spread across the internet.

1. Find your server's public IP address (your hosting company's control panel shows it).
2. In the place where your domain is managed, add an **A record**: name `service` (for `service.yourfirm.com`), value = the server's IP address. If your server also has an IPv6 address, you may add an AAAA record too. Do not add an AAAA record unless the server really answers on IPv6.
3. Check it from your own computer: `ping service.yourfirm.com` should show the server's IP address.

The installer checks the name and warns if it cannot find it yet. It then asks "Continue anyway?". It is better to wait and fix DNS first, because the HTTPS certificate is only issued once DNS is right and ports 80 and 443 are reachable.

If you use Cloudflare for DNS, turn the orange cloud (proxy) off while installing. Using SmartCare behind Cloudflare or another proxy needs one extra setting: see "Behind Cloudflare or another front proxy" in [OPERATIONS.md](OPERATIONS.md).

<!-- Sources: docker/smartcare cmd_install (getent warning text, "Continue anyway?"); docker/Caddyfile (client_ip comment) -->

## 3. Open the firewall

If the server uses the Ubuntu firewall (ufw), allow web traffic and keep SSH working:

```
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
```

Port 443/udp is optional (it lets modern browsers use a faster protocol). Also check the firewall in your hosting company's control panel, which is separate from ufw.

Only Caddy listens on the internet. The database and storage can only be reached from inside the server's private Docker network.

<!-- Source: docker/docker-compose.yml (caddy ports 80, 443, 443/udp; mongo and minio publish nothing) -->

## 4. Put the package on the server

On your own computer, check the download is not damaged (the `.sha256` file must be in the same folder):

```
sha256sum -c smartcare-<version>.tar.gz.sha256
```

(On a Mac use `shasum -a 256 -c smartcare-<version>.tar.gz.sha256`.) It must say `OK`.

Copy the package to the server (replace the placeholders) and unpack it into `/opt/smartcare`:

```
scp smartcare-<version>.tar.gz youruser@service.yourfirm.com:~
ssh youruser@service.yourfirm.com
sudo mkdir -p /opt/smartcare
sudo chown "$USER" /opt/smartcare
tar -xzf smartcare-<version>.tar.gz --strip-components=1 -C /opt/smartcare
cd /opt/smartcare
ls
```

You should see `smartcare` (the command), `docker-compose.yml`, `Caddyfile`, a folder named `images`, and a file called `SHA256SUMS`. Your user must be allowed to use Docker: either run `sudo usermod -aG docker "$USER"` once and log in again, or run the commands below with `sudo`.

The installer also checks every file in the package against `SHA256SUMS` and stops, changing nothing, if any file is damaged.

<!-- Sources: .github/workflows/release.yml (package smartcare-<version>.tar.gz with .sha256, folder smartcare-<version>/, images/, SHA256SUMS); docker/smartcare verify_package_sums, preflight -->

## 5. Run the installer

```
cd /opt/smartcare
./smartcare install --domain service.yourfirm.com --email you@yourfirm.com --timezone Asia/Kolkata
```

What the options mean:

| Option | Meaning |
|---|---|
| `--domain` | Your web address, without `https://` and without a path. If you leave it out, the installer asks. |
| `--email` | Optional. Let's Encrypt (the free certificate service) sends certificate expiry notices here. If you leave it out and you are at a keyboard, the installer asks and you can press Enter to skip. |
| `--timezone` | Your business time zone, for example `Asia/Kolkata`, `Europe/London` or `UTC`. It sets the day boundaries for monthly counts. The default is `Asia/Kolkata`. |
| `--project` | Optional. The Docker name of this copy (lowercase letters, digits, `-` and `_`, up to 39 characters). The default `smartcare` is right for a normal server. The installer refuses a name that another SmartCare folder on the same server already uses. |
| `--trusted-proxies` | Optional, only if SmartCare sits behind a proxy such as Cloudflare. Addresses or ranges of the proxy, separated by spaces or commas. A range ending in `/0` (everyone) is refused. See OPERATIONS.md. |
| `--public-url` | Optional. Only changes the web address that the commands print (for example `https://service.yourfirm.com`). It is not needed on a normal server. |
| `--yes` | Do not ask any questions (for scripts). |
| `--image` | Only if your provider tells you to use a specific image name. Normally leave it out: the installer loads the images from the `images` folder. |

What it does, in order: checks Docker and the CPU, loads the images from the package (no internet is needed for that), creates every password and key on this server and saves them in a file named `.env` (readable only by you), starts everything, waits until the database and the app are healthy, and prints the result. The first start can take a few minutes. Running it a second time is refused ("`.env` already exists") so that it can never overwrite your secrets.

To try the install on your own computer without a real domain, use `--domain localhost`. Caddy then makes its own test certificate and your browser shows a warning. This is for testing only.

<!-- Sources: docker/smartcare cmd_install (options, prompts, .env creation, timeouts), usage -->

### What you see at the end

```
SmartCare is running.
  Open:        https://service.yourfirm.com
  Setup code:  ABCDE-12345
               Valid until 2027-01-01T10:00:00.000Z
```

The code above is an example only. Your code is different.

**Do these two things now, before anything else:**

1. Copy `/opt/smartcare/.env` and `/opt/smartcare/secrets/mongo-keyfile` to a safe place that is **not** this server (a password manager's file storage, an encrypted USB stick, or your IT shop's safe). The `.env` file holds the key that unlocks your saved WhatsApp and email settings. It cannot be recovered if lost, and a backup cannot be restored on a new server without these two files.
2. Keep the setup code for the next section.

<!-- Sources: docker/smartcare cmd_install output ("SmartCare is running.", "Open:", "Setup code:", "IMPORTANT: copy these two items"); .env header comment -->

### If the setup code is not shown

Run:

```
./smartcare setup-code
```

It prints the code and when it stops working. A code is valid for 24 hours. If it has expired or you lost it, run `./smartcare setup-code --new`. That issues a fresh code, and the old one stops working. After the setup wizard is finished there is no code any more and the command says so.

<!-- Sources: docker/smartcare cmd_setup_code; scripts/lic/print-setup-code.ts; docs/API.md L4 setup code (24 h) -->

### HTTPS (the padlock)

You do nothing. When you first open your address, Caddy asks Let's Encrypt for a certificate. This needs DNS to be correct and ports 80 and 443 to be open. The first certificate can take up to a minute. If the page does not open:

- Check DNS again (`ping service.yourfirm.com`).
- Check both ports from outside (your hosting company's firewall, and ufw).
- Look at `./smartcare logs caddy --no-follow` for the reason.

Certificates renew by themselves. They are stored in a Docker volume on the server. A restore onto a new server gets new certificates automatically once DNS points to the new server.

<!-- Sources: docker/Caddyfile (automatic HTTPS), docker/smartcare cmd_install final messages -->

## 6. The first-run setup wizard

Open your address (`https://service.yourfirm.com`) in a browser. SmartCare shows **Set up SmartCare** with one field.

**Enter the setup code.** Type it in the field **Setup code** and press **Continue**. It keeps strangers from setting up your server before you do. Capital letters and the dash do not matter.

The wizard has seven steps, shown along the top: **License, Web address, Owner login, Your firm, Connections, Health check, Done**. You can stop and come back later; the wizard continues where you left off (enter the setup code again).

### Step 1. License

Heading: "Welcome. Paste your license key."

1. Paste the whole key into **License key**.
2. Press **Check key**. The check works offline, nothing is sent to anyone.
3. A summary appears under "Key checked. This is what you bought.": firm, web address, features, limits, "Updates until", license number.
4. Press **Continue**.

If the key is refused, the message says why (for example it is damaged, it is not for this kind of install, or it does not allow this web address). Ask your provider for a corrected key.

### Step 2. Web address

Heading: "Confirm your web address". Press **Confirm this address**. SmartCare checks that the address you are using is one your license allows. If not, it shows the address it saw and the addresses the license allows. Fix the domain you installed with, or ask your provider for a key for the right address.

### Step 3. Owner login

Heading: "Create the owner login". This is the main login of your firm. It adds staff, sets roles and manages settings. It cannot change which features you bought.

| Field | What to enter |
|---|---|
| Your name | Your full name. |
| Mobile number | You sign in with it. |
| Email | A working email address. |
| Password | At least 12 characters, with letters and numbers. |
| Type it again | The same password. |

There is also a tick box, **Ask the owner to choose a new password at first sign-in**. Tick it only when you are setting this copy up for someone else (for example your IT shop for the firm owner): the owner signs in with the password above and is then forced to choose their own. Leave it unticked when you are the owner.

Press **Create login**. Read the blue note "If you forget this password": the only way back in is a recovery code from your provider (see [OPERATIONS.md](OPERATIONS.md), "If the owner password is lost"). Write the note down.

### Step 4. Your firm

Heading: "About your firm". It shows on your screens, printed papers and WhatsApp messages.

Fields: **Firm name** (filled in from the license, you may shorten it), **Address**, **Phone for customers**, **Email**, **Website (optional)**, **Logo (optional)** (PNG or JPG, square, at least 256 px, under 2 MB). Press **Continue**.

### Step 5. Connections

Heading: "Connect your services". You can finish these later in Administration, then Integrations, so only connect what you have today. You must connect or skip both WhatsApp and email to go on.

- **File storage.** Already set up by the installer. Press **Test connection**. You should see "Connected".
- **WhatsApp Business** (marked "Optional now"). Needs your own WhatsApp Business number and approved message templates. Follow [WHATSAPP.md](WHATSAPP.md). The fields are **Phone number ID**, **Access token**, **Business account ID**, **App secret** and **Webhook verify token**, plus an optional "Send a test message to" number. Press **Save and test connection**, or **Skip WhatsApp for now**. If you skip it, automatic WhatsApp messages are not sent, and sign-in by WhatsApp code and "forgot password" by code do not work until you connect it. You can still sign in with your password.
- **Email (SMTP)** (marked "Optional now"). Follow [EMAIL.md](EMAIL.md). The fields are **Mail server**, **Port**, **Use a secure connection (SSL/TLS)**, **User name**, **Password**, **Send from**, plus an optional "Send a test email to" address. Press **Save and test connection**, or **Skip email for now**.

Then press **Continue**.

### Step 6. Health check

A list of checks, each marked OK or Fix: `db` (database), `replicaSet`, `storage`, `license`, `clock`, `whatsapp` and `email`. WhatsApp and email never block you. Press **Run again** after a fix, then **Continue**. A clock warning means the server's date or time is wrong: fix the server clock (`timedatectl`) and run the check again.

### Step 7. Done

Heading: "Finish setup". Press **Finish setup**. The wizard closes for good: it cannot be run again to make another owner. A "Still to do" list shows what you skipped. Press **Open SmartCare** and sign in with the mobile number and password you created.

<!-- Sources: components/license/wizard.tsx (all headings, field labels and buttons quoted above); components/license/messages.ts (STEP_LABEL, MIN_PASSWORD 12, stillToDo); lib/integrations/whatsapp-config.ts; docs/API.md L4 (setup wizard) -->

## 7. After the wizard

1. Sign in. The owner sees **Administration** with these tabs: Firm admins, Users and permissions, Branding, Integrations, Tally collections, Inquiries, Data export. The **License** button at the top shows your license.
2. Copy your off-server safe-keeping again if you changed anything.
3. Set up a daily backup now: [OPERATIONS.md](OPERATIONS.md).
4. Add your staff (firm admins first), then connect the mobile app (next section).

<!-- Source: components/owner/owner-administration.tsx, components/owner/logic.ts (OWNER_ADMIN_TABS) -->

## 8. Connect the mobile app

> Status: not yet tested on a real server. The store app can only connect to company servers once your provider tells you that the released app supports it. Until then, treat this section as what will happen, not what works today.

Staff use the normal SmartCare app from the store. They tell it to use your firm's server instead of the default one.

For the owner or a firm admin:

1. Sign in on the web. Open **Administration, then Integrations**, and scroll to the card **Connect the mobile app**. (Firm admins find the same card at the bottom of their Employees tab.) It shows a QR code and the **Server address**. If your license has a company code, it also shows the **Company code**.
2. On each phone, open the SmartCare app. On the sign-in screen tap the small link **Using a company server?**. The screen is called **Connect to your company**.
3. Choose one of three ways:
   - **Scan QR code**: scan the code shown on the web page. This is the main way.
   - **Company code**: type the code in **Company code** and tap **Find company**. This looks the code up with the SmartCare directory and needs the code to be in your license, so ask your provider whether yours has one.
   - **Or the web address**: type `service.yourfirm.com` and tap **Connect**.
4. The app checks that this is a genuine SmartCare server whose license allows that address, then shows your firm name. Tap **Connect to <your firm>**, then sign in with your own account.

Good to know: the app only connects over HTTPS; if your certificate is wrong it refuses with a clear message. To use a different company later, use **Switch company** on the sign-in screen; it signs out and clears the phone's saved data. If the phone cannot reach the server, the app keeps working offline with saved data. If the server stops matching its license, the app signs staff out with the message "This company's server has changed". Owner-only screens (Integrations, License) are web-only. Scanning the QR with the phone's normal camera only opens a page that says to scan from inside the app.

<!-- Sources: components/owner/connect-mobile.tsx ("Connect the mobile app", "Server address", "Company code"); components/dashboards/firm-admin-dashboard.tsx:1156; smart_care_flutter/lib/auth/login_screen.dart:225 ("Using a company server?", "Switch company"); smart_care_flutter/lib/auth/connect_screen.dart ("Connect to your company", "Scan QR code", "Company code", "Find company", "Or the web address", "Connect", "Connect to <firm>"); app/connect/page.tsx; smart_care_flutter/lib/core/trusted_keys.dart; lib/services/directory.service.ts (company code comes from the license); docs/PRD.md US-020 -->

## 9. If something goes wrong

| Symptom | What to try |
|---|---|
| The installer says the CPU has no AVX | See the CPU check above. Nothing was changed; fix and run install again. |
| "`.env` already exists" | The server is already installed. Use `./smartcare status`. To start from nothing, a technician must remove the stack and its Docker volumes first. The installer never overwrites secrets. |
| The page does not open | DNS, ports 80 and 443, then `./smartcare logs caddy --no-follow`. |
| "Setup code" refused | The code may have expired (24 hours) or been replaced. Run `./smartcare setup-code`, or `./smartcare setup-code --new`. After too many wrong tries the server waits before accepting more. |
| The app does not become healthy | `./smartcare logs app --no-follow` and `./smartcare logs mongo --no-follow`. Send the output to your provider. |

<!-- Sources: docker/smartcare cmd_install die messages; docs/API.md L4 (setup code limits) -->
