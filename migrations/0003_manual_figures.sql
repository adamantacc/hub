-- Typed-in figures: a typed value overrides the imported one and is marked in the table.
ALTER TABLE monthly_figures ADD COLUMN tx_manual INTEGER NOT NULL DEFAULT 0;   -- 1 = transactions typed in
ALTER TABLE monthly_figures ADD COLUMN hours_manual REAL;                       -- typed hours, overrides Bright Manager
-- Currencies the client had when the fee was set (to spot more currencies with the same fee).
ALTER TABLE fees ADD COLUMN currencies TEXT;
