#!/usr/bin/env bash
# Cloudflare Workers build command (see docs/SETUP.md). Installs the pnpm version
# pinned in package.json, then builds only the web app and what it depends on.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p "$HOME/.local/bin"
export PATH="$HOME/.local/bin:$PATH"
PNPM_VERSION=$(node -p "require('./package.json').packageManager.split('@')[1]")
[[ "$(pnpm -v 2>/dev/null)" == "$PNPM_VERSION" ]] || npm install -g --prefix "$HOME/.local" "pnpm@$PNPM_VERSION"
pnpm install --frozen-lockfile --filter "@pnpb/web..."
pnpm --filter @pnpb/web build
