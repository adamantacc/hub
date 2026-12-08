#!/bin/bash
# Double-click to run Adamant Hub on this Mac. Close this window (or Ctrl+C) to stop it.
cd "$(dirname "$0")" || exit 1
if ! command -v npm >/dev/null 2>&1; then
  echo "Node.js isn't installed. Get the LTS version from https://nodejs.org, then double-click this again."
  read -r -p "Press Enter to close." _; exit 1
fi
[ -d node_modules ] || npm install
[ -f .dev.vars ] || cp .dev.vars.example .dev.vars
[ -d .wrangler/state ] || npm run setup
# Apply any new database changes (safe to run every time; keeps your data).
[ -d .wrangler/state ] && npx wrangler d1 migrations apply adamant-hub --local
(sleep 4; open "http://localhost:8787") &
npm run dev
