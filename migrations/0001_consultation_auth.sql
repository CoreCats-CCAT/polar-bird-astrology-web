CREATE TABLE consultation_used_logins (
  state_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX consultation_login_expiry ON consultation_used_logins (expires_at);

CREATE TABLE consultation_sessions (
  token_hash TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('ready', 'verification_required', 'unavailable')),
  subject TEXT,
  expires_at INTEGER NOT NULL,
  CHECK ((state = 'ready') = (subject IS NOT NULL))
);
CREATE INDEX consultation_session_expiry ON consultation_sessions (expires_at);
