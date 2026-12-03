-- Voice input is opt-in for each confirmed grant. Existing periods remain text-only.
ALTER TABLE consultation_grants ADD COLUMN audio_rate_card TEXT;
