-- Price list › Hourly rates: clients with a big turnover pay an uplift on top of the cost of the work.
-- Used by the should-be fee. Change both in the price list.
INSERT OR IGNORE INTO price_items (key, section, name, price, unit, note, position) VALUES
  ('turnover_threshold', 'rates', 'Turnover uplift from', 250000, 'per year', 'Clients with this turnover a year or more pay the uplift', 90),
  ('turnover_uplift', 'rates', 'Turnover uplift', 30, '%', 'Added to the should-be fee for those clients', 91);
