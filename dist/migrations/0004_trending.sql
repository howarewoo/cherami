-- Trending: counting a post's votes cast in the last 7 days reads this index's range for the
-- post instead of every vote it has.
CREATE INDEX votes_recent ON votes (post_id, created_at);
