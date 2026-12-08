#!/usr/bin/env bash
# Cloudflare Pages build command (see docs/SETUP.md). Installs the pnpm version
# pinned in package.json, then builds only the web app and what it depends on.
set -euo pipefail
cd "$(dirname "$0")/.."
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
mkdir -p "$HOME/.local/bin"
export PATH="$HOME/.local/bin:$PATH"
command -v pnpm >/dev/null || corepack enable --install-directory "$HOME/.local/bin" pnpm
pnpm install --frozen-lockfile --filter "@pnpb/web..."
pnpm --filter @pnpb/web build
