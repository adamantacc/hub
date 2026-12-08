-- Price list (Monitoring › Price list). Prices for services are filled in by Natalia.
CREATE TABLE price_items (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  key       TEXT UNIQUE,              -- fixed items the hub uses: rate_standard, rate_discounted, software_qb
  section   TEXT NOT NULL,            -- rates | software | services | extras
  name      TEXT NOT NULL,
  price     REAL,                     -- £, empty until set
  unit      TEXT,                     -- per hour, per month, per quarter, per year, per employee a month, one-off …
  note      TEXT,
  position  INTEGER NOT NULL DEFAULT 0
);

-- Which hourly rate a client is charged: standard (£100) or discounted (£75, older clients).
ALTER TABLE clients ADD COLUMN rate_type TEXT NOT NULL DEFAULT 'standard';

INSERT INTO price_items (key, section, name, price, unit, note, position) VALUES
  ('rate_standard',   'rates',    'Standard rate',   100, 'per hour', 'What clients are charged by default', 10),
  ('rate_discounted', 'rates',    'Discounted rate',  75, 'per hour', 'Older clients on the earlier rate', 20),
  ('software_qb',     'software', 'QuickBooks',       25, 'per month', 'When Adamant pays for the client''s QuickBooks', 10);

-- Services mentioned in the pricing call (7 Dec 2026). Prices to be filled in.
INSERT INTO price_items (section, name, price, unit, note, position) VALUES
  ('services', 'Minimum monthly fee',            120, 'per month', 'Smallest company, plus £25 if we pay for QuickBooks', 5),
  ('services', 'Bookkeeping',                   NULL, 'per month', 'Recording income, expenses, bank. Priced on transactions, turnover and time', 10),
  ('services', 'VAT returns',                   NULL, 'per quarter', 'Preparing and submitting VAT returns', 20),
  ('services', 'Payroll',                       NULL, 'per month', 'Includes pension auto-enrolment', 30),
  ('services', 'P11D',                          NULL, 'per year', 'Benefits paid for directors (e.g. fuel, gym), due by 6 July', 40),
  ('services', 'CIS returns',                   NULL, 'per month', 'Construction clients: monthly CIS returns and subcontractor checks', 50),
  ('services', 'Year-end accounts',             NULL, 'per year', 'Annual accounts and Corporation Tax (CT600); annual-only clients are charged this once a year', 60),
  ('services', 'Confirmation statement',        NULL, 'per year', 'Check with Natalia whether it is included in contracts', 70),
  ('extras',   'CIS refund request',            NULL, 'one-off', 'Included for construction clients; charged extra if HMRC opens an investigation', 10),
  ('extras',   'Management accounts',           NULL, 'per month', 'Additional service, by agreement', 20),
  ('extras',   'New client setup',              NULL, 'one-off', 'Money laundering checks, contract, QuickBooks setup, invoicing — about a day of work', 30),
  ('extras',   'Other work on request',         NULL, 'per hour', 'Charged at the client''s hourly rate', 40);
