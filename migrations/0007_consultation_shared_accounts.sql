CREATE INDEX consultation_account_month_identity ON consultation_account_months(reset_at, core_id)
  WHERE core_id IS NOT NULL;

-- Existing deployments charge through the same account trigger and may
-- attach the verified identity after a midnight booking in the same batch.
-- Rejecting either update rolls back the charge, its receipt and both totals.
CREATE TRIGGER consultation_shared_account_ceiling
BEFORE UPDATE OF core_id, reserved_microusd ON consultation_account_months
WHEN NEW.core_id IS NOT NULL AND NEW.reserved_microusd > 0
  AND (OLD.core_id IS NULL OR NEW.reserved_microusd > OLD.reserved_microusd)
  AND NEW.reserved_microusd + (
    SELECT coalesce(sum(reserved_microusd), 0) FROM consultation_account_months
    WHERE reset_at = NEW.reset_at AND core_id = NEW.core_id AND account_key <> NEW.account_key
  ) > 10000000
BEGIN
  SELECT RAISE(ABORT, 'consultation account monthly allowance exceeded');
END;
