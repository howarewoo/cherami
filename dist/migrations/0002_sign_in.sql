-- Sign-in through the host app: single-use handoff tokens, sessions and rate limits.
-- Timestamps are Unix epoch milliseconds.

-- Each handoff token's jti is accepted once. Rows are kept until the token would have expired.
CREATE TABLE handoff_tokens (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX handoff_tokens_expiry ON handoff_tokens (expires_at);

-- Sessions: only the SHA-256 of the cookie value is stored, so a database read can't sign anyone in.
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);

-- Fixed-window counters, one row per key and window.
CREATE TABLE rate_limits (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX rate_limits_expiry ON rate_limits (expires_at);
