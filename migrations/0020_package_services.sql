-- Price list: packages show what each one includes (ticks or limits), and services have their own price when ordered separately.
-- Service rows live in price_items, section 'included' (note = group). Ticks live in package_includes: 'yes', 'no' or a limit.
CREATE TABLE IF NOT EXISTS package_includes (
  package_id INTEGER NOT NULL,
  service_id INTEGER NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (package_id, service_id)
);

INSERT INTO price_items (section, name, unit, note, position) SELECT 'included', 'Bookkeeping in QuickBooks', 'per month', 'Bookkeeping and accounts', 10
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'included' AND name = 'Bookkeeping in QuickBooks');
INSERT INTO price_items (section, name, unit, note, position) SELECT 'included', 'VAT returns, where registered', 'per month', 'Bookkeeping and accounts', 20
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'included' AND name = 'VAT returns, where registered');
INSERT INTO price_items (section, name, unit, note, position) SELECT 'included', 'Year-end accounts and Corporation Tax', 'per month', 'Bookkeeping and accounts', 30
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'included' AND name = 'Year-end accounts and Corporation Tax');
INSERT INTO price_items (section, name, unit, note, position) SELECT 'included', 'Confirmation statement', 'per month', 'Company', 40
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'included' AND name = 'Confirmation statement');
INSERT INTO price_items (section, name, unit, note, position) SELECT 'included', 'Small secretarial changes', 'per month', 'Company', 50
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'included' AND name = 'Small secretarial changes');
INSERT INTO price_items (section, name, unit, note, position) SELECT 'included', 'Payroll with pension, employees', 'per month', 'People', 60
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'included' AND name = 'Payroll with pension, employees');
INSERT INTO price_items (section, name, unit, note, position) SELECT 'included', 'CIS returns and checks, subcontractors', 'per month', 'People', 70
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'included' AND name = 'CIS returns and checks, subcontractors');

-- Everything regular was included in every package; payroll and CIS up to the package's limits; the custom package is agreed.
INSERT OR IGNORE INTO package_includes (package_id, service_id, value)
SELECT p.id, s.id,
  CASE
    WHEN s.name LIKE 'Payroll%' THEN COALESCE(CAST(p.employees AS TEXT), 'agreed')
    WHEN s.name LIKE 'CIS%' THEN COALESCE(CAST(p.subcontractors AS TEXT), 'agreed')
    ELSE 'yes'
  END
FROM price_items p, price_items s WHERE p.section = 'packages' AND s.section = 'included';

-- Services ordered on their own, without a package. Prices to be set.
UPDATE price_items SET section = 'separate', name = 'Year-end accounts and Corporation Tax', position = 30
  WHERE section = 'oneoff' AND name = 'Annual-only client (year-end)';
INSERT INTO price_items (section, name, unit, position) SELECT 'separate', 'Bookkeeping in QuickBooks', 'per hour', 10
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'separate' AND name = 'Bookkeeping in QuickBooks');
INSERT INTO price_items (section, name, unit, position) SELECT 'separate', 'VAT return', 'per quarter', 20
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'separate' AND name = 'VAT return');
INSERT INTO price_items (section, name, unit, position) SELECT 'separate', 'Year-end accounts and Corporation Tax', 'per year', 30
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'separate' AND name = 'Year-end accounts and Corporation Tax');
INSERT INTO price_items (section, name, unit, position) SELECT 'separate', 'Confirmation statement', 'per year', 40
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'separate' AND name = 'Confirmation statement');
INSERT INTO price_items (section, name, unit, position) SELECT 'separate', 'Payroll with pension auto-enrolment', 'per person a month', 50
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'separate' AND name = 'Payroll with pension auto-enrolment');
INSERT INTO price_items (section, name, unit, position) SELECT 'separate', 'CIS returns', 'per month', 60
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'separate' AND name = 'CIS returns');
INSERT INTO price_items (section, name, unit, position) SELECT 'separate', 'Self Assessment tax return', 'per year', 70
  WHERE NOT EXISTS (SELECT 1 FROM price_items WHERE section = 'separate' AND name = 'Self Assessment tax return');
