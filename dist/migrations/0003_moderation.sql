-- Moderation: a record of every admin change to a post (who and when).
-- Timestamps are Unix epoch milliseconds.

-- One row per change: a new status, hiding, unhiding, or an edit to the title or details.
-- `status` is the new status for kind = 'status' and null otherwise. The old text isn't kept.
CREATE TABLE moderation_events (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users (id),
  kind TEXT NOT NULL CHECK (kind IN ('status', 'hidden', 'unhidden', 'edited')),
  status TEXT CHECK (
    (kind = 'status' AND status IN ('open', 'planned', 'in_progress', 'done', 'declined'))
    OR (kind <> 'status' AND status IS NULL)
  ),
  created_at INTEGER NOT NULL
);

-- A post's history, newest first, and its latest change of each kind.
CREATE INDEX moderation_events_post ON moderation_events (post_id, kind, id DESC);
