# PN Pickleball Club

Court booking system for PN Pickleball Club — LINE rich menu → mobile web app,
PromptPay payments, Thai / English / Chinese.

- **What we're building:** [docs/SPEC.md](docs/SPEC.md)
- **Install & operate:** [docs/SETUP.md](docs/SETUP.md)

```
apps/web         React (Vite) web app → Cloudflare Workers (static files)
apps/api         Hono API + worker, Prisma/PostgreSQL → Docker on the VM
packages/shared  Code shared by both (roles, texts, config)
infra/           Docker Compose files
pnpb             Server command: deploy, rollback, backup, restore, logs
setup.sh         One-time (re-runnable) server setup
```

Quick start on a server: `git clone … && cd pn-pickleball && ./setup.sh`
