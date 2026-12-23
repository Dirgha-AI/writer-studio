/**
 * Contract test — route registration.
 *
 * Two URL shapes are live at once, on purpose:
 *
 *   canonical  /api/writer/documents            — what the README documents
 *   legacy     /api/writer/documents/documents  — what 0.1.x actually served
 *
 * Routers declare their own leading segment (`/documents`), so mounting them
 * under a prefix of the same name doubled it. `src/app.ts` now mounts every
 * router at both `/api/writer` and the old prefix, legacy first, because Hono
 * matches a literal path before a `:param` route. That ordering is what keeps
 * `GET /api/writer/documents/documents` reaching the list handler instead of
 * the detail handler with id "documents"; it is asserted below.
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

vi.mock('../../src/services/user-docs', () => ({
  indexUserDoc: async () => ({ indexed: 0, skipped: 0 }),
  searchUserDocs: async (_userId: string, _query: string, _limit: number) => [
    { id: 'chunk-1', title: 'Salt', text: 'Salt flats at Kharaghoda.', score: 0.9 },
  ],
}));

/** [canonical path, legacy path] pairs — one row per router shape. */
const PATHS: Array<[canonical: string, legacy: string]> = [
  ['/api/writer/documents', '/api/writer/documents/documents'],
  ['/api/writer/references', '/api/writer/references/references'],
  ['/api/writer/projects', '/api/writer/projects/projects'],
  ['/api/writer/backlinks', '/api/writer/backlinks/backlinks'],
  ['/api/writer/workspaces', '/api/writer/rbac/workspaces'],
  ['/api/writer/story/universes', '/api/writer/story-universes/story/universes'],
];

let app: TestApp;

beforeEach(async () => {
  app = await loadApp();
  fakeDb.reset();
  fakeDb.on(/.*/, () => noRows());
});

describe('route registration', () => {
  it('serves the health check at /api/health', async () => {
    const res = await app.request('/api/health');

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', service: 'writer-studio' });
  });

  it.each(PATHS)('the canonical path %s is routed', async (canonical) => {
    const res = await app.request(canonical);
    expect(res.status).toBe(401);
  });

  it.each(PATHS)('the legacy doubled path %s still is routed', async (_canonical, legacy) => {
    const res = await app.request(legacy);
    expect(res.status).toBe(401);
  });

  it('keeps the version-history router on its own prefix, since documents.ts owns the alias', async () => {
    // Both routers register GET /documents/:id/versions; only one can live at
    // /api/writer, so versions.ts stays at /api/writer/versions.
    const res = await app.request('/api/writer/versions/documents/abc/versions');
    expect(res.status).toBe(401);
  });

  it('reads the legacy list URL as the list, not as a document called "documents"', async () => {
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/FROM writer_documents WHERE user_id = \$1 AND doc_type = 'tiptap'/, () =>
      rows({ id: 'doc-1', title: 'On Salt', content: '<p>Hello</p>', metadata: {}, created_at: null, updated_at: null })
    );

    const res = await app.request('/api/writer/documents/documents', { headers: auth() });
    const body: any = await res.json();

    expect(res.status).toBe(200);
    expect(Array.isArray(body)).toBe(true);
    expect(body[0].id).toBe('doc-1');
    // The detail handler would have issued `WHERE id = $1`.
    expect(fakeDb.callsMatching(/FROM writer_documents WHERE id = \$1 AND user_id = \$2/)).toHaveLength(0);
  });

  it.each(['/api/writer/documents/search', '/api/writer/documents/documents/search'])(
    'reaches the search route at %s instead of treating "search" as an id',
    async (path) => {
      const res = await app.request(`${path}?q=salt`, { headers: auth() });
      const body: any = await res.json();

      expect(res.status).toBe(200);
      expect(body.results).toHaveLength(1);
      expect(body.results[0].title).toBe('Salt');
      expect(fakeDb.callsMatching(/FROM writer_documents WHERE id = \$1/)).toHaveLength(0);
    }
  );

  it('still rejects a search without a query string', async () => {
    const res = await app.request('/api/writer/documents/search', { headers: auth() });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'q is required' });
  });
});
