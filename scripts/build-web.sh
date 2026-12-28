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

# Only the production site (main branch) may appear on Google. Every other build
# (staging, local) is marked noindex: header + meta tag, and a robots.txt with no sitemap.
# Cloudflare Workers Builds sets WORKERS_CI_BRANCH; without it the build counts as not production.
dist=apps/web/dist
if [[ "${WORKERS_CI_BRANCH:-}" == main ]]; then
  echo "Search engines: allowed (production build from main)"
else
  echo "Search engines: blocked (branch '${WORKERS_CI_BRANCH:-none}', not main)"
  sed -i 's|^/\*$|/*\n  X-Robots-Tag: noindex, nofollow|' "$dist/_headers"
  grep -q 'X-Robots-Tag: noindex' "$dist/_headers" || { echo "could not add noindex to _headers" >&2; exit 1; }
  sed -i 's|<head>|<head>\n    <meta name="robots" content="noindex, nofollow" />|' "$dist/index.html"
  grep -q 'name="robots"' "$dist/index.html" || { echo "could not add noindex to index.html" >&2; exit 1; }
  printf 'User-agent: *\nAllow: /\n' > "$dist/robots.txt"
  rm -f "$dist/sitemap.xml"
fi
