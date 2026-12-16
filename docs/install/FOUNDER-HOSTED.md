# Hosting a SmartCare copy for a firm (internal, for the Founder)

INTERNAL: this guide is not part of the customer package. It is the recipe for running a firm's own SmartCare copy on **your** server (VPS), for firms that pay a hosting fee instead of running their own server. It is written for you and your technician.

> Status: not yet tested on a real server. Nothing here has been run with two copies on one machine. Two limits are listed under "Known limits" below.

Read [INSTALL.md](INSTALL.md) and [OPERATIONS.md](OPERATIONS.md) first. A hosted copy is the same package, installed the same way. This guide only adds what is different.

## The idea in one picture

One folder per firm. Each folder is a complete, separate SmartCare: its own database, its own file storage, its own passwords, its own web address. They only share the server and the front door (ports 80 and 443).

```
/srv/smartcare/
  acme/        the firm "acme":  service.acme.example   (own .env, own volumes)
  borel/       the firm "borel": service.borel.example
/srv/releases/ unpacked release packages, used for upgrades
```

A firm's copy never touches the smarttcare.com (SaaS) database, and no firm's data is in another firm's database.

<!-- Sources: docs/ARCHITECTURE.md P2.13.1 (Founder-hosted copies: one directory per firm, own app container, database and bucket with separate credentials, never the SaaS database); docs/PRD.md Q12 -->

## Recommendation for now

**Use one server per firm (way A below) until way B has been tested on a real machine.** Way B has never been run with two copies on one server.

> **Never list the passthrough proxy in `--trusted-proxies`.** The nginx `stream` recipe below passes HTTPS through unopened, so it cannot tell each firm's Caddy who the visitor is. If you list it as trusted anyway, any visitor could put a false address in a request and get past the per-address limits (sign-in tries, setup code tries). Leave `--trusted-proxies` out for way B. Use it only for a proxy that ends HTTPS itself and adds `X-Forwarded-For` (see OPERATIONS.md), and never with a range ending in `/0` (the installer refuses it).

## Two ways to host

| Way | When | Effort |
|---|---|---|
| **A. One small server per firm** | Few firms, or a firm that wants its own box | Simplest and safest: the normal [INSTALL.md](INSTALL.md) on that server. No front proxy, no port tricks, a failure can only hurt one firm. |
| **B. Several firms on one bigger server** (the rest of this guide) | Many small firms | Cheaper. Needs the front proxy below. Plan roughly 1 to 1.5 GB of RAM and 10 to 50 GB of disk per firm, so about 4 to 5 firms on an 8 GB server. |

Each firm's copy runs its own MongoDB and its own Silo (MinIO-compatible object storage). Sharing one MongoDB or one Silo between firms is **not** supported by the current package.

## What must never be shared between firms

Every item below must be different for every firm. Never copy one firm's folder to make another firm's.

| Never share | Why / what to do |
|---|---|
| The `.env` file | It holds `JWT_SECRET_KEY` (signs logins), `SETTINGS_ENCRYPTION_KEY` (locks saved WhatsApp and email passwords), `CRON_SECRET`, the database passwords and the storage passwords. `smartcare install` makes new ones for each folder. Never copy a `.env` into a new folder. |
| `secrets/mongo-keyfile` | The database's internal key. Generated per folder. |
| The database and its user | Each copy has its own MongoDB and `smartcare` user. Never point a copy at another firm's MongoDB or at the SaaS one. |
| The storage, buckets and keys | Each copy has its own Silo, buckets (`smart-care`, `smart-care-private`) and service account. |
| The Docker project name | Each firm needs its own `--project` name. The installer refuses a name that another folder on the server already uses. |
| The web address and certificates | One domain per firm, one certificate per firm. The license is made for that domain. |
| The license key | Each key is bound to that firm and its domain(s). |
| Backups and where they go | Separate backup folder, separate encryption passphrase and separate off-server location per firm. Backups contain the firm's secrets. |
| WhatsApp credentials | A firm's own number: its own credentials, typed into that copy only. If you offer **your** number as the paid option, you type your credentials into each such copy's settings (stored encrypted with that copy's own key). Never put them in a shared file. |
| Email (SMTP) credentials | Per copy. |
| The setup code, owner passwords, recovery codes | Per firm. |
| Anything from the SaaS: its database, `LICENSE_SIGNING_KEY`, master admin passwords | Never on a hosted copy's server. The license signing key never leaves your signing machine. |

<!-- Sources: docker/smartcare cmd_install (generates every secret per folder; check_project_free); .env.example (LICENSE_SIGNING_KEY); lib/integrations/settings-store.ts -->

## Step by step (way B)

### 0. The server

Same requirements as [INSTALL.md](INSTALL.md) section 1 (x86-64 CPU with AVX, Ubuntu, Docker with compose), sized for the number of firms. Ports 80 and 443 belong to the **front proxy**, not to any firm's Caddy.

### 1. One folder per firm

```
sudo mkdir -p /srv/smartcare/acme
sudo chown "$USER" /srv/smartcare/acme
tar -xzf smartcare-<version>.tar.gz --strip-components=1 -C /srv/smartcare/acme
```

### 2. Choose the ports and a project name for this firm

Each firm's Caddy must publish on host ports that no other copy uses. Keep a table:

| Firm | Folder | Project name | HTTP_PORT | HTTPS_PORT |
|---|---|---|---|---|
| acme | `/srv/smartcare/acme` | `sc-acme` | 8081 | 8443 |
| borel | `/srv/smartcare/borel` | `sc-borel` | 8082 | 8444 |

`HTTP_PORT` and `HTTPS_PORT` are the settings `docker-compose.yml` offers for "a Founder-hosted copy behind another proxy".

### 3. Install each copy

```
cd /srv/smartcare/acme
HTTP_PORT=8081 HTTPS_PORT=8443 ./smartcare install \
  --project sc-acme \
  --public-url https://service.acme.example \
  --domain service.acme.example --email ops@yourcompany.example --timezone Asia/Kolkata
grep -E '^(COMPOSE_PROJECT_NAME|HTTP_PORT|HTTPS_PORT|SMARTCARE_PUBLIC_URL)=' .env
```

`--project` sets the Docker project name (saved in `.env`). `--public-url` makes the commands print the real address, without the high port, instead of `https://service.acme.example:8443`; it changes only what is printed. The last line must show your project name, both ports and the public URL. `./smartcare status` should list containers named `sc-acme-...`. If you give a project name that another folder on the server uses, the installer refuses and tells you.

<!-- Sources: docker/smartcare cmd_install (--project, --public-url, HTTP_PORT/HTTPS_PORT from the environment, check_project_free), public_url(); docker/docker-compose.yml caddy ports -->

### 4. The front proxy (shares ports 80 and 443)

The proxy does **not** open the HTTPS traffic. It looks only at the web address the browser asks for (the "SNI" name) and passes the encrypted traffic, untouched, to that firm's own Caddy. So each firm's Caddy still gets and renews its own Let's Encrypt certificate. Port 80 (domain check and redirect to HTTPS) is passed on by name too.

```
sudo apt install nginx libnginx-mod-stream
```

Put this in `/etc/nginx/nginx.conf` or a file it includes (yours alone, outside the firms' folders), with one `map` line per firm and one port-80 `server` block per firm:

```
stream {
    map $ssl_preread_server_name $sc_backend {
        service.acme.example   127.0.0.1:8443;
        service.borel.example  127.0.0.1:8444;
        default                127.0.0.1:1;      # unknown names: refuse
    }
    server {
        listen 443;
        ssl_preread on;
        proxy_pass $sc_backend;
    }
}

http {
    server {
        listen 80;
        server_name service.acme.example;
        location / { proxy_pass http://127.0.0.1:8081; proxy_set_header Host $host; }
    }
    server {
        listen 80;
        server_name service.borel.example;
        location / { proxy_pass http://127.0.0.1:8082; proxy_set_header Host $host; }
    }
    server { listen 80 default_server; return 444; }
}
```

(If nginx already serves other sites, add only the `stream` block and the `server` blocks.) Then `sudo nginx -t && sudo systemctl reload nginx`. Open ports 80 and 443 in the firewall. The high ports (8081, 8443 and so on) are published by Docker on all addresses, and **Docker's published ports bypass the Ubuntu `ufw` firewall**, so `ufw deny` does not hide them. Block them from outside with your hosting company's network firewall (allow only 80, 443 and SSH), or in Docker's `DOCKER-USER` chain. Each firm's DNS: an A record for its domain pointing at this server.

This recipe is **not yet tested**. Any front door that passes port 443 by server name without terminating TLS, and port 80 by host name, will do (HAProxy, Caddy with the layer-4 plugin).

<!-- Sources: docker/docker-compose.yml caddy comment (host ports for a copy behind another proxy); docker/Caddyfile (site address {$SMARTCARE_DOMAIN}, automatic HTTPS) -->

### 5. The hosted flag

Add the line `FOUNDER_HOSTED=true` to the firm's `.env`, then run `./smartcare start` in that folder (it recreates the app with the new setting). The compose file now passes it to the app. Its effect today: the firm's email setting refuses a mail server on a private or local address, so it cannot be aimed at your database or your cloud's internal services. The same effect is on when the firm's license has `hosting: "founder"`, so do both: issue hosted licenses with hosting "founder" and set the flag.

<!-- Sources: docker/docker-compose.yml (FOUNDER_HOSTED: ${FOUNDER_HOSTED:-}); lib/integrations/email.ts isFounderHosted (FOUNDER_HOSTED=true or license hosting "founder"); lib/license/issuer.ts (hosting "self"|"founder") -->

### 6. Run the setup wizard and hand over

Open the firm's address in your browser, enter its setup code (`./smartcare setup-code` in the firm's folder) and go through the wizard as in [INSTALL.md](INSTALL.md) section 6, with the firm's license key (for the firm's domain, hosting "founder").

At step 3, **Owner login**, fill in the owner's name, mobile number and email with a temporary password, and **tick "Ask the owner to choose a new password at first sign-in"**. Give the owner their mobile number and the temporary password by a safe route; at first sign-in they are forced to choose their own.

For WhatsApp: the firm's own number (the firm creates its templates, [WHATSAPP.md](WHATSAPP.md)), or your number as the paid option: enter your credentials at step 5 or later in Administration, Integrations, of that copy only.

### 7. Mobile app

Staff connect with the QR code on the firm's web page ([INSTALL.md](INSTALL.md) section 8). The address in the QR is the firm's real address (no port), so the front proxy must be in place first.

## Running hosted copies

- **Each folder has its own commands.** Always `cd` into the firm's folder first; `status`, `logs`, `backup`, `restore`, `upgrade` act on that firm only.
- **Backups and restore:** each upgrade and each manual restore leaves one extra backup (kind `upgrade` or `safety`) in the firm's `backups/` folder. `backup --keep N` keeps N normal backups plus only the newest of each of those two kinds, so cleanup is automatic with the cron lines below; check disk use per firm anyway (an upgrade needs about twice the newest backup free). A practice restore needs a new folder, its own `--project` name and its own ports.

```
30 2 * * * cd /srv/smartcare/acme  && ./smartcare backup --keep 14 >> /srv/smartcare/acme/backup-cron.log 2>&1
30 3 * * * cd /srv/smartcare/borel && ./smartcare backup --keep 14 >> /srv/smartcare/borel/backup-cron.log 2>&1
```

- **Upgrades:** unpack the release once, outside any firm folder, then upgrade one firm at a time, off-peak:

```
mkdir -p /srv/releases && tar -xzf smartcare-<new>.tar.gz -C /srv/releases
cd /srv/smartcare/acme && ./smartcare upgrade --package /srv/releases/smartcare-<new> --dry-run
cd /srv/smartcare/acme && ./smartcare upgrade --package /srv/releases/smartcare-<new>
```

  Each upgrade writes its own `upgrade-<time>.log` in that firm's folder, refuses a lower version, and `--recover` only starts the old site again if nothing was replaced yet; otherwise it needs a typed `recover` and refuses while that firm's site is open. Details and the meaning of each ending are in [OPERATIONS.md](OPERATIONS.md). The hosting fee includes updates, so keep each hosted license's "Updates until" ahead of the releases you install, or the command refuses newer versions.
- **Adding a firm:** repeat steps 1 to 4 and 6 with a new folder, project name, ports and a new proxy entry. Never copy a folder.
- **Removing a firm:** take a last backup and give it to the firm. Stop its stack from its folder and delete its Docker volumes only after the firm confirms receipt. Remove its proxy entries and DNS record.
- **Licence review:** Silo is AGPLv3 and MongoDB is SSPL: have a lawyer review the terms before hosting copies for others (see `docker/THIRD_PARTY.md`).

## Known limits (internal)

1. **Client addresses with the passthrough proxy.** The proxy above forwards raw encrypted traffic, so each firm's Caddy sees the proxy as the visitor. For one firm all users then share one address for per-address limits (sign-in tries, setup code tries). Not shared across firms. `--trusted-proxies` must NOT be used with this proxy (see the warning near the top): it helps only for a proxy that ends TLS itself and sends `X-Forwarded-For`. Decide whether to accept this or to use way A.
2. **Mobile company code and WhatsApp webhooks.** If you offer your own WhatsApp number to hosted firms, Meta sends a number's webhook to one address; where delivery statuses go for hosted copies is an open decision. Company codes typed in the app are looked up in your own directory on smarttcare.com.

## Checklist before the first hosted firm goes live

- [ ] A decision on the two known limits above.
- [ ] The front proxy tested with two dummy firms, including a certificate being issued and renewed for each.
- [ ] Each firm's folder has its own project name and ports; `docker ps` shows only the expected names.
- [ ] Each firm's license is issued for its domain, with hosting "founder", and `FOUNDER_HOSTED=true` is in its `.env`.
- [ ] Nightly encrypted off-server backups per firm; one restore tested on a spare machine.
- [ ] Each firm's `.env` and `secrets/mongo-keyfile` stored in your own safe, separate per firm.
- [ ] The licence review of Silo (AGPLv3) and MongoDB (SSPL) done.
