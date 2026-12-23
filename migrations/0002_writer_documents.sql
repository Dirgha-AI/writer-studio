-- 0002 — writer_documents, writer_blocks, writer_versions,
--        writer_document_versions, writer_folders
--
-- No migration or bootstrap existed for any of these; src/routes/documents.ts:10
-- only adds `deleted_at` to a table it assumes is already there.
--
-- Derivation (src/routes/documents.ts unless noted):
--   :39   SELECT * FROM writer_documents WHERE user_id = $1 AND doc_type = 'tiptap' AND deleted_at IS NULL ORDER BY updated_at DESC
--   :64   INSERT INTO writer_documents (user_id, title, content, doc_type, metadata) VALUES (..., 'tiptap', $4)
--   :87   SELECT metadata FROM writer_documents WHERE id = $1 AND user_id = $2
--   :201  UPDATE writer_documents SET metadata = jsonb_set(COALESCE(metadata::jsonb, '{}'), '{isFavorite}', ...)::json  → metadata is JSON, not JSONB
--   :224  metadata.yjsState written by /documents/:id/sync
--   src/routes/export.ts:163  WHERE metadata->>'shareToken' = $1
--   src/routes/versions.ts:110,130  SELECT metadata ... then spreads it into the stored brief
--
-- user_id is TEXT: writer_documents is queried as `user_id = $1` with the
-- caller id from auth (any string, incl. the 'anonymous' open-mode id) and is
-- never cast to uuid, unlike the story tables.
--
-- metadata is JSON (not JSONB) because documents.ts:201 casts the assignment
-- back to `::json`; a JSONB column would make that UPDATE a type mismatch.

CREATE TABLE IF NOT EXISTS writer_documents (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    TEXT NOT NULL,
  title      TEXT NOT NULL DEFAULT 'Untitled',
  content    TEXT NOT NULL DEFAULT '',
  doc_type   TEXT NOT NULL DEFAULT 'tiptap',
  metadata   JSON NOT NULL DEFAULT '{}'::json,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writer_documents_user_doc_type_idx
  ON writer_documents (user_id, doc_type, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS writer_documents_user_updated_idx
  ON writer_documents (user_id, updated_at DESC);

-- documents.ts:160  INSERT INTO writer_blocks (document_id, content, metadata) RETURNING id
CREATE TABLE IF NOT EXISTS writer_blocks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES writer_documents(id) ON DELETE CASCADE,
  content     TEXT,
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writer_blocks_document_idx ON writer_blocks (document_id, created_at DESC);

-- documents.ts:173,187  writer_versions (document_id, version_number, model_id, block_ids, score)
-- block_ids is UUID[], not JSONB: the route passes the request body's array
-- straight to pg, which serialises a JS array as a Postgres array literal
-- ('{a,b}'). A JSONB column would reject it with 22P02.
CREATE TABLE IF NOT EXISTS writer_versions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id    UUID NOT NULL REFERENCES writer_documents(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  model_id       TEXT,
  block_ids      UUID[] NOT NULL DEFAULT '{}',
  score          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writer_versions_document_idx ON writer_versions (document_id, version_number DESC);

-- versions.ts:39  INSERT ... SELECT $1, $2, COALESCE(MAX(version_num), 0) + 1 ... RETURNING
-- versions.ts:13  SELECT id, version_num, title, word_count, author_id, message, created_at
-- No unique (document_id, version_num): the max+1 insert has no lock behind it,
-- so two concurrent snapshots both compute the same number. A unique index
-- would turn that into an error in a route that has no retry.
CREATE TABLE IF NOT EXISTS writer_document_versions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     TEXT NOT NULL,
  document_id UUID NOT NULL REFERENCES writer_documents(id) ON DELETE CASCADE,
  version_num INTEGER NOT NULL,
  title       TEXT,
  content     TEXT NOT NULL DEFAULT '',
  word_count  INTEGER NOT NULL DEFAULT 0,
  author_id   TEXT,
  message     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writer_document_versions_document_idx
  ON writer_document_versions (document_id, version_num DESC);

-- documents.ts:235,245,257,269  writer_folders (user_id, name, parent_id, updated_at)
CREATE TABLE IF NOT EXISTS writer_folders (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    TEXT NOT NULL,
  name       TEXT NOT NULL DEFAULT 'Untitled Folder',
  parent_id  UUID REFERENCES writer_folders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writer_folders_user_idx ON writer_folders (user_id, name);
