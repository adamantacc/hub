-- Bright Manager time and QuickBooks time can be typed over in the month table, like every other figure.
ALTER TABLE monthly_figures ADD COLUMN bm_manual REAL;  -- typed Bright Manager hours for the month
ALTER TABLE monthly_figures ADD COLUMN qb_manual REAL;  -- typed QuickBooks hours for the month
