-- Business › Team: people who no longer work here. They leave the Hourly cost list; their past hours stay in Month by month.
ALTER TABLE staff_rates ADD COLUMN left_at TEXT;
