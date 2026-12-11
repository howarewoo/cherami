-- Local development seed: a dozen posts across every status, one hidden post, votes from
-- synthetic voters so Top sorting has something to sort, a few comments (one by the admin, one
-- hidden, and a post with its comments locked), and the admin's change record.
-- Safe to re-run: it clears the tables first.
DELETE FROM moderation_events;
DELETE FROM comments;
DELETE FROM votes;
DELETE FROM posts;
DELETE FROM users;

INSERT INTO users (id, host_user_id, display_name) VALUES
  (1, 'seed-maya', 'Maya R.'),
  (2, 'seed-jonas', 'Jonas P.'),
  (3, 'seed-priya', 'Priya S.'),
  (4, 'seed-tom', 'Tom W.'),
  (5, 'seed-ana', 'Ana L.'),
  (6, 'seed-chris', 'Chris D.'),
  (7, 'seed-lena', 'Lena K.'),
  (8, 'seed-sam', 'Sam O.'),
  (9, 'seed-ivy', 'Ivy C.'),
  (10, 'seed-rob', 'Rob M.'),
  (11, 'seed-nora', 'Nora B.'),
  (12, 'seed-spam', 'Spam account'),
  -- The example config's admin (examples/demo-host: host.adminUserIds), as the stand-in host (dev-host.mjs) signs in.
  (13, 'lantern-admin', 'Ada Admin');

-- 220 synthetic voters, ids 101 to 320.
WITH RECURSIVE n(i) AS (SELECT 101 UNION ALL SELECT i + 1 FROM n WHERE i < 320)
INSERT INTO users (id, host_user_id, display_name)
SELECT i, 'seed-voter-' || i, 'Voter ' || i FROM n;

INSERT INTO posts (id, title, details, status, hidden, author_id, created_at, updated_at) VALUES
  (1, 'Export history as CSV',
   'I keep a spreadsheet going back years. An export of everything I have logged, with dates, would let me keep it in sync.

A per-category export would be enough to start.',
   'planned', 0, 1, 1790985600000, 1790985600000),
  (2, 'Sync with Apple Health',
   'Sessions logged here should show up in Apple Health, so I do not have to log them twice.

Reading body weight back from Health would be a bonus.

Update from the team: the first version writes completed sessions to Health. Reading weight back comes after.',
   'in_progress', 0, 2, 1787184000000, 1787184000000),
  (3, 'Keep the timer running when the screen locks',
   'When my phone locks the timer pauses, so I lose track of time.

Shipped in 2.4: the timer now runs in the background and notifies you when it is done.',
   'done', 0, 3, 1781222400000, 1781222400000),
  (4, 'Calculator for common conversions',
   'A small calculator for the conversions I look up every week.',
   'open', 0, 4, 1795305600000, 1795305600000),
  (5, 'Group two items together',
   'Let me link two items so they are handled as one step.',
   'planned', 0, 5, 1790812800000, 1790812800000),
  (6, 'Dark mode follows the system setting',
   'The app should switch to dark when my phone does, instead of a separate toggle.

Shipped in 2.2.',
   'done', 0, 6, 1777939200000, 1777939200000),
  (7, 'Share a list with a friend',
   'A link that opens my list in their app, so we can follow the same plan.',
   'open', 0, 7, 1795910400000, 1795910400000),
  (8, 'Home screen widget for today',
   'A small widget showing what is planned for today.',
   'open', 0, 8, 1796169600000, 1796169600000),
  (9, 'Track measurements beyond weight',
   'Waist, hips, arms and so on, with a simple chart for each over time.',
   'in_progress', 0, 9, 1792108800000, 1792108800000),
  (10, 'Public feed of what friends are doing',
   'A feed of what friends did today.

Not planned: we want to keep the app private and focused on your own record.',
   'declined', 0, 10, 1783555200000, 1783555200000),
  (11, 'Choose units per item',
   'Some of my things are measured in pounds and some in kilograms. A per-item unit would fix my logs.',
   'open', 0, 11, 1796342400000, 1796342400000),
  (12, 'Buy cheap followers now',
   'Spam that an admin hid. It must never appear on the public board.',
   'open', 1, 12, 1796428800000, 1796428800000);

-- Votes: the first N synthetic voters vote for each post.
WITH targets(post_id, n) AS (
  VALUES (1, 128), (2, 214), (3, 96), (4, 73), (5, 61), (6, 158),
         (7, 44), (8, 39), (9, 52), (10, 12), (11, 27), (12, 3)
),
voters(i) AS (SELECT id FROM users WHERE id BETWEEN 101 AND 320)
INSERT INTO votes (post_id, user_id)
SELECT t.post_id, v.i FROM targets t JOIN voters v ON v.i < 101 + t.n;

-- Comments, oldest first under each post: a short thread with the admin's answer, and one the admin hid.
INSERT INTO comments (id, post_id, author_id, body, created_at, hidden_at, hidden_by) VALUES
  (1, 1, 3, 'Same here. A CSV per month would already help a lot.', 1791072000000, NULL, NULL),
  (2, 1, 13, 'This is planned. We will start with one CSV of everything, with dates, then look at per-category exports.', 1791590400000, NULL, NULL),
  (3, 1, 1, 'Thank you!
One file is perfect to start.', 1791676800000, NULL, NULL),
  (4, 2, 4, 'Reading weight back would save me a step every morning.', 1788480000000, NULL, NULL),
  (5, 2, 12, 'Buy followers cheap at the link in my profile', 1788566400000, 1788652800000, 13),
  (6, 6, 9, 'Works great since the update, thank you.', 1793318400000, NULL, NULL),
  (7, 3, 6, 'Confirmed, it keeps going on my phone now.', 1793318400000, NULL, NULL);

-- Who set each status, hid the spam and the spam comment, as the admin's More menu and record show it.
INSERT INTO moderation_events (post_id, actor_id, kind, status, created_at) VALUES
  (2, 13, 'status', 'in_progress', 1788393600000),
  (1, 13, 'status', 'planned', 1791590400000),
  (5, 13, 'status', 'planned', 1791590400000),
  (3, 13, 'status', 'done', 1793232000000),
  (6, 13, 'status', 'done', 1783036800000),
  (9, 13, 'status', 'in_progress', 1794700800000),
  (10, 13, 'status', 'declined', 1784505600000),
  (12, 13, 'hidden', NULL, 1796432400000);
INSERT INTO moderation_events (post_id, actor_id, kind, status, comment_id, created_at) VALUES
  (2, 13, 'comment_hidden', NULL, 5, 1788652800000),
  (1, 13, 'edited', NULL, NULL, 1791590400000),
  (3, 13, 'comments_locked', NULL, NULL, 1793404800000);
-- Post 3 is done, so the admin locked its comments.
UPDATE posts SET comments_locked = 1 WHERE id = 3;
