-- Sorting rules in Russian: most Bright Manager descriptions are written in Russian.
-- Words match from the start, so "проведени" matches "проведение", "проведения" and so on.
INSERT INTO service_rules (position, pattern, service) VALUES
  (31, 'баланс, годов, отчетност, закрыти года', 'Accounts'),
  (41, 'субподряд', 'CIS'),
  (51, 'зарплат, зп, пенси, сотрудник, расчетн', 'Payroll'),
  (21, 'ндс', 'VAT'),
  (61, 'проведени, провед, банк, документ, актуализац, переименов, выписк, чек, инвойс, сверк, расход, доход', 'Bookkeeping'),
  (71, 'консультац, звонок, звонил', 'Consulting'),
  (80, 'work time analysis, анализ времени', 'Other');
