# Setup & operations

## Overview

| Piece | Where | How it updates |
|---|---|---|
| Web app (`apps/web`) | Cloudflare Workers (static files) | Automatically on every push (`main` → production, `staging` → staging) |
| API + worker + database | Proxmox VM, Docker | `./pnpb deploy <env>` on the VM |
| Tunnel connector | Proxmox VM, Docker | `./pnpb edge up` |

```
main     ─▶ pnpickleballclub.com           + api.pnpickleballclub.com
staging  ─▶ staging.pnpickleballclub.com   + api-staging.pnpickleballclub.com
```

Workflow: work on `staging` → push → `./pnpb deploy staging` → test on
staging.pnpickleballclub.com → merge `staging` into `main` → push → `./pnpb deploy prod`.

---

## 1. Server (Proxmox VM)

Requirements: Debian 12/13 or Ubuntu, a user with sudo, GitHub access to this private repo.

```bash
# one time: let git use your GitHub login (private repo)
sudo apt install -y gh && gh auth login && gh auth setup-git

git clone https://github.com/Ken19149/pn-pickleball.git
cd pn-pickleball
./setup.sh
```

`setup.sh` installs Docker, generates `envs/prod.env`, `envs/staging.env` (random
secrets) and `envs/edge.env` (tunnel token), deploys both environments and starts the
tunnel connector. Running it again is safe: existing env files are kept.

> **Back up the `envs/` folder** (e.g. into a password manager). `APP_MASTER_KEY`
> decrypts the API keys stored in the database; without it a database backup cannot
> recover those keys (they can be re-entered in the admin page).

### Data on disk

| Path | Content |
|---|---|
| `envs/` | secrets (never committed) |
| `data/backups/<env>/` | database dumps: nightly 03:00, before every deploy/restore, manual |
| `.deploy/` | deploy state: current/previous version, compose file per version |
| Docker volume `pnpb-<env>_db-data` | PostgreSQL data |

---

## 2. Cloudflare Tunnel

The tunnel is **token-based** (remotely managed): routes live in the Cloudflare
dashboard, the server only needs the token. The connector runs in Docker
(`infra/compose.edge.yml`) on the `pnpb-edge` network, so it reaches the APIs by
container name.

Dashboard → **Zero Trust → Networks → Tunnels → (your tunnel) → Public Hostnames**:

| Subdomain | Domain | Service |
|---|---|---|
| `api` | pnpickleballclub.com | `HTTP` `api-prod:3000` |
| `api-staging` | pnpickleballclub.com | `HTTP` `api-staging:3000` |

Only one subdomain level is used (`api-staging`, not `api.staging`) because Cloudflare's
free certificate covers `*.pnpickleballclub.com` only.

If an older `cloudflared` systemd service exists on the machine, `setup.sh` reads its
token and offers to disable it after the Docker connector is running.

---

## 3. Cloudflare Workers (web app)

The web app is plain static files served by Cloudflare Workers (`wrangler.jsonc`).
No server code runs there. Two Workers are built from this one repo:

| Worker | Branch | Domain | Deploy command |
|---|---|---|---|
| `pn-pickleball` | `main` | pnpickleballclub.com | `npx wrangler@4 deploy` |
| `pn-pickleball-staging` | `staging` | staging.pnpickleballclub.com | `npx wrangler@4 deploy --env staging` |

For **each** Worker: Dashboard → **Workers & Pages → Create → Import a repository** →
`Ken19149/pn-pickleball`:

| Field | Value |
|---|---|
| Project name | `pn-pickleball` / `pn-pickleball-staging` (must match the table) |
| Build command | `bash scripts/build-web.sh` |
| Deploy command | see table above |
| Non-production branch deploy command | *(leave as is)* |
| Enable preview builds | **off** (staging has its own Worker) |
| Protect with Cloudflare Access | off (can turn on for staging later) |
| Advanced → Path | `/` |
| Advanced → API token | Create new token (default) |
| Advanced → Variables | `SKIP_DEPENDENCY_INSTALL` = `1` |

After creating each Worker:
1. **Settings → Build → Branch control** → production branch = `main` (prod) or
   `staging` (staging). Re-run the build if the first one used the wrong branch.
2. **Settings → Domains & Routes → Add → Custom domain** → `pnpickleballclub.com`
   (prod) or `staging.pnpickleballclub.com` (staging). Cloudflare creates the DNS record.

Node 26 comes from `.node-version`; `scripts/build-web.sh` installs the pnpm version from
`package.json`. The web app picks its API from its own hostname
(`packages/shared/src/config.ts`), so no API URL needs configuring.

**Search engines:** only the build from `main` may be indexed. `scripts/build-web.sh`
reads `WORKERS_CI_BRANCH` (set by Workers Builds); for any other branch, or a local build,
it adds `X-Robots-Tag: noindex, nofollow` and the robots meta tag and drops the sitemap.
The build log says which: `Search engines: allowed` / `blocked`. Production also serves
`robots.txt` (staff and member pages left out) and `sitemap.xml` (home, book, rules,
privacy, terms).

Optional: protect `staging.pnpickleballclub.com` with **Zero Trust → Access** so only
you and your dad can open it.

---

## 3b. Payments (Stripe PromptPay) and LINE messages

Everything is entered in **Staff area → Integrations** of each site. Staging uses Stripe
**test mode** keys, production the **live** keys. Without Stripe keys, staging shows a
test QR with a "Test payment" button; production refuses to take bookings to payment.

**Stripe** (dashboard.stripe.com, the club's Thailand account)
1. Settings → Payment methods → turn on **PromptPay**.
2. Developers → API keys → copy the **Secret key** (`sk_test_…` in test mode,
   `sk_live_…` in live mode) → Integrations → *Stripe secret key*.
3. Developers → Webhooks → **Add endpoint**
   - URL: `https://api-staging.pnpickleballclub.com/api/webhooks/stripe` (test mode) or
     `https://api.pnpickleballclub.com/api/webhooks/stripe` (live mode)
   - Events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`,
     `refund.updated`, `refund.failed` (refunds wait for the customer's bank account)
   - Copy the endpoint's **Signing secret** (`whsec_…`) → *Stripe webhook signing secret*.
4. Press **Test connection**: it shows TEST/LIVE mode and whether PromptPay is active.
5. Test mode: the QR opens Stripe's test page when scanned with the phone camera;
   approve it there and the booking page turns to "Confirmed" by itself.
   Banking apps (K PLUS etc.) cannot read a test QR: that is expected.
6. Refunds (Staff area → Bookings → a booking → *Give money back* / *Cancel booking*): "back to
   their PromptPay" makes a Stripe refund. Stripe then emails the customer (the address they had
   when paying) for the bank account they paid from, and pays it; the refund shows *Waiting*
   until then. Customers who log in with LINE only have no email, so staff pay them back by
   cash or bank transfer and record that instead. Refunds come out of the Stripe balance.
7. Ignore Stripe's "Setup guide" items *Choose how to accept payments*, *Create a
   product* and *Set up invoices*: this system creates the payments itself. Only
   **Verify your account** matters (needed for live mode).

**Real-money test (before go-live)**, on staging with a 10 THB price:
1. The account owner (Ken, decided 2026-12-20) completes **Verify your account**: business
   details, Thai ID and a Thai bank account in the same name for payouts. Live mode works
   only after this.
2. Switch the dashboard to **live mode** → Settings → Payment methods → PromptPay on.
3. Live mode → Developers → API keys → **Create secret key** → *Building your own integration*
   → *Custom permissions*: **Payment Intents: Write**, **Payment Methods: Write**, **Payment
   Method Configurations: Read**, **Refunds: Write** (staff refunds), everything else None. The key (`rk_live_…`) is shown once:
   keep it in a password manager. If a payment or *Test connection* reports a missing
   permission, add just that one to the key.
   Live mode → Webhooks → Add destination, same 5 events, URL of **staging**:
   `https://api-staging.pnpickleballclub.com/api/webhooks/stripe` → copy its `whsec_…`.
4. Staging → Integrations: paste the live secret key and the live `whsec_…` →
   **Test connection** must say `LIVE mode · … · TH · PromptPay: active`.
5. Staging → Prices → add a promotion "Payment test": fixed price **10 THB**/hour, one
   court, one day (Stripe's smallest THB charge is 10 THB).
6. Book that hour on staging, scan the QR with **K PLUS** (or any Thai bank app) and pay.
   The booking turns "Confirmed", the LINE message arrives, the receipt opens, and the
   payment shows in Stripe (live). The money reaches the bank on Stripe's payout schedule.
7. Afterwards: delete the promotion, put the **test** key + test `whsec_…` back on staging,
   and in Stripe live mode change the webhook URL to production
   (`https://api.pnpickleballclub.com/api/webhooks/stripe`) for go-live.

**LINE messages** (Official Account)
1. LINE Developers → the **Messaging API** channel → Messaging API tab →
   *Channel access token (long-lived)* → Issue → copy.
2. Integrations → *LINE Messaging API channel access token*. Same token on both sites.
3. **Test LINE messaging** shows the OA name and this month's message count.
4. Messages reach customers who logged in with LINE and have added the OA as a friend.
   Every push counts towards the OA's monthly quota; switch events off under
   *Customer messages* if needed.

## 4. Day-to-day commands (`./pnpb`)

```bash
./pnpb status                    # versions and container health
./pnpb deploy staging            # build latest staging branch, backup, migrate, start
./pnpb deploy prod               # same for main
./pnpb rollback prod             # back to the previous version
./pnpb logs prod api             # follow logs (api | worker | db)
./pnpb backup prod               # backup now
./pnpb backups prod              # list backups
./pnpb restore prod data/backups/prod/<file>.dump
./pnpb psql staging              # database shell
./pnpb edge logs                 # tunnel connector logs

# users (run inside the API container)
./pnpb admin prod create-owner you@example.com Your Name   # first administrator, prints a temporary password
./pnpb admin prod list-staff
./pnpb admin prod set-role PN-000123 office                # customer | operator | office | admin
./pnpb admin prod reset-2fa PN-000123                      # lost phone AND recovery codes
```

How a deploy works: build image `pnpb-api:<commit>` → back up the database → run
migrations → start the new containers → wait for the health check. If the new version
is not healthy within 2 minutes, the previous version is started again automatically.

Backups can also be made, downloaded and restored in the staff area → **Backups** (admin,
fresh 2FA code, type the environment's name to restore). A restore there empties the
database, loads the file, then runs the migrations, so a backup from an older version
loads too; if loading fails, the safety backup taken just before is put back. The
`./pnpb restore` command uses `pg_restore --clean` and cannot load a backup from before a
migration that added a table: use the staff page for those.

### Off-site copies (Cloudflare R2)

Backups on the VM are lost with the mini PC (fire, theft, disk failure), so each one is
also copied to Cloudflare R2 (free up to 10 GB; the database is a few MB).

1. Cloudflare dashboard → **R2 Object Storage** → **Create bucket**, e.g. `pnpb-backups`
   (location: Asia-Pacific). One bucket can hold both environments: each goes in its
   own folder (`prod/`, `staging/`).
2. R2 → **Manage API tokens** → **Create Account API token**: permission **Object Read &
   Write**, **apply to this bucket only**. Copy the Access Key ID and the Secret Access
   Key (shown once) — straight into the next step, not into a chat or a file.
3. Staff area → **Integrations** → *Off-site backups (Cloudflare R2)*: Account ID (R2
   overview page), bucket name, Access Key ID, Secret Access Key → **Test connection**
   (writes, lists and deletes a small test file). Do this in production and in staging.

From then on the worker copies every backup that is not in R2 yet within the hour
(nightly ones right after they are made, "Back up now" at once, pre-deploy and
pre-restore ones on the next hourly run) and re-sends a copy that arrived incomplete.
R2 applies the same 14 nightly + 8 weekly retention by itself: a backup deleted on the
VM is **not** deleted in R2. Staff area → Backups shows which backups are in R2, and
System status warns when copies are not set up or fail. The copies are not encrypted by
us (R2 encrypts at rest); the bucket is private and the token reaches only that bucket.
Optional: R2 → bucket → Settings → **Bucket lock rules** (e.g. 30 days) so that not even
a stolen token can delete recent backups. The system expects this: *Test connection*
then says the lock keeps its test file (removed once the lock ends), and old backups the
retention would drop stay in R2 until their lock ends, then go on the next hourly run.

**Starting again on a new server** (the old one is gone):

1. Restore the `envs/` folder from the password manager first. With the same
   `APP_MASTER_KEY`, the restored database can read its stored API keys (Stripe, LINE,
   R2…); with a new one they must all be entered again.
2. Run `setup.sh` (section 1), then log in as admin. An empty database has no admin yet:
   create one with `./pnpb admin <env> create-owner` (section 4).
3. Integrations → enter the R2 values again → Backups: the backups in R2 are listed as
   *Only in R2* → **Copy to this server** on the newest one → **Restore**.

Migrations are **not** undone by a rollback. Write migrations so the previous version
still works with the new schema (add columns/tables first, remove old ones in a later
release). The pre-deploy backup is there if something goes badly wrong.

---

## 5. Uptime

- Containers: `restart: unless-stopped` + health checks; Docker starts on boot.
- VM: Proxmox "Start at boot" ✔. Mini PC: BIOS "Restore on AC power loss = On" ✔.
- UPS recommended for the mini PC and both routers.
- External monitor (must run **outside** the house): e.g. UptimeRobot (free) on
  `https://api.pnpickleballclub.com/health`, alert by email.

---

## 6. Local development (on the VM)

```bash
pnpm install
pnpm dev:db                      # Postgres on 127.0.0.1:5432 (Docker)
cp apps/api/.env.example apps/api/.env
pnpm --filter @pnpb/api db:deploy
pnpm dev                         # API :3000, web :5173
```

Backend tests: `pnpm --filter @pnpb/api test`. The backup tests need `pg_dump` /
`pg_restore` version 17 on the PATH (they are in the API image; locally install
`postgresql-client-17`); without them those tests are skipped. The off-site tests need
an S3-compatible server standing in for R2, given as `R2_TEST_ENDPOINT` (key `testkey`,
secret `testsecret123`); without it they are skipped. For example:

```bash
echo '{"identities":[{"name":"t","credentials":[{"accessKey":"testkey","secretKey":"testsecret123"}],"actions":["Admin","Read","Write","List"]}]}' > /tmp/s3.json
docker run -d --rm --name pnpb-test-s3 -p 127.0.0.1:9100:8333 -v /tmp/s3.json:/s3.json:ro \
  chrislusf/seaweedfs server -s3 -s3.config=/s3.json -volume.max=200 -master.volumeSizeLimitMB=64
R2_TEST_ENDPOINT=http://127.0.0.1:9100 pnpm --filter @pnpb/api test
```
