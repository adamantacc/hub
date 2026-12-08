-- Real people: Anton (who set the hub up) is admin, Natalija Voronova (director) is owner.
-- The test owner's history (imports) moves to Anton. Test admin removed; test staff kept for "View as" checks.
-- Emails must match their Google sign-in before the hub goes online (change them here or in Settings).
INSERT OR IGNORE INTO people (email, name, role, sections, active) VALUES ('anton@adamantaccountants.com', 'Anton', 'admin', '[]', 1);
INSERT OR IGNORE INTO people (email, name, role, sections, active) VALUES ('natalija@adamantaccountants.com', 'Natalija Voronova', 'owner', '[]', 1);
UPDATE import_log SET person = 'anton@adamantaccountants.com' WHERE person IN ('owner@adamant.test', 'admin@adamant.test');
DELETE FROM people WHERE email IN ('owner@adamant.test', 'admin@adamant.test');
