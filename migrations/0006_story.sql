-- 0006 — story_universes, story_acts, story_entities, story_scenes
--
-- Source of truth: src/routes/story-schema.ts, copied verbatim (one statement
-- per table here for readable failures). Used by story-universes, story-scenes,
-- story-ai and writer-context-builder.
--
-- Note user_id is UUID here but TEXT in every writer_* table. That is the
-- code's own split: writer-context-builder.ts:173 casts `$2::uuid` for these
-- tables and does not for the writer_* ones. Passing a non-UUID caller id to
-- the story routes raises 22P02; the builder catches it and drops the context.

CREATE TABLE IF NOT EXISTS story_universes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL,
  title      TEXT NOT NULL,
  logline    TEXT,
  genre      TEXT[] DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS story_universes_user_updated_idx
  ON story_universes (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS story_acts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  universe_id UUID NOT NULL REFERENCES story_universes(id) ON DELETE CASCADE,
  act_number  INT NOT NULL DEFAULT 1,
  title       TEXT,
  summary     TEXT,
  beat_sheet  JSONB DEFAULT '[]',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS story_acts_universe_idx ON story_acts (universe_id, act_number);

CREATE TABLE IF NOT EXISTS story_entities (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  universe_id UUID NOT NULL REFERENCES story_universes(id) ON DELETE CASCADE,
  type        TEXT NOT NULL DEFAULT 'character',
  name        TEXT NOT NULL,
  attributes  JSONB DEFAULT '{}',
  arc         TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS story_entities_universe_idx ON story_entities (universe_id, type, name);

CREATE TABLE IF NOT EXISTS story_scenes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  act_id     UUID NOT NULL REFERENCES story_acts(id) ON DELETE CASCADE,
  sequence   INT NOT NULL DEFAULT 1,
  location   TEXT,
  characters TEXT[] DEFAULT '{}',
  content    TEXT,
  notes      TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS story_scenes_act_idx ON story_scenes (act_id, sequence);
