# Setup & operations

## Overview

| Piece | Where | How it updates |
|---|---|---|
| Web app (`apps/web`) | Cloudflare Pages | Automatically on every push (`main` → production, `staging` → staging) |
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

## 3. Cloudflare Pages (web app)

Dashboard → **Workers & Pages → Create → Pages → Connect to Git** → select
`Ken19149/pn-pickleball`.

| Setting | Value |
|---|---|
| Project name | `pn-pickleball` |
| Production branch | `main` |
| Framework preset | None |
| Build command | `bash scripts/build-web.sh` |
| Build output directory | `apps/web/dist` |
| Root directory | *(empty)* |
| Environment variables (Production **and** Preview) | `NODE_VERSION` = `24`, `SKIP_DEPENDENCY_INSTALL` = `1` |

Then **Custom domains**:
1. Add `pnpickleballclub.com` (production).
2. Add `staging.pnpickleballclub.com`, then in **DNS** change its CNAME target to
   `staging.pn-pickleball.pages.dev` (the alias of the `staging` branch).

The web app picks its API from its own hostname (`packages/shared/src/config.ts`), so no
API URL needs to be configured in Pages.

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
