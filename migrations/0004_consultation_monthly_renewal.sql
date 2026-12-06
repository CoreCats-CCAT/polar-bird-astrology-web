-- Keep fixed grants unchanged. Only an operator-selected template can start renewal.
ALTER TABLE consultation_grants ADD COLUMN renews_monthly INTEGER NOT NULL DEFAULT 0
  CHECK (renews_monthly IN (0, 1));

CREATE TABLE consultation_monthly_renewal (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  starts_at INTEGER NOT NULL CHECK (starts_at BETWEEN 0 AND 253402300799),
  anchor_at INTEGER NOT NULL CHECK (anchor_at BETWEEN 0 AND 253402300799),
  template_grant_start INTEGER NOT NULL REFERENCES consultation_grants(starts_at),
  first_budget_microusd INTEGER CHECK (first_budget_microusd BETWEEN 0 AND 200000000)
) STRICT;
