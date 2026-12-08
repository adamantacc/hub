-- More sorting rules, from the Bright Manager timelogs (Dec 2026): document handling is bookkeeping work,
-- share-code and new-employee checks are payroll work. Editable in Settings › Sorting time into services.
INSERT INTO service_rules (position, pattern, service) VALUES
  (55, 'share code, right to work, new employee', 'Payroll'),
  (65, 'renam, download, document, receipt, invoice, statement', 'Bookkeeping');
