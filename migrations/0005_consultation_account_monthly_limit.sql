-- The account key incorporates the month and is shared by text and audio.
CREATE TABLE consultation_account_months (
  reset_at INTEGER NOT NULL,
  account_key TEXT NOT NULL,
  reserved_microusd INTEGER NOT NULL CHECK (reserved_microusd BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (reset_at, account_key)
) STRICT;

-- Existing receipts remain usable for deduplication but do not count retroactively.
ALTER TABLE consultation_reservations ADD COLUMN account_reset_at INTEGER;
ALTER TABLE consultation_reservations ADD COLUMN account_key TEXT
  CHECK ((account_key IS NULL) = (account_reset_at IS NULL));

CREATE TRIGGER consultation_record_account_charge AFTER INSERT ON consultation_reservations
WHEN NEW.account_key IS NOT NULL
BEGIN
  INSERT INTO consultation_account_months (reset_at, account_key, reserved_microusd)
  VALUES (NEW.account_reset_at, NEW.account_key, NEW.cost_microusd)
  ON CONFLICT (reset_at, account_key) DO UPDATE
    SET reserved_microusd = consultation_account_months.reserved_microusd + excluded.reserved_microusd;
  DELETE FROM consultation_account_months WHERE reset_at < NEW.created_at - 2 * 86400;
END;

CREATE TRIGGER consultation_settle_account_charge AFTER UPDATE OF cost_microusd ON consultation_reservations
WHEN OLD.account_key IS NOT NULL AND OLD.cost_microusd <> NEW.cost_microusd
BEGIN
  UPDATE consultation_account_months
  SET reserved_microusd = reserved_microusd + NEW.cost_microusd - OLD.cost_microusd
  WHERE reset_at = OLD.account_reset_at AND account_key = OLD.account_key;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'consultation account reservation is missing') END;
END;
