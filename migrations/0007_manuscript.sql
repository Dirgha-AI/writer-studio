-- 0007 — manuscript_projects, manuscript_chapters
--
-- No DDL exists anywhere in src/. Both tables are read-only here, by the
-- context builder that feeds the manuscript pipeline into AI calls:
--   src/services/writer-context-builder.ts:127  SELECT title, status, total_words, total_chapters, pipeline_state
--                                               FROM manuscript_projects WHERE id = $1 AND user_id = $2::uuid
--   src/services/writer-context-builder.ts:140  SELECT chapter_number, title, word_count, status, current_score
--                                               FROM manuscript_chapters WHERE project_id = $1 ORDER BY chapter_number
--
-- user_id is UUID because the query casts the parameter `$2::uuid`; that is the
-- only evidence of type in the codebase. Everything else here is the union of
-- the two SELECT lists, with nullability left permissive so rows written by the
-- manuscript product (whose writer is not in this repo) still read back.
--
-- Both tables were possibly created by a sibling service. The writer routes
-- only ever SELECT, so this definition is deliberately minimal and non-unique:
-- it exists so the context builder stops silently returning empty context.

CREATE TABLE IF NOT EXISTS manuscript_projects (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL,
  title           TEXT,
  status          TEXT DEFAULT 'draft',
  total_words     INTEGER DEFAULT 0,
  total_chapters  INTEGER DEFAULT 0,
  pipeline_state  JSONB DEFAULT '{}',
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS manuscript_projects_user_idx ON manuscript_projects (user_id);

CREATE TABLE IF NOT EXISTS manuscript_chapters (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     UUID NOT NULL REFERENCES manuscript_projects(id) ON DELETE CASCADE,
  chapter_number INTEGER NOT NULL DEFAULT 1,
  title          TEXT,
  word_count     INTEGER DEFAULT 0,
  status         TEXT DEFAULT 'draft',
  current_score  NUMERIC(4,2),
  created_at     TIMESTAMPTZ DEFAULT NOW(),
  updated_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS manuscript_chapters_project_idx
  ON manuscript_chapters (project_id, chapter_number);
