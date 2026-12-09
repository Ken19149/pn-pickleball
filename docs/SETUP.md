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

Optional: protect `staging.pnpickleballclub.com` with **Zero Trust → Access** so only
you and your dad can open it.

---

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
