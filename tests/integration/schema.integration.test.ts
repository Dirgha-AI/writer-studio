/**
 * Integration test — the migrations describe a database the code can run on.
 *
 * Skipped unless DATABASE_URL is set. Run against an empty, migrated database:
 *
 *   npm run db:migrate && npm run test:integration
 *
 * No mocking here: this is the check the contract tests cannot make, because
 * the fake query() does not validate columns, types or constraints.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { query } from '../../src/services/neon';

const hasDb = Boolean(process.env.DATABASE_URL || process.env.NEON_DATABASE_URL);

const TABLES = [
  'billing_transactions',
  'manuscript_chapters',
  'manuscript_projects',
  'profiles',
  'story_acts',
  'story_entities',
  'story_scenes',
  'story_universes',
  'vault_clips',
  'writer_blocks',
  'writer_document_references',
  'writer_document_versions',
  'writer_documents',
  'writer_folders',
  'writer_references',
  'writer_versions',
  'writing_item_drafts',
  'writing_item_evaluations',
  'writing_project_items',
  'writing_projects',
  'writing_research_notes',
  'writing_workspace_members',
  'writing_workspaces',
];

const USER = 'w18-integration-user';

describe.skipIf(!hasDb)('migrated schema', () => {
  afterAll(async () => {
    if (!hasDb) return;
    await query('DELETE FROM writer_references WHERE user_id = $1', [USER]);
    await query('DELETE FROM writer_documents WHERE user_id = $1', [USER]);
  });

  it('creates every table the routes query', async () => {
    const { rows } = await query(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1)
        ORDER BY table_name`,
      [TABLES]
    );
    expect(rows.map((r: any) => r.table_name)).toEqual([...TABLES].sort());
  });

  it('exposes the column types the handlers depend on', async () => {
    const { rows } = await query(
      `SELECT table_name, column_name, data_type
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND (table_name, column_name) IN (
            ('writer_documents', 'metadata'),
            ('writer_documents', 'deleted_at'),
            ('writer_references', 'authors'),
            ('writer_references', 'tags'),
            ('writer_references', 'year'),
            ('profiles', 'ai_credits'),
            ('profiles', 'id'),
            ('writing_project_items', 'item_type'),
            ('story_universes', 'genre')
          )`
    );
    const type = (t: string, c: string) => rows.find((r: any) => r.table_name === t && r.column_name === c)?.data_type;

    // documents.ts casts metadata back to `::json`, so it must be json not jsonb.
    expect(type('writer_documents', 'metadata')).toBe('json');
    // references.ts sends authors/tags as JS arrays and year as a string.
    expect(type('writer_references', 'authors')).toBe('ARRAY');
    expect(type('writer_references', 'tags')).toBe('ARRAY');
    expect(type('writer_references', 'year')).toBe('text');
    // rbac.ts joins profiles.id = writing_workspace_members.user_id (TEXT).
    expect(type('profiles', 'id')).toBe('text');
    expect(type('writer_documents', 'deleted_at')).toBe('timestamp with time zone');
    expect(type('story_universes', 'genre')).toBe('ARRAY');
  });

  it('accepts the exact ON CONFLICT clause the BibTeX importer issues', async () => {
    // references.ts:147 resolves against the partial unique index
    // writer_references_user_doi_key. If the predicate differs, Postgres raises
    // 42P10 ("no unique or exclusion constraint matching the ON CONFLICT
    // specification") and this test fails.
    const sql = `INSERT INTO writer_references (user_id, type, title, authors, year, publication, volume, issue, pages, url, doi, abstract, notes, tags, source)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
                 ON CONFLICT (user_id, doi) WHERE doi IS NOT NULL AND doi != '' DO NOTHING RETURNING *`;

    const params = [USER, 'article', 'A', [], null, null, null, null, null, null, '10.1/dup', null, null, [], 'bibtex'];

    const first = await query(sql, params);
    const second = await query(sql, params);
    expect(first.rows).toHaveLength(1);
    expect(second.rows).toHaveLength(0);

    // Empty DOIs are exempt from the index, so several can coexist.
    const emptyDoi = [USER, 'article', 'B', [], null, null, null, null, null, null, '', null, null, [], 'bibtex'];
    const third = await query(sql, emptyDoi);
    const fourth = await query(sql, emptyDoi);
    expect(third.rows).toHaveLength(1);
    expect(fourth.rows).toHaveLength(1);

    await query('DELETE FROM writer_references WHERE user_id = $1', [USER]);
  });

  it('answers the workspace-documents query the RBAC route issues', async () => {
    // The route used to select i.type (a column that does not exist; the table
    // has item_type) and p.name (the table has title), so Postgres answered
    // 42703 and the caller got a 500. Both statements below are the ones the
    // handler now issues, with the aliases that keep the JSON shape stable.
    const { rows } = await query(
      `SELECT i.id, i.item_type AS type, p.title AS project_name
         FROM writing_project_items i
         JOIN writing_projects p ON p.id = i.project_id
        LIMIT 0`
    );
    expect(rows).toEqual([]);

    // The columns the old query invented are still absent — the fix belongs in
    // the route, not in a migration that adds columns nothing writes.
    await expect(
      query('SELECT i.type FROM writing_project_items i LIMIT 0')
    ).rejects.toMatchObject({ code: '42703' });
    await expect(
      query('SELECT p.name FROM writing_projects p LIMIT 0')
    ).rejects.toMatchObject({ code: '42703' });
  });
});
