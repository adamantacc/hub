-- The client's financial year: the month it ends (1–12). Empty = calendar year (ends in December).
-- The client page counts its years by it: Figures, Month by month and Work breakdown.
ALTER TABLE clients ADD COLUMN year_end_month INTEGER;
