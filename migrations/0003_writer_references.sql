-- 0003 — writer_references and writer_document_references
--
-- Derivation (src/routes/references.ts unless noted):
--   :13   SELECT id, type, title, authors, year, publication, volume, issue, pages, url, doi,
--                abstract, citation_count, notes, tags, source, created_at, updated_at
--   :33   INSERT INTO writer_references (user_id, type, title, authors, year, ..., tags, source) — 15 params
--   :39   catches SQLSTATE 23505 → the unique index below is what produces it
--   :50   PATCH may set citation_count and source
--   :147  ON CONFLICT (user_id, doi) WHERE doi IS NOT NULL AND doi != '' DO NOTHING
--         → requires a PARTIAL unique index with that exact predicate.
--   src/routes/export.ts:175   JOIN writer_document_references dr ON dr.reference_id = r.id ... ORDER BY dr.created_at
--   src/routes/export.ts:207   INSERT ... ON CONFLICT (document_id, reference_id) DO UPDATE SET citation_count = citation_count + 1
--
-- authors and tags are TEXT[]: the routes pass JS string arrays straight from
-- the request body, and the BibTeX importer builds `authors` with .map/.filter.
-- year is TEXT, not INTEGER: references.ts:110 sends `String(year)` from
-- Crossref and BibTeX can carry "n.d.", which an INTEGER column would reject.

CREATE TABLE IF NOT EXISTS writer_references (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        TEXT NOT NULL,
  type           TEXT NOT NULL DEFAULT 'article',
  title          TEXT NOT NULL,
  authors        TEXT[] NOT NULL DEFAULT '{}',
  year           TEXT,
  publication    TEXT,
  volume         TEXT,
  issue          TEXT,
  pages          TEXT,
  url            TEXT,
  doi            TEXT,
  abstract       TEXT,
  citation_count INTEGER NOT NULL DEFAULT 0,
  notes          TEXT,
  tags           TEXT[] NOT NULL DEFAULT '{}',
  source         TEXT NOT NULL DEFAULT 'internal',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The partial unique index that references.ts:147's ON CONFLICT clause resolves
-- against, and the source of the 23505 that references.ts:39 turns into a 409.
-- Rows with a NULL or empty DOI are exempt, so untitled manual entries do not
-- collide with each other.
CREATE UNIQUE INDEX IF NOT EXISTS writer_references_user_doi_key
  ON writer_references (user_id, doi)
  WHERE doi IS NOT NULL AND doi <> '';

CREATE INDEX IF NOT EXISTS writer_references_user_created_idx
  ON writer_references (user_id, created_at DESC);

-- export.ts:207  INSERT ... ON CONFLICT (document_id, reference_id) DO UPDATE
CREATE TABLE IF NOT EXISTS writer_document_references (
  user_id        TEXT NOT NULL,
  document_id    UUID NOT NULL REFERENCES writer_documents(id) ON DELETE CASCADE,
  reference_id   UUID NOT NULL REFERENCES writer_references(id) ON DELETE CASCADE,
  citation_count INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (document_id, reference_id)
);

CREATE INDEX IF NOT EXISTS writer_document_references_document_idx
  ON writer_document_references (document_id, created_at);
