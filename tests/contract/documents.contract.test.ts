/**
 * Contract test — documents.
 *
 * This is the template for every other handler in the repo. Copy it, swap the
 * paths, the SQL patterns and the expected shape. Keep the three habits:
 *
 *   1. every test asserts a status AND the shape of the body
 *   2. every test that reaches the database asserts the SQL the handler issued
 *      (that is what the fake `query()` exists for — see tests/helpers/fake-db.ts)
 *   3. the 401 test asserts the database was never touched
 *
 * These run with no database, no network and no model.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { fakeDb, rows, noRows, dbError } from '../helpers/fake-db';
import { loadApp, auth, json, USER, type TestApp } from '../helpers/app';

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

// Canonical path. The doubled form this file used to assert
// (`/api/writer/documents/documents`) still answers and is covered by
// routing.contract.test.ts — it is the 0.1.x mount kept for compatibility.
const DOCS = '/api/writer/documents';

const DOC_ROW = {
  id: '11111111-1111-4111-8111-111111111111',
  user_id: USER.id,
  title: 'On Salt',
  content: '<p>Hello world</p>',
  doc_type: 'tiptap',
  metadata: { docType: 'essay', status: 'draft', wordCount: 2, isFavorite: false },
  deleted_at: null,
  created_at: '2026-12-23T00:00:00.000Z',
  updated_at: '2026-12-23T00:00:00.000Z',
};

const SHAPE = [
  'content',
  'created_at',
  'excerpt',
  'folder_id',
  'id',
  'is_favorite',
  'status',
  'title',
  'type',
  'updated_at',
  'word_count',
];

let app: TestApp;

beforeEach(async () => {
  // Load first: drafts.ts issues one schema statement at module load, which
  // must not be mistaken for SQL a handler under test issued.
  app = await loadApp();
  fakeDb.reset();
});

describe('documents contract', () => {
  it('returns 401 without credentials and never touches the database', async () => {
    const res = await app.request(DOCS);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(fakeDb.calls).toHaveLength(0);
  });

  it('GET /documents lists the caller’s tiptap documents in the public shape', async () => {
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/FROM writer_documents WHERE user_id = \$1 AND doc_type = 'tiptap'/, () =>
      rows(DOC_ROW)
    );

    const res = await app.request(DOCS, { headers: auth() });
    const body: any = await res.json();

    expect(res.status).toBe(200);
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(1);
    expect(Object.keys(body[0]).sort()).toEqual(SHAPE);
    expect(body[0]).toMatchObject({
      id: DOC_ROW.id,
      title: 'On Salt',
      excerpt: 'Hello world',
      type: 'essay',
      status: 'draft',
      word_count: 2,
      is_favorite: false,
      folder_id: null,
    });

    const select = fakeDb.callsMatching(/FROM writer_documents WHERE user_id = \$1/).pop();
    expect(select?.params).toEqual([USER.id]);
  });

  it('GET /documents/:id returns 404 for a document owned by another user', async () => {
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/FROM writer_documents WHERE id = \$1 AND user_id = \$2/, () => noRows());

    const res = await app.request(`${DOCS}/${DOC_ROW.id}`, { headers: auth() });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });

    const select = fakeDb.callsMatching(/FROM writer_documents WHERE id = \$1/).pop();
    expect(select?.params).toEqual([DOC_ROW.id, USER.id]);
  });

  it('POST /documents creates a tiptap row scoped to the caller and returns 201', async () => {
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/INSERT INTO writer_documents/, () => rows({ ...DOC_ROW, title: 'New Draft' }));

    const res = await app.request(
      DOCS,
      json({ title: 'New Draft', content: '<p>Hello world</p>', type: 'essay' })
    );
    const body: any = await res.json();

    expect(res.status).toBe(201);
    expect(Object.keys(body).sort()).toEqual(SHAPE);
    expect(body.title).toBe('New Draft');

    const insert = fakeDb.callsMatching(/INSERT INTO writer_documents/).pop();
    expect(insert?.text).toContain("doc_type, metadata) VALUES ($1, $2, $3, 'tiptap', $4)");
    expect(insert?.params[0]).toBe(USER.id);
    expect(insert?.params[1]).toBe('New Draft');
    expect(insert?.params[2]).toBe('<p>Hello world</p>');
    expect(JSON.parse(insert?.params[3] as string)).toMatchObject({
      docType: 'essay',
      status: 'draft',
      isWriterDraft: true,
      isFavorite: false,
    });
  });

  it('DELETE /documents/:id soft-deletes instead of destroying the row', async () => {
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/UPDATE writer_documents SET deleted_at = NOW\(\)/, () => noRows());

    const res = await app.request(`${DOCS}/${DOC_ROW.id}`, {
      method: 'DELETE',
      headers: auth(),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fakeDb.issued(/DELETE FROM writer_documents/)).toBe(false);
    expect(fakeDb.issued(/UPDATE writer_documents SET deleted_at = NOW\(\)/)).toBe(true);
  });

  it('the detail route surfaces a database failure', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/FROM writer_documents WHERE id = \$1 AND user_id = \$2/, () => {
      throw dbError('08006', 'connection failure');
    });

    const res = await app.request(`${DOCS}/${DOC_ROW.id}`, { headers: auth() });

    expect(res.status).toBe(500);
    expect(logged).toHaveBeenCalled();
  });

  it('the list route reports a database failure instead of an empty library', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/FROM writer_documents WHERE user_id = \$1 AND doc_type = 'tiptap'/, () => {
      throw dbError('08006', 'connection failure');
    });

    const res = await app.request(DOCS, { headers: auth() });

    // `.catch(() => ({ rows: [] }))` used to turn a dead connection into "you
    // have no documents". A 500 with a reason is the honest answer.
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      error: 'Failed to list documents',
      detail: 'connection failure',
    });
    expect(logged).toHaveBeenCalled();
  });

  it('answers on the legacy doubled path too', async () => {
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/FROM writer_documents WHERE user_id = \$1 AND doc_type = 'tiptap'/, () => rows(DOC_ROW));

    const res = await app.request('/api/writer/documents/documents', { headers: auth() });

    expect(res.status).toBe(200);
    expect(((await res.json()) as any[])[0].id).toBe(DOC_ROW.id);
  });
});