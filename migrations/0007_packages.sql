-- Price list as packages (pricing proposal, Dec 2026). Draft figures, all editable on the Price list page.
-- A package is a monthly time budget: price = hours × the client's hourly rate, never below the minimum fee.
ALTER TABLE price_items ADD COLUMN tx_from INTEGER;         -- packages: transactions a month, from
ALTER TABLE price_items ADD COLUMN tx_to INTEGER;           -- packages: … to (empty = no upper limit)
ALTER TABLE price_items ADD COLUMN hours REAL;              -- packages: hours included a month (empty = quoted)
ALTER TABLE price_items ADD COLUMN employees INTEGER;       -- packages: employees on payroll included
ALTER TABLE price_items ADD COLUMN subcontractors INTEGER;  -- packages: subcontractors included
ALTER TABLE price_items ADD COLUMN counted_from TEXT;       -- add-ons: where the hub gets the number

-- The minimum fee becomes one of the rates the hub calculates with.
UPDATE price_items SET key = 'minimum_fee', section = 'rates', name = 'Minimum monthly fee', unit = 'per month',
  note = 'No package costs less', position = 30 WHERE section = 'services' AND name = 'Minimum monthly fee';
-- Regular services are now included in every package.
DELETE FROM price_items WHERE section = 'services';
-- Extra services become one-off services.
UPDATE price_items SET section = 'oneoff' WHERE section = 'extras';
UPDATE price_items SET note = 'Included in packages or charged extra: to decide', position = 70 WHERE section = 'oneoff' AND name = 'CIS refund request';
UPDATE price_items SET unit = 'per month', note = 'On request', position = 90 WHERE section = 'oneoff' AND name = 'Management accounts';
UPDATE price_items SET position = 10 WHERE section = 'oneoff' AND name = 'New client setup';
UPDATE price_items SET position = 100 WHERE section = 'oneoff' AND name = 'Other work on request';

INSERT INTO price_items (section, name, tx_from, tx_to, hours, employees, subcontractors, unit, position) VALUES
  ('packages', 'Start',      0,   20, 1.2, 1, 1, 'per month', 10),
  ('packages', 'Standard',  21,   40, 2,   3, 3, 'per month', 20),
  ('packages', 'Plus',      41,   75, 3,   3, 5, 'per month', 30),
  ('packages', 'Large',     76,  150, 4.5, 3, 5, 'per month', 40),
  ('packages', 'Custom',   151, NULL, NULL, NULL, NULL, 'per month', 50);

INSERT INTO price_items (section, name, price, unit, counted_from, position) VALUES
  ('addons', 'Extra employee on payroll', 5,  'per person a month', 'QuickBooks payments', 10),
  ('addons', 'Extra subcontractor',       10, 'per person a month', 'QuickBooks payments', 20),
  ('addons', 'Extra currency',            40, 'per month',          'Client details',      30),
  ('addons', 'Weekly payroll',            10, 'per run',            'Agreed with client',  40);

INSERT INTO price_items (section, name, price, unit, note, position) VALUES
  ('oneoff', 'PAYE registration',                  100, 'one-off', NULL, 20),
  ('oneoff', 'VAT registration',                   100, 'one-off', NULL, 30),
  ('oneoff', 'EORI number',                         70, 'one-off', NULL, 40),
  ('oneoff', 'Certificate of Residence',           100, 'one-off', NULL, 50),
  ('oneoff', 'Employment confirmation letter',      60, 'one-off', NULL, 60),
  ('oneoff', 'HMRC investigation of a CIS refund', 250, 'one-off', 'From; or time at the hourly rate', 80),
  ('oneoff', 'Annual-only client (year-end)',     NULL, 'per year', 'Fixed yearly fee, set per client', 85),
  ('oneoff', 'Urgent, within 24 hours',             50, 'one-off', 'On top of the service', 95);
