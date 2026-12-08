-- The real team. Natalija is the owner; the admin account (katerina@) is Anton's; Inesa and Marianna are staff
-- (sections can be changed in Settings). Everyone else is removed; import history moves to the admin account.
INSERT OR IGNORE INTO people (email, name, role, sections, active) VALUES ('natalija@adamant-accountants.com', 'Natalija Voronova', 'owner', '[]', 1);
INSERT OR IGNORE INTO people (email, name, role, sections, active) VALUES ('katerina@adamant-accountants.com', 'Admin', 'admin', '[]', 1);
INSERT OR IGNORE INTO people (email, name, role, sections, active) VALUES ('inesa@adamant-accountants.com', 'Inesa', 'staff', '["clients","monitoring","subcontractors"]', 1);
INSERT OR IGNORE INTO people (email, name, role, sections, active) VALUES ('marianna@adamant-accountants.com', 'Marianna', 'staff', '["clients","monitoring","subcontractors"]', 1);
UPDATE import_log SET person = 'katerina@adamant-accountants.com'
  WHERE person IN ('owner@adamant.test', 'admin@adamant.test', 'anton@adamantaccountants.com');
DELETE FROM people WHERE email NOT IN ('natalija@adamant-accountants.com', 'katerina@adamant-accountants.com',
  'inesa@adamant-accountants.com', 'marianna@adamant-accountants.com');
