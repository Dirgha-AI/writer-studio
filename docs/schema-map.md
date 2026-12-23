# Schema map

Every table the writer-studio routes query, where its definition comes from, and
what in the code demanded each column. This is the first written record of the
schema: before `migrations/` existed, nine tables were created by lazy
`ensureSchema()` calls, two were read without any definition at all, and twelve
existed only as a query in a handler.

Apply it with `npm run db:migrate` (see [Migrations](#migrations) below).

## Where each table came from

| Table | Origin | Evidence in code |
|---|---|---|
| `writer_documents` | **invented** — no DDL anywhere | `documents.ts`, `export.ts`, `versions.ts`, `backlinks.ts`, `writer-context-builder.ts` |
| `writer_blocks` | **invented** | `documents.ts:160` |
| `writer_versions` | **invented** | `documents.ts:173,187` |
| `writer_document_versions` | **invented** | `versions.ts:13,39,59` |
| `writer_folders` | **invented** | `documents.ts:235–269` |
| `writer_references` | **invented** | `references.ts` (all routes), `export.ts:175` |
| `writer_document_references` | **invented** | `export.ts:175,207` |
| `profiles` | **invented** | `credits.ts`, `rbac.ts:174,218`, `writer-context-builder.ts:251`, `story-ai.ts:17` |
| `billing_transactions` | **invented** | `credits.ts:23,46` |
| `manuscript_projects` | **invented**, read-only | `writer-context-builder.ts:127` |
| `manuscript_chapters` | **invented**, read-only | `writer-context-builder.ts:140` |
| `vault_clips` | **invented**, foreign table | `backlinks.ts:40` |
| `writing_projects` | inline DDL | `project-schema.ts` |
| `writing_project_items` | inline DDL | `project-schema.ts` |
| `writing_item_drafts` | inline DDL | `drafts-schema.ts` |
| `writing_item_evaluations` | inline DDL | `evaluations-schema.ts` |
| `writing_research_notes` | inline DDL | `research-schema.ts` |
| `writing_workspaces` | inline DDL | `rbac.ts:32` |
| `writing_workspace_members` | inline DDL | `rbac.ts:41` |
| `story_universes` | inline DDL | `story-schema.ts` |
| `story_acts` | inline DDL | `story-schema.ts` |
| `story_entities` | inline DDL | `story-schema.ts` |
| `story_scenes` | inline DDL | `story-schema.ts` |

The five inline-DDL tables are copied verbatim into `migrations/0004` and
`0005`/`0006`, so a database built by the migration is identical to one the app
bootstrapped itself. If you edit an inline `CREATE TABLE`, edit the migration
with it.

## Decisions that came from the queries, not from taste

- **`writer_documents.metadata` is `json`, not `jsonb`.** `documents.ts:201`
  writes `jsonb_set(COALESCE(metadata::jsonb, '{}'), …)::json` back into the
  column. A `jsonb` column makes that UPDATE a type mismatch, and the favourite
  toggle 500s. Everything newer (`writing_project_items.metadata`,
  `story_*`) is `jsonb`.
- **`writer_references` has a *partial* unique index** on `(user_id, doi)`
  `WHERE doi IS NOT NULL AND doi <> ''`. `references.ts:147` issues
  `ON CONFLICT (user_id, doi) WHERE doi IS NOT NULL AND doi != '' DO NOTHING`;
  Postgres matches that clause against an index predicate, so a plain unique
  index does not satisfy it (error 42P10). The same index is what raises the
  23505 that `references.ts:39` converts into a 409.
- **`writer_*` and `writing_*` keep `user_id` as `TEXT`; `story_*` uses `UUID`.**
  The writer routes pass the caller id (any string) straight into `user_id = $1`,
  while `writer-context-builder.ts:127,173` casts `$2::uuid` for manuscript and
  story rows. A UUID column on the writer tables would reject the open-mode
  `anonymous` id; a TEXT column on the story tables would make that cast fail.
- **`profiles.id` is `TEXT`.** `rbac.ts:221` joins `profiles p ON p.id =
  m.user_id` where `writing_workspace_members.user_id` is TEXT; Postgres has no
  `uuid = text` operator, so a UUID `profiles.id` breaks the member list.
- **`writer_references.year` is `TEXT`.** `references.ts:110` sends
  `String(year)` from Crossref and the BibTeX importer can carry `n.d.`.
- **`writer_document_versions` has no unique `(document_id, version_num)`.**
  `versions.ts:39` computes `MAX(version_num) + 1` with no lock; a unique index
  would turn two concurrent snapshots into an error in a route that has no retry.

## Disagreements between routes and schema — resolved

Found while deriving the migrations. The WR-09 harness pinned each one so a fix
would be deliberate rather than accidental; they are fixed now, and
`tests/integration/schema.integration.test.ts` moved from proving the failure to
proving the corrected statement runs.

The rule applied to all of them: **the schema is the source of truth.** It is
what `npm run db:migrate` builds, what `test:integration` runs against, and what
a deployment already holds. A route that names a column the schema does not have
is wrong, and the fix goes in the route — no migration adds a phantom column to
make a bad query pass.

1. **`rbac.ts` selected `i.type` and `p.name`.** The workspace-documents query
   asked `writing_project_items` for `type` (the column is `item_type`) and
   `writing_projects` for `name` (the column is `title`), so Postgres answered
   SQLSTATE 42703 and `GET /api/writer/workspaces/:id/documents` returned 500.
   The query now selects `i.item_type AS type` and `p.title AS project_name`, so
   the JSON keys callers already read do not change.
   Pinned by `tests/contract/rbac.contract.test.ts` and the integration test.
2. **Every route path repeated its segment.** Routers declare their own leading
   segment (`/documents`) and were mounted under a prefix of the same name
   (`/api/writer/documents`), so the live path was
   `/api/writer/documents/documents`, not the README's `/api/writer/documents`;
   `story-universes` was a third shape (`/api/writer/story-universes/story/universes`).
   `src/app.ts` now mounts every router at `/api/writer` as well, which makes the
   documented path real (`/api/writer/documents`, `/api/writer/story/universes`),
   and keeps the doubled prefix mounted so a 0.1.x caller is not broken. Legacy
   mounts are registered first because Hono matches a literal path before a
   `:param` one, which is what keeps `/api/writer/documents/documents` reaching
   the list handler rather than the detail handler with id `documents`.
   Pinned by `tests/contract/routing.contract.test.ts`.
3. **`GET /api/writer/documents/search` was unreachable.** `/documents/:id` was
   registered first, so `search` was read as a document id. The search handler is
   now registered above the detail handler, and its test asserts the detail SQL
   was never issued.
4. **`GET /api/writer/documents` swallowed database errors.** `.catch(() => ({
   rows: [] }))` turned a dead connection into "you have no documents". Both the
   list route and the legacy `/drafts` list now answer 500 with `detail` and log
   the error.
5. **`vault_clips` is not this repo's table** — unchanged. `backlinks.ts` only
   reads it. In a deployment where the clipper owns it the migration is a no-op
   (`CREATE TABLE IF NOT EXISTS`); standalone installs get a working backlinks
   route.

## Migrations

```
migrations/0001_profiles_and_billing.sql
migrations/0002_writer_documents.sql
migrations/0003_writer_references.sql
migrations/0004_writing_projects.sql
migrations/0005_writing_workspaces.sql
migrations/0006_story.sql
migrations/0007_manuscript.sql
migrations/0008_vault_clips.sql
```

`npm run db:migrate` applies them in filename order, each in its own
transaction, and records the version in `schema_migrations`. A second run is a
no-op. Every file also uses `IF NOT EXISTS`, so it can be applied to a database
where the app has already bootstrapped its own tables.

Requires PostgreSQL 13 or newer for the built-in `gen_random_uuid()`.
