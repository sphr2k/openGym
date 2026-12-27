#!/usr/bin/env bash
# Builds the Worker from the pinned upstream and the overlay. Cloudflare Workers Builds runs this.
set -euo pipefail
cd "$(dirname "$0")"

install() { npm ci --prefix "$1" --ignore-scripts --no-audit --no-fund; }

install .
node overlay.ts apply
install upstream/frontend
install upstream/mcp
install worker
npm run build --prefix upstream/frontend
node upstream/scripts/catalogue/stage-media.mjs upstream/frontend/dist
npm test --prefix worker
npm run build --prefix worker
