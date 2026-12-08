#!/bin/bash
# Double-click to put Adamant Hub online on Cloudflare (step 1: an empty, locked hub).
# Creates the online database once, sets up its tables and the team, and deploys the hub.
# No client data is uploaded. Nobody can sign in until Cloudflare Access is switched on.
# Everything shown here is also saved to go-online.log in this folder.
cd "$(dirname "$0")" || exit 1
exec > >(tee go-online.log) 2>&1

[ -d node_modules ] || npm install

echo "== Checking your Cloudflare sign-in =="
npx wrangler whoami || { echo "Not signed in. Run: npx wrangler login"; read -r -p "Press Enter to close." _; exit 1; }

if grep -q '"database_id": "00000000-0000-0000-0000-000000000000"' wrangler.jsonc; then
  echo "== Creating the online database =="
  out=$(npx wrangler d1 create adamant-hub 2>&1); echo "$out"
  id=$(echo "$out" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
  if [ -z "$id" ]; then
    echo "Couldn't read the database id. If it already exists, its id is in the Cloudflare dashboard (Storage & Databases > D1)."
    read -r -p "Press Enter to close." _; exit 1
  fi
  sed -i '' "s/00000000-0000-0000-0000-000000000000/$id/" wrangler.jsonc
  echo "Database id saved: $id"
fi

echo "== Setting up the online tables and the team =="
npx wrangler d1 migrations apply adamant-hub --remote || { read -r -p "Press Enter to close." _; exit 1; }

echo "== Deploying the hub =="
npx wrangler deploy || { read -r -p "Press Enter to close." _; exit 1; }

echo
echo "Done. The hub is online but locked: nobody can sign in yet."
echo "Next: switch on Cloudflare Access (Claude will guide you)."
read -r -p "Press Enter to close." _
