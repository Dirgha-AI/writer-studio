-- 0008 — vault_clips
--
-- Foreign table. No DDL in this repo and none expected: `vault_clips` belongs to
-- the clipping library (a different product), and writer-studio only reads it to
-- build the backlinks graph.
--
-- The single query:
--   src/routes/backlinks.ts:40
--     SELECT id, title, url FROM vault_clips
--     WHERE user_id = $1 AND (title ILIKE $2 OR summary ILIKE $2) LIMIT 10
--
-- `summary` is not in the SELECT list but is filtered on, so it must exist.
-- In a deployment where the clipper already owns this table, CREATE TABLE IF NOT
-- EXISTS is a no-op. Keeping the five demanded columns here means a standalone
-- install gets a working backlinks route instead of a 500.

CREATE TABLE IF NOT EXISTS vault_clips (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    TEXT NOT NULL,
  title      TEXT,
  url        TEXT,
  summary    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vault_clips_user_idx ON vault_clips (user_id, created_at DESC);
