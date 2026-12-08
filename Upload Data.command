#!/bin/bash
# Double-click to copy the client data from this Mac's hub to the online hub.
# It REPLACES everything online with what is on this Mac. Use it once, to move in.
# After people start working online, the online hub is the real one: don't run this again.
cd "$(dirname "$0")" || exit 1
exec > >(tee upload-data.log) 2>&1

DB=".wrangler/state/v3/d1/miniflare-D1DatabaseObject/9ba2b04bf514d9facfd57ed57d849e77241a7adc99d1c1545d06688b43d84248.sqlite"
OUT="backups/online-data.sql"
[ -f "$DB" ] || { echo "Local hub data not found."; read -r -p "Press Enter to close." _; exit 1; }
mkdir -p backups

echo "== Preparing the data from this Mac =="
python3 - "$DB" "$OUT" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
def q(v):
    if v is None: return 'NULL'
    if isinstance(v, (int, float)): return repr(v)
    return "'" + str(v).replace("'", "''") + "'"
out, n = ["-- Adamant Hub data. Replaces what is online."], 0
tables = [t for (t,) in c.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '_cf_%' and name != 'd1_migrations' order by name")]
for t in tables:
    cols = [r[1] for r in c.execute(f'pragma table_info("{t}")')]
    out.append(f'DELETE FROM "{t}";')
    for row in c.execute(f'select * from "{t}"'):
        out.append(f'INSERT INTO "{t}" ({",".join(chr(34) + x + chr(34) for x in cols)}) VALUES ({",".join(q(v) for v in row)});'); n += 1
open(sys.argv[2], 'w').write("\n".join(out) + "\n")
print(f"{n} rows from {len(tables)} tables, {c.execute('select count(*) from clients').fetchone()[0]} clients")
PY

echo
read -r -p "This replaces all data in the ONLINE hub with the data on this Mac. Type yes to continue: " ok
[ "$ok" = "yes" ] || { echo "Stopped, nothing uploaded."; read -r -p "Press Enter to close." _; exit 0; }

echo "== Uploading =="
npx wrangler d1 execute adamant-hub --remote --file="$OUT" --yes || { read -r -p "Press Enter to close." _; exit 1; }

echo
echo "Done. Open https://hub.adamant-accountants.workers.dev and check the clients are there."
read -r -p "Press Enter to close." _
