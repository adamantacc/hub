-- QuickBooks time is now sorted into services too (each work session takes the service of most of its actions).
-- Time saved before this has no service: it stays as "Unsorted" until the audit log is dropped again.
CREATE TABLE qb_time_new (
  client_id TEXT NOT NULL,
  month     TEXT NOT NULL,
  staff     TEXT NOT NULL,
  service   TEXT NOT NULL DEFAULT 'Unsorted',
  minutes   REAL NOT NULL,
  sessions  INTEGER NOT NULL,
  source    TEXT,
  PRIMARY KEY (client_id, month, staff, service)
);
INSERT INTO qb_time_new (client_id, month, staff, service, minutes, sessions, source)
  SELECT client_id, month, staff, 'Unsorted', minutes, sessions, source FROM qb_time;
DROP TABLE qb_time;
ALTER TABLE qb_time_new RENAME TO qb_time;
