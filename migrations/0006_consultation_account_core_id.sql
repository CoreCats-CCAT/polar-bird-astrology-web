-- Only the short-lived monthly row contains the verified Core ID.
ALTER TABLE consultation_account_months ADD COLUMN core_id TEXT
  CHECK (core_id IS NULL OR (length(core_id) = 44 AND core_id NOT GLOB '*[^0-9a-f]*'));
