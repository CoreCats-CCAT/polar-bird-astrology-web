-- UTC Unix seconds, integer millionths of a US dollar. A migration never grants credit.
CREATE TABLE consultation_grants (
  starts_at INTEGER PRIMARY KEY,
  expires_at INTEGER NOT NULL CHECK (expires_at > starts_at AND expires_at - starts_at <= 31 * 86400),
  budget_microusd INTEGER NOT NULL CHECK (budget_microusd BETWEEN 0 AND 200000000),
  reserved_microusd INTEGER NOT NULL DEFAULT 0 CHECK (reserved_microusd BETWEEN 0 AND 200000000),
  organization_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  model TEXT NOT NULL,
  rate_card TEXT NOT NULL,
  daily_limit INTEGER NOT NULL DEFAULT 3 CHECK (daily_limit > 0)
) STRICT;

CREATE TRIGGER consultation_grants_no_overlap BEFORE INSERT ON consultation_grants
WHEN EXISTS (SELECT 1 FROM consultation_grants WHERE starts_at < NEW.expires_at AND expires_at > NEW.starts_at)
BEGIN
  SELECT RAISE(ABORT, 'consultation grant period overlaps');
END;

CREATE TRIGGER consultation_grants_fixed_period BEFORE UPDATE OF starts_at, expires_at ON consultation_grants
BEGIN
  SELECT RAISE(ABORT, 'consultation grant period is fixed');
END;

-- No chat text, account IDs, or response IDs. The running total survives receipt expiry.
CREATE TABLE consultation_reservations (
  grant_start INTEGER NOT NULL REFERENCES consultation_grants(starts_at),
  created_at INTEGER NOT NULL,
  subject_key TEXT NOT NULL,
  request_key TEXT NOT NULL,
  cost_microusd INTEGER NOT NULL CHECK (cost_microusd > 0)
) STRICT;
CREATE INDEX consultation_actor_time ON consultation_reservations(subject_key, created_at);
CREATE INDEX consultation_receipt_expiry ON consultation_reservations(created_at);

CREATE TRIGGER consultation_record_charge AFTER INSERT ON consultation_reservations
BEGIN
  UPDATE consultation_grants SET reserved_microusd = reserved_microusd + NEW.cost_microusd
    WHERE starts_at = NEW.grant_start;
  DELETE FROM consultation_reservations WHERE created_at < NEW.created_at - 2 * 86400;
END;
