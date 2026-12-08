-- Currencies the client works in (comma-separated, e.g. "GBP,EUR,USD") and the "Mark as reviewed" record.
ALTER TABLE clients ADD COLUMN currencies TEXT;
ALTER TABLE clients ADD COLUMN reviewed_at TEXT;      -- YYYY-MM-DD
ALTER TABLE clients ADD COLUMN reviewed_by TEXT;      -- name
ALTER TABLE clients ADD COLUMN review_until TEXT;     -- YYYY-MM-DD: status stays green until then
ALTER TABLE clients ADD COLUMN review_note TEXT;
