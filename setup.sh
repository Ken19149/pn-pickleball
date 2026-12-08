#!/usr/bin/env bash
# PN Pickleball Club — server setup. Safe to run again at any time.
#
#   git clone https://github.com/Ken19149/pn-pickleball.git && cd pn-pickleball && ./setup.sh
#
# 1. installs Docker (Debian/Ubuntu)
# 2. creates envs/*.env with random secrets (existing files are kept)
# 3. sets up the Cloudflare Tunnel connector in Docker
# 4. deploys production (main) and staging (staging branch)
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
cd "$ROOT"

say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
ok() { printf '\033[1;32m✔ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m! %s\033[0m\n' "$*"; }
die() { printf '\033[1;31merror: %s\033[0m\n' "$*" >&2; exit 1; }
confirm() { local a; read -rp "$1 [Y/n] " a; [[ -z $a || $a =~ ^[Yy] ]]; }

[[ $EUID -ne 0 ]] || die "run as your normal user (not root); sudo will be used when needed"
command -v apt-get >/dev/null || die "only Debian/Ubuntu are supported"

# ---------------------------------------------------------------- 1. Docker
say "Docker"
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  ok "already installed ($(docker --version))"
else
  # shellcheck disable=SC1091
  . /etc/os-release
  sudo apt-get update -qq
  sudo apt-get install -y -qq ca-certificates curl git openssl
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" |
    sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -qq
  sudo apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  ok "installed $(docker --version)"
fi
sudo systemctl enable --now docker >/dev/null 2>&1
if ! id -nG "$USER" | grep -qw docker; then
  sudo usermod -aG docker "$USER"
  warn "added $USER to the docker group — log out and in again to use 'docker' without sudo"
fi

# ---------------------------------------------------------------- 2. env files
say "Environment files (envs/)"
mkdir -p envs data/backups/prod data/backups/staging
chmod 700 envs
secret() { openssl rand -hex 32; }

make_app_env() { # make_app_env <env> <web-host> <api-host>
  local env=$1 web=$2 api=$3 f="envs/$1.env"
  if [[ -f $f ]]; then ok "$f exists (kept)"; return; fi
  umask 077
  cat >"$f" <<EOF
# Created by setup.sh on $(date -u +%F). Keep this file private and backed up:
# APP_MASTER_KEY decrypts the API keys stored in the database.
PNPB_ENV=$env
POSTGRES_PASSWORD=$(secret)
APP_MASTER_KEY=$(secret)
BETTER_AUTH_SECRET=$(secret)
PUBLIC_WEB_URL=https://$web
PUBLIC_API_URL=https://$api
WEB_ORIGINS=https://$web$([[ $env == prod ]] && echo ",https://www.$web")
BACKUP_KEEP_DAILY=14
BACKUP_KEEP_WEEKLY=8
EOF
  ok "created $f"
}
make_app_env prod pnpickleballclub.com api.pnpickleballclub.com
make_app_env staging staging.pnpickleballclub.com api-staging.pnpickleballclub.com

# ---------------------------------------------------------------- 3. tunnel token
say "Cloudflare Tunnel"
SYSTEMD_TUNNEL=false
systemctl is-active --quiet cloudflared 2>/dev/null && SYSTEMD_TUNNEL=true
if [[ -f envs/edge.env ]] && grep -q '^CLOUDFLARE_TUNNEL_TOKEN=.\+' envs/edge.env; then
  ok "envs/edge.env has a tunnel token"
else
  token=""
  if $SYSTEMD_TUNNEL; then
    token=$(systemctl cat cloudflared 2>/dev/null | grep -oP -- '--token\s+\K\S+' || true)
    [[ -n $token ]] && ok "found the token of the existing cloudflared system service"
  fi
  if [[ -z $token ]]; then
    echo "Cloudflare dashboard → Zero Trust → Networks → Tunnels → your tunnel → Configure"
    echo "→ copy the token from the install command (the long string after --token)."
    read -rsp "Paste tunnel token: " token && echo
  fi
  [[ -n $token ]] || die "no tunnel token"
  (umask 077 && printf 'CLOUDFLARE_TUNNEL_TOKEN=%s\n' "$token" >envs/edge.env)
  ok "saved envs/edge.env"
fi

# ---------------------------------------------------------------- 4. deploy
say "Deploying production (main)"
./pnpb deploy prod

say "Deploying staging (staging branch)"
if git ls-remote --exit-code --heads origin staging >/dev/null 2>&1; then
  ./pnpb deploy staging
else
  warn "no 'staging' branch on GitHub yet — skipped (create it, then run ./pnpb deploy staging)"
fi

say "Starting the tunnel connector (Docker)"
./pnpb edge up

cat <<'EOF'

In the Cloudflare dashboard → Zero Trust → Networks → Tunnels → your tunnel →
Public Hostnames, make sure these routes exist:

    api.pnpickleballclub.com           →  HTTP  api-prod:3000
    api-staging.pnpickleballclub.com   →  HTTP  api-staging:3000

EOF

if $SYSTEMD_TUNNEL; then
  warn "The old cloudflared system service is still running next to the Docker one."
  echo "  Both serve the same tunnel; the old one cannot reach api-prod/api-staging,"
  echo "  so requests that land on it fail. Disable it once the routes above are set."
  if confirm "Disable the old cloudflared system service now?"; then
    sudo systemctl disable --now cloudflared
    ok "old service disabled (re-enable: sudo systemctl enable --now cloudflared)"
  fi
fi

say "Checking public URLs"
for url in https://api.pnpickleballclub.com/health https://api-staging.pnpickleballclub.com/health; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$url" || true)
  if [[ $code == 200 ]]; then ok "$url"; else warn "$url → HTTP ${code:-timeout} (routes may not be set up yet)"; fi
done

cat <<EOF

$(printf '\033[1;32mSetup complete.\033[0m')  Useful commands:
  ./pnpb status                 what is running
  ./pnpb deploy staging         deploy the latest staging branch
  ./pnpb deploy prod            deploy the latest main branch
  ./pnpb rollback prod          undo the last production deploy
  ./pnpb logs prod api          follow logs

Back up envs/ somewhere safe (e.g. a password manager) — it holds the master keys.
EOF
