/**
 * Contract test — workspace RBAC.
 *
 * The route that made this file necessary used to select `i.type` from
 * `writing_project_items` (which has `item_type`) and `p.name` from
 * `writing_projects` (which has `title`), so Postgres answered SQLSTATE 42703
 * and the caller got a 500. The schema is the source of truth — it is what the
 * migrations build and what `test:integration` runs against — so the query moved
 * to the columns that exist, with aliases that keep the JSON shape stable.
 *
 * tests/integration/schema.integration.test.ts proves the corrected statement
 * actually runs on Postgres; this file pins the SQL the handler issues.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { fakeDb, rows, noRows } from '../helpers/fake-db';
import { loadApp, auth, type TestApp } from '../helpers/app';

vi.mock('../../src/services/neon', () => ({
  query: (text: string, params: unknown[] = []) => fakeDb.query(text, params),
  neon: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
  queryAsUser: (_userId: string, text: string, params: unknown[] = []) => fakeDb.query(text, params),
  pool: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
}));

const WORKSPACE = '33333333-3333-4333-8333-333333333333';
const DOCS = `/api/writer/workspaces/${WORKSPACE}/documents`;

let app: TestApp;

beforeEach(async () => {
  app = await loadApp();
  fakeDb.reset();
});

describe('workspace documents contract', () => {
  it('returns 401 without credentials and never touches the database', async () => {
    const res = await app.request(DOCS);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(fakeDb.calls).toHaveLength(0);
  });

  it('lists workspace documents with columns that exist', async () => {
    fakeDb.on(/CREATE TABLE IF NOT EXISTS/, () => noRows());
    fakeDb.on(/FROM writing_workspace_members\s+WHERE workspace_id = \$1 AND user_id = \$2/, () => rows({ role: 'editor' }));
    fakeDb.on(/FROM writing_project_items/, () =>
      rows({
        id: 'item-1',
        title: 'Chapter One',
        type: 'document',
        status: 'draft',
        word_count: 1200,
        created_at: '2026-12-23T00:00:00.000Z',
        updated_at: '2026-12-23T00:00:00.000Z',
        project_id: 'project-1',
        project_name: 'The Salt Book',
        author_id: 'w26-author',
        author_name: 'W26 Author',
      })
    );

    const res = await app.request(DOCS, { headers: auth() });
    const body: any = await res.json();

    expect(res.status).toBe(200);
    expect(body.workspace_id).toBe(WORKSPACE);
    expect(body.documents).toHaveLength(1);
    expect(body.documents[0]).toMatchObject({
      id: 'item-1',
      type: 'document',
      project_name: 'The Salt Book',
      author_name: 'W26 Author',
    });

    const select = fakeDb.callsMatching(/FROM writing_project_items/).pop();
    expect(select?.params).toEqual([WORKSPACE]);
    // The two columns the old query invented.
    expect(select?.text).toMatch(/i\.item_type\s+AS type/);
    expect(select?.text).toMatch(/p\.title\s+AS project_name/);
    expect(select?.text).not.toMatch(/i\.type\b/);
    expect(select?.text).not.toMatch(/p\.name\b/);
  });

  it('returns 404 when the caller is not a member of the workspace', async () => {
    fakeDb.on(/CREATE TABLE IF NOT EXISTS/, () => noRows());
    fakeDb.on(/FROM writing_workspace_members\s+WHERE workspace_id = \$1 AND user_id = \$2/, () => noRows());

    const res = await app.request(DOCS, { headers: auth() });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Workspace not found or access denied' });
  });

  it('surfaces a database failure instead of an empty document list', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeDb.on(/CREATE TABLE IF NOT EXISTS/, () => noRows());
    fakeDb.on(/FROM writing_workspace_members/, () => rows({ role: 'editor' }));
    fakeDb.on(/FROM writing_project_items/, () => {
      throw Object.assign(new Error('column "type" does not exist'), { code: '42703' });
    });

    const res = await app.request(DOCS, { headers: auth() });

    expect(res.status).toBe(500);
    expect(logged).toHaveBeenCalled();
    expect(await res.json()).toMatchObject({ error: 'Failed to list workspace documents' });
  });
});
