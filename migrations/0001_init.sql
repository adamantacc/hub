-- Adamant Hub — first version.
-- On your computer this local database stands in for the Google Drive spreadsheets.
-- Every table matches one spreadsheet tab (one header row, one record per row),
-- so moving to Drive later only changes where rows are read and written.

-- Who can use the hub and what they see (Settings page).
CREATE TABLE people (
  email      TEXT PRIMARY KEY,          -- Adamant Google account
  name       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'staff',   -- owner | admin | staff
  sections   TEXT NOT NULL DEFAULT '[]',      -- JSON list of section keys (staff only)
  active     INTEGER NOT NULL DEFAULT 1
);

-- Mirrors the Clients Database "Clients" tab (plus Entity, Billing, Review).
CREATE TABLE clients (
  id         TEXT PRIMARY KEY,          -- C001 … (same IDs as the Clients Database)
  name       TEXT NOT NULL,
  type       TEXT,                      -- Company | Sole trader
  entity     TEXT,                      -- AA (Adamant Accountants Ltd) | ABA (Adamant Business Accounting Ltd)
  billing    TEXT,                      -- Monthly | Annual
  status     TEXT NOT NULL DEFAULT 'Active',
  contact    TEXT,                      -- Adamant staff member working on the client
  contact_name  TEXT,                   -- client's contact person (First name + Surname)
  contact_email TEXT,
  contact_phone TEXT,
  priority   INTEGER,                   -- review queue 1–4, empty = not queued
  flags      TEXT,                      -- free text, e.g. "No contract"
  notes      TEXT
);

-- "Fees" tab: one row per fee change. Current fee = latest row.
CREATE TABLE fees (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id  TEXT NOT NULL,
  from_date  TEXT NOT NULL,             -- YYYY-MM-DD
  monthly    REAL NOT NULL,
  software   REAL NOT NULL DEFAULT 0,
  note       TEXT
);

-- "Time" tab: one row per Bright Manager entry. Full Description is never stored.
CREATE TABLE time_entries (
  time_id    TEXT PRIMARY KEY,          -- Bright Manager Time ID (re-imports never duplicate)
  client_id  TEXT NOT NULL,
  staff      TEXT,
  date       TEXT NOT NULL,             -- YYYY-MM-DD
  minutes    REAL NOT NULL,
  rate       REAL,                      -- charge-out rate from Bright Manager
  description TEXT,                     -- Short Description only
  service    TEXT,
  time_type  TEXT,
  source_file TEXT
);
CREATE INDEX time_client_date ON time_entries (client_id, date);

-- "Monthly figures" tab: one row per client and month.
CREATE TABLE monthly_figures (
  client_id    TEXT NOT NULL,
  month        TEXT NOT NULL,           -- YYYY-MM
  transactions INTEGER,
  people_paid  INTEGER,
  turnover     REAL,                    -- typed in by hand, excl. VAT
  source_file  TEXT,
  PRIMARY KEY (client_id, month)
);

-- "Service rules" tab: first matching rule wins (lowest position).
CREATE TABLE service_rules (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  position  INTEGER NOT NULL,
  pattern   TEXT NOT NULL,              -- words to look for in the description
  service   TEXT NOT NULL
);

-- "Import log" tab: every file dropped into the hub.
CREATE TABLE import_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL,
  person     TEXT,
  client_id  TEXT,
  kind       TEXT,                      -- time | transactions
  period     TEXT,
  file_name  TEXT,
  drive_path TEXT,
  result     TEXT
);

-- Single values: charge-out rate etc.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

INSERT INTO settings (key, value) VALUES ('charge_rate', '75');

INSERT INTO service_rules (position, pattern, service) VALUES
  (10, 'confirmation statement', 'Confirmation Statement'),
  (20, 'vat', 'VAT'),
  (30, 'accounts, ct600, ct check, companies house, year end', 'Accounts'),
  (40, 'cis, subcontract, verification, payslip', 'CIS'),
  (50, 'paye, payroll, pension, p11d', 'Payroll'),
  (60, 'bookkeeping, bank', 'Bookkeeping'),
  (70, 'consult, call', 'Consulting');
