-- Image uploads: one row per uploaded image. The file itself is in the board's file storage,
-- under `id`, a random key. Expand-only: no existing table changes. The same schema as the SQLite
-- migration with this number (../../d1/migrations).
-- Timestamps are Unix epoch milliseconds.

-- An upload is unattached (post_id and position null) until a new post attaches it. An admin's
-- removal sets removed_at and removed_by: the image stops being listed and served, and the row
-- stays as the post's record of it. claimed_at marks a file being deleted from storage (an
-- unattached upload that expired, or a removed image after its Undo window); deleted_at, a removed
-- image's file that is gone.
CREATE TABLE post_images (
  id TEXT PRIMARY KEY,
  uploader_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  post_id BIGINT REFERENCES posts (id) ON DELETE CASCADE,
  position INTEGER CHECK (position BETWEEN 0 AND 3),
  type TEXT NOT NULL CHECK (type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  size INTEGER NOT NULL CHECK (size > 0),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  created_at BIGINT NOT NULL,
  removed_at BIGINT,
  removed_by BIGINT REFERENCES users (id),
  claimed_at BIGINT,
  deleted_at BIGINT,
  CHECK ((post_id IS NULL) = (position IS NULL)),
  CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);

-- A post's images in order, and its image count.
CREATE UNIQUE INDEX post_images_post ON post_images (post_id, position);
-- Prune: unattached uploads by age.
CREATE INDEX post_images_unattached ON post_images (created_at) WHERE post_id IS NULL;
-- Prune: removed images whose files aren't deleted yet.
CREATE INDEX post_images_removed ON post_images (removed_at) WHERE removed_at IS NOT NULL AND deleted_at IS NULL;
