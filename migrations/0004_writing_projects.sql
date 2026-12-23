-- 0004 — writing_projects, writing_project_items, writing_item_drafts,
--        writing_item_evaluations, writing_research_notes
--
-- These five DO have an in-repo source of truth: the lazy `ensureSchema()`
-- CREATE TABLE statements the routes run on first request. The DDL below is
-- copied from those statements verbatim (column for column), so a database
-- built from this file is identical to one the app bootstrapped itself.
--
--   writing_projects / writing_project_items  src/routes/project-schema.ts
--   writing_item_drafts                      src/routes/drafts-schema.ts
--   writing_item_evaluations                 src/routes/evaluations-schema.ts
--   writing_research_notes                   src/routes/research-schema.ts
--
-- Kept byte-compatible on purpose: if the inline schema changes, this file must
-- change with it. `npm test` does not compare them; docs/schema-map.md says why.

CREATE TABLE IF NOT EXISTS writing_projects (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL,
  title           TEXT NOT NULL DEFAULT 'Untitled Project',
  project_type    TEXT NOT NULL DEFAULT 'general',
  description     TEXT DEFAULT '',
  settings        JSONB DEFAULT '{}',
  word_count_goal INT DEFAULT 0,
  status          TEXT DEFAULT 'active',
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writing_projects_user_updated_idx
  ON writing_projects (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS writing_project_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      UUID NOT NULL REFERENCES writing_projects(id) ON DELETE CASCADE,
  parent_id       UUID REFERENCES writing_project_items(id) ON DELETE CASCADE,
  item_type       TEXT NOT NULL DEFAULT 'document',
  title           TEXT NOT NULL DEFAULT 'Untitled',
  content         TEXT DEFAULT '',
  sort_order      INT DEFAULT 0,
  status          TEXT DEFAULT 'draft',
  word_count      INT DEFAULT 0,
  word_count_goal INT DEFAULT 0,
  compile         BOOLEAN DEFAULT true,
  metadata        JSONB DEFAULT '{}',
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writing_project_items_project_idx
  ON writing_project_items (project_id, sort_order);

CREATE TABLE IF NOT EXISTS writing_item_drafts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id           UUID NOT NULL REFERENCES writing_project_items(id) ON DELETE CASCADE,
  parent_draft_id   UUID REFERENCES writing_item_drafts(id) ON DELETE SET NULL,
  branch_name       TEXT DEFAULT 'main',
  content           TEXT DEFAULT '',
  word_count        INT DEFAULT 0,
  model_source      TEXT DEFAULT 'human',
  generation_prompt TEXT DEFAULT '',
  status            TEXT DEFAULT 'draft',
  score             DECIMAL(4,2),
  metadata          JSONB DEFAULT '{}',
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writing_item_drafts_item_branch_idx
  ON writing_item_drafts (item_id, branch_name, created_at DESC);

CREATE TABLE IF NOT EXISTS writing_item_evaluations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id         UUID NOT NULL REFERENCES writing_project_items(id) ON DELETE CASCADE,
  project_id      UUID NOT NULL REFERENCES writing_projects(id) ON DELETE CASCADE,
  composite_score DECIMAL(4,2),
  process_score   DECIMAL(4,2),
  evaluators_run  TEXT[] DEFAULT '{}',
  comments        JSONB DEFAULT '[]',
  scores          JSONB DEFAULT '[]',
  consensus       JSONB DEFAULT '[]',
  full_results    JSONB DEFAULT '{}',
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writing_item_evaluations_item_idx
  ON writing_item_evaluations (item_id, created_at DESC);

CREATE TABLE IF NOT EXISTS writing_research_notes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     UUID NOT NULL REFERENCES writing_project_items(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES writing_projects(id) ON DELETE CASCADE,
  query       TEXT NOT NULL,
  source_type TEXT DEFAULT 'web',
  results     JSONB DEFAULT '[]',
  synthesis   TEXT DEFAULT '',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS writing_research_notes_item_idx
  ON writing_research_notes (item_id, created_at DESC);
