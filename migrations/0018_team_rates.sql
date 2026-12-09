-- Business › Team: each person's hourly cost to the firm (pay plus costs), by the name used in the time data.
-- Only the owner and admins see or change it.
CREATE TABLE IF NOT EXISTS staff_rates (
  name       TEXT PRIMARY KEY,
  hourly     REAL,
  updated_at TEXT,
  updated_by TEXT
);
