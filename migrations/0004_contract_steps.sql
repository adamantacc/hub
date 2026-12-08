-- Contract on the client, and the steps that follow a fee change.
ALTER TABLE clients ADD COLUMN contract_status TEXT;   -- signed | not_signed | needs_update
ALTER TABLE clients ADD COLUMN contract_date TEXT;     -- YYYY-MM-DD, when signed
ALTER TABLE fees ADD COLUMN steps INTEGER NOT NULL DEFAULT 0; -- 1 = this change needs the follow-up steps
CREATE TABLE fee_steps (
  fee_id   INTEGER NOT NULL,
  step     TEXT NOT NULL,          -- inform | invoice
  done_at  TEXT NOT NULL,          -- YYYY-MM-DD
  done_by  TEXT,
  PRIMARY KEY (fee_id, step)
);
ALTER TABLE import_log ADD COLUMN undone_at TEXT;
