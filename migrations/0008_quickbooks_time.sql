-- Time worked in QuickBooks, worked out from its audit log: per client, month and staff member.
-- Each person's actions are grouped into sessions (a gap of more than 15 minutes ends one; each session counts 2 minutes extra).
CREATE TABLE qb_time (
  client_id TEXT NOT NULL,
  month     TEXT NOT NULL,     -- YYYY-MM (month the session started)
  staff     TEXT NOT NULL,     -- name as QuickBooks shows it
  minutes   REAL NOT NULL,
  sessions  INTEGER NOT NULL,
  source    TEXT,              -- "import <id>", for Undo
  PRIMARY KEY (client_id, month, staff)
);
-- Who counts as Adamant staff in audit logs (JSON lists of names); everyone else (clients, apps) is left out.
INSERT OR IGNORE INTO settings (key, value) VALUES ('qb_staff', '[]'), ('qb_ignore', '["System Administration","Online Banking Administration"]');
