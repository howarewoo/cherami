-- Cher Ami initial schema: users from the host app, posts and one vote per user per post.
-- Timestamps are Unix epoch milliseconds.

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  host_user_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
);

CREATE TABLE posts (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  details TEXT NOT NULL DEFAULT '' CHECK (length(details) <= 5000),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'planned', 'in_progress', 'done', 'declined')),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  author_id INTEGER NOT NULL REFERENCES users (id),
  vote_count INTEGER NOT NULL DEFAULT 0 CHECK (vote_count >= 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000)
);

CREATE TABLE votes (
  post_id INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch('subsec') * 1000),
  PRIMARY KEY (post_id, user_id)
);

CREATE INDEX votes_user ON votes (user_id);
CREATE INDEX posts_author ON posts (author_id);
-- Public list queries: Top and New, optionally by status, always without hidden posts.
CREATE INDEX posts_top ON posts (hidden, vote_count DESC, id DESC);
CREATE INDEX posts_new ON posts (hidden, created_at DESC, id DESC);
CREATE INDEX posts_status_top ON posts (hidden, status, vote_count DESC, id DESC);
CREATE INDEX posts_status_new ON posts (hidden, status, created_at DESC, id DESC);

-- posts.vote_count mirrors the votes table so Top stays one indexed query.
CREATE TRIGGER votes_count_insert AFTER INSERT ON votes
BEGIN
  UPDATE posts SET vote_count = vote_count + 1 WHERE id = NEW.post_id;
END;

CREATE TRIGGER votes_count_delete AFTER DELETE ON votes
BEGIN
  UPDATE posts SET vote_count = vote_count - 1 WHERE id = OLD.post_id;
END;
