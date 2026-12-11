-- Comments: flat, under one post, with an admin's lock per post and comment moderation in the
-- post's record. Timestamps are Unix epoch milliseconds.

-- One row per comment. An admin hiding it sets hidden_at and hidden_by; unhiding clears both.
-- Deleting a post deletes its comments; an author deleting their comment deletes the row.
CREATE TABLE comments (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at INTEGER NOT NULL,
  hidden_at INTEGER,
  hidden_by INTEGER REFERENCES users (id),
  CHECK ((hidden_at IS NULL) = (hidden_by IS NULL))
);

-- A post's comments in time order, and its visible count.
CREATE INDEX comments_post ON comments (post_id, created_at, id);
CREATE INDEX comments_author ON comments (author_id);

-- Whether an admin locked a post's comments: nobody can add one, and existing ones still show.
ALTER TABLE posts ADD COLUMN comments_locked INTEGER NOT NULL DEFAULT 0 CHECK (comments_locked IN (0, 1));

-- The record learns four kinds: locking and unlocking comments, and hiding and unhiding one
-- comment (which names it in comment_id). SQLite can't change a CHECK in place, so the table is
-- copied with its rows and ids. Nothing references it, so dropping the old one is safe.
CREATE TABLE moderation_events_new (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users (id),
  kind TEXT NOT NULL CHECK (kind IN (
    'status', 'hidden', 'unhidden', 'edited',
    'comments_locked', 'comments_unlocked', 'comment_hidden', 'comment_unhidden'
  )),
  status TEXT CHECK (
    (kind = 'status' AND status IN ('open', 'planned', 'in_progress', 'done', 'declined'))
    OR (kind <> 'status' AND status IS NULL)
  ),
  created_at INTEGER NOT NULL,
  -- A deleted comment takes its record entries with it.
  comment_id INTEGER REFERENCES comments (id) ON DELETE CASCADE,
  CHECK ((kind IN ('comment_hidden', 'comment_unhidden')) = (comment_id IS NOT NULL))
);
INSERT INTO moderation_events_new (id, post_id, actor_id, kind, status, created_at)
  SELECT id, post_id, actor_id, kind, status, created_at FROM moderation_events;
DROP TABLE moderation_events;
ALTER TABLE moderation_events_new RENAME TO moderation_events;

-- A post's history, newest first, and its latest change of each kind.
CREATE INDEX moderation_events_post ON moderation_events (post_id, kind, id DESC);
-- A comment's record entries, for deleting them with it.
CREATE INDEX moderation_events_comment ON moderation_events (comment_id) WHERE comment_id IS NOT NULL;
