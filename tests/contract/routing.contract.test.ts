/**
 * Contract test — route registration.
 *
 * Records the HTTP surface as it actually is, not as the README describes it.
 * Every router registers its own path segment (`/documents`) and server.ts
 * mounts it under the same segment (`/api/writer/documents`), so the effective
 * path repeats the segment. These tests pin that down so a change is deliberate.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { fakeDb, noRows } from '../helpers/fake-db';
import { loadApp, auth, type TestApp } from '../helpers/app';

vi.mock('../../src/services/neon', () => ({
  query: (text: string, params: unknown[] = []) => fakeDb.query(text, params),
  neon: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
  queryAsUser: (_userId: string, text: string, params: unknown[] = []) => fakeDb.query(text, params),
  pool: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
}));

vi.mock('../../src/services/user-docs', () => ({
  indexUserDoc: async () => ({ indexed: 0, skipped: 0 }),
  searchUserDocs: async () => [],
}));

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

  it.each([
    '/api/writer/documents/documents',
    '/api/writer/references/references',
    '/api/writer/projects/projects',
  ])('the effective path repeats the segment: %s', async (path) => {
    const res = await app.request(path);
    expect(res.status).toBe(401);
  });

  it('story-universes repeats a different segment: /api/writer/story-universes/story/universes', async () => {
    // The router registers `/story/universes`, not `/universes`, so the live
    // path is the mount plus `/story/universes`. Third path shape in the repo.
    const res = await app.request('/api/writer/story-universes/story/universes');
    expect(res.status).toBe(401);
  });

  it.each(['/api/writer/documents', '/api/writer/references'])(
    'the single-segment path documented in the README is not routed: %s',
    async (path) => {
      const res = await app.request(path, { headers: auth() });
      expect(res.status).toBe(404);
    }
  );

  it('does not serve /api/writer/documents/search — /documents/:id claims that URL first', async () => {
    // GET /documents/:id is registered before GET /documents/search in
    // documents.ts, so Hono resolves `search` as a document id.
    fakeDb.on(/FROM writer_documents WHERE id = \$1 AND user_id = \$2/, () => noRows());

    const res = await app.request('/api/writer/documents/documents/search?q=salt', {
      headers: auth(),
    });

    expect(res.status).toBe(404);
    const lookup = fakeDb.callsMatching(/FROM writer_documents WHERE id = \$1/).pop();
    expect(lookup?.params[0]).toBe('search');
  });
});
