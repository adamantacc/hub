# Adamant Hub

Staff-only web app for Adamant Accountants. Same look as HUB. (Anton's personal hub).
Built on Cloudflare Workers + D1, code on Adamant's GitHub. Free tier.

## Run it on your Mac

Needs Node.js (https://nodejs.org, the LTS version). Then in Terminal, in this folder:

```
npm install        # once
cp .dev.vars.example .dev.vars   # once
npm run setup      # creates the local database with made-up demo clients
npm run dev        # starts the hub
```

Open http://localhost:8787. Stop with Ctrl+C.
`npm run reset` wipes the local database and starts again with the demo data.

On your Mac there is no Google sign-in. The **View as (test only)** switch at the bottom of
the menu lets you see the hub as each person (owner, admin, staff). It never exists online.

## What's in it

| Menu | Who sees it | What it does |
| --- | --- | --- |
| Clients › Client list | Clients | Directory: name, type, firm, billing, currencies, who works on it, client contact, status. Click → client details (currencies are ticked here) |
| Pricing › Client fees | Pricing | Every client for the last 12 months: transactions, time spent, turnover (with change on a year earlier), what we charge per month, and one status |
| Client fees page (one client) | Pricing | Status with its reasons, Set new fee, Mark as reviewed; five key figures (transactions, time spent, turnover, currencies, what we charge); transactions since the fee was set; Files (list of imports with Undo); Month by month (drop QuickBooks or Bright Manager files on it) (transactions, hours, turnover — imported, or typed by hand — then fee + software + total; current month shown "so far"); hours by service (whole period or one month); notes; time entries |
| Pricing › Price list | Pricing (owner, admin edit) | Hourly rates (Standard £100, Discounted £75 — each client is on one, set in Client details), software (QuickBooks £25/month), services and extra services from the pricing call — prices to be filled in. If the QuickBooks price goes up, clients paying less get a To do to update their fee and invoicing |
| Forms › Subcontractors | Subcontractors | Placeholder for the SUB form |
| Admin › Settings | Owner, admin | People and access, rules for sorting time into services |

Fee status (Client fees — about the fee and the contract only):
- **Raise fee** — fee over a year old *and* the work has grown (transactions +15% or turnover +25%), or the time costs more than we charge
- **Check fee** — fee over a year old, more currencies than when the fee was set, contract not signed or needs updating, or no fee recorded
- **Fee OK** — nothing to do
- **New fee from <month>** — a new fee is typed in for a coming month
- **Fee kept, check <month>** — someone chose "Keep current fee"; stays until that date

Data (Client fees): **Add data** when any month's transactions, hours or turnover is missing more than 3 months after the month ended; otherwise **Up to date**.

Client monitoring page:
- **To do** (always the last 12 months), each with a link to where it's done.
- **Figures** with the period dropdown (also used by Month by month and Hours by service).
- **Files**: drop QuickBooks (.xlsx) or Bright Manager (.csv) files anywhere on the month table. The hub tells them apart, reads the months from the dates inside and saves straight away; updated months are highlighted, and the toast has Undo. It only asks when the file names another client or months already have different figures. Each import can also be undone from the Files list (typed figures stay).
- **Month by month**: black = imported, green = typed by hand. New fee: type it in the month it starts (next 3 months always shown); then tick off **Inform client** and **Update invoicing** in that month's Status.
- **Time entries**: change the service of any entry; "Unsorted only" and "apply to all with the same description".
- Contract status (Signed + date / Not signed / Needs updating) is set in **Client details**.

A drop in work is never a reason to lower the fee: it shows only as a neutral note.
Client numbers (C001 …) are used only behind the scenes and are never shown.

## How the data is kept

Every table matches one spreadsheet tab, one row per record, no formulas:
`people`, `clients`, `fees`, `time_entries`, `monthly_figures`, `service_rules`, `import_log`, `settings`.
Totals, £ per hour and fee vs time are calculated when a page opens — never stored.

For now this lives in the local database. Next step: the same tabs in Google Drive spreadsheets
(Clients Database + Client Data), with original files saved to
`Clients › <client> › <year>`, named by month and source: `2026-01 QuickBooks.xlsx`, `2026-01–2026-12 Bright Manager.csv`. The year is the one the period starts in; a new file for the same period replaces the old one.

Privacy rules built in:
- Bright Manager's **Full Description** is never saved or sent to the server (it can hold
  names, emails, NI numbers). It's only used in the browser to help sort "Untitled Recording" entries.
- Re-importing the same Bright Manager file never duplicates entries (Time ID).
- Importing the same QuickBooks month twice asks before replacing; the earlier file is kept.

## Files

- `src/` — server (Worker): `auth.js` (who's signed in, sections), `modules/` (API), `lib/stats.js` (calculations)
- `public/` — the web app: `app.js` (menu, routing), `modules/` (pages), `parsers.js` + `xlsx.js` (reading exports, no outside libraries)
- `migrations/` — database tables
- `seed/demo.sql` — made-up demo data (not real clients)
- `test/` — `npm test`

## Going online (later)

1. Adamant GitHub repo; Cloudflare account with the adamant-accountants.com domain.
2. `npx wrangler d1 create adamant-hub` → put the id in `wrangler.jsonc`.
3. Cloudflare Access (Zero Trust): only Adamant Google accounts, 2-Step Verification on.
   Set vars `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`. Remove `DEV_MODE`.
4. Add the real people in Settings (owner first).


## Bulk import of earlier files

For files made before the hub (QuickBooks transaction lists, Profit and Loss by month, Bright Manager time exports).
Runs on your computer, free, nothing is sent anywhere.

1. Put the files in one folder (subfolders are fine; folder names don't matter, the company is read from inside each file).
2. In Terminal, in the hub folder:

   ```
   node tools/bulk-import.mjs "/path/to/that folder"
   ```

3. It writes a `bulk-import-output` folder next to it:
   - `report.csv`: one line per company: months found, gaps, different names for the same company, yearly P&L totals it couldn't split into months.
   - `files.csv`: every file and how it was read, or why it was skipped.
   - `hub-import.json`: the file for the hub.
4. Check `report.csv`. To fix a company name, edit the name in the file it came from, or merge later in the hub.
5. In the hub: Settings › Bulk import of earlier files › Choose hub-import.json. It shows which companies are new and which are already in the hub, then imports them one by one.

Rules: new companies become clients with just their name. Only empty months are filled; nothing already in the hub (imported or typed) is changed. Turnover comes from the Total Income line of a Profit and Loss with a column per month; a P&L with one total for the year is only listed in the report. Each company's import shows in its Files list as "Earlier files" and can be undone; a client the import added is removed too if nothing else was added to it.
