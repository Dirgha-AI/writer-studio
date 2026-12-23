/**
 * Contract test — references (citation library).
 *
 * Second template, deliberately shaped like documents.contract.test.ts so the
 * next handler can be written by copying either one. Differences worth copying:
 *   - input validation (400) before the database is touched
 *   - the duplicate-DOI contract (409) that the partial unique index in
 *     0003_writer_references.sql exists to produce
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

// Same doubled segment as documents: mounted at /references, registered as /references.
const REFS = '/api/writer/references/references';

const REF_ROW = {
  id: '22222222-2222-4222-8222-222222222222',
  user_id: USER.id,
  type: 'article',
  title: 'Attention Is All You Need',
  authors: ['Ashish Vaswani', 'Noam Shazeer'],
  year: '2017',
  publication: 'NeurIPS',
  volume: null,
  issue: null,
  pages: '5998-6008',
  url: 'https://arxiv.org/abs/1706.03762',
  doi: '10.48550/arXiv.1706.03762',
  abstract: null,
  citation_count: 0,
  notes: null,
  tags: ['transformers'],
  source: 'crossref',
  created_at: '2026-12-23T00:00:00.000Z',
  updated_at: '2026-12-23T00:00:00.000Z',
};

let app: TestApp;

beforeEach(async () => {
  // Load first: drafts.ts issues one schema statement at module load, which
  // must not be mistaken for SQL a handler under test issued.
  app = await loadApp();
  fakeDb.reset();
});

describe('references contract', () => {
  it('returns 401 without credentials and never touches the database', async () => {
    const res = await app.request(REFS);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(fakeDb.calls).toHaveLength(0);
  });

  it('GET /references returns the caller’s library entry for entry', async () => {
    fakeDb.on(/FROM writer_references WHERE user_id = \$1/, () => rows(REF_ROW));

    const res = await app.request(REFS, { headers: auth() });
    const body: any = await res.json();

    expect(res.status).toBe(200);
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({
      id: REF_ROW.id,
      title: 'Attention Is All You Need',
      authors: ['Ashish Vaswani', 'Noam Shazeer'],
      year: '2017',
      tags: ['transformers'],
      citation_count: 0,
      source: 'crossref',
    });
    // The route projects an explicit column list; losing one breaks the client.
    expect(body[0]).toHaveProperty('created_at');
    expect(body[0]).toHaveProperty('updated_at');

    const select = fakeDb.callsMatching(/FROM writer_references WHERE user_id = \$1/).pop();
    expect(select?.params).toEqual([USER.id]);
  });

  it('POST /references rejects a missing title with 400 before any SQL runs', async () => {
    const res = await app.request(REFS, json({ authors: ['Nobody'] }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'title is required' });
    expect(fakeDb.callsMatching(/INSERT INTO writer_references/)).toHaveLength(0);
  });

  it('POST /references inserts all fifteen columns and returns 201', async () => {
    fakeDb.on(/INSERT INTO writer_references/, () => rows(REF_ROW));

    const res = await app.request(
      REFS,
      json({
        type: 'article',
        title: 'Attention Is All You Need',
        authors: ['Ashish Vaswani', 'Noam Shazeer'],
        year: '2017',
        doi: '10.48550/arXiv.1706.03762',
        tags: ['transformers'],
        source: 'crossref',
      })
    );
    const body: any = await res.json();

    expect(res.status).toBe(201);
    expect(body.title).toBe('Attention Is All You Need');

    const insert = fakeDb.callsMatching(/INSERT INTO writer_references/).pop();
    expect(insert?.params).toHaveLength(15);
    expect(insert?.params[0]).toBe(USER.id);
    expect(insert?.params[1]).toBe('article');
    expect(insert?.params[2]).toBe('Attention Is All You Need');
    expect(insert?.params[3]).toEqual(['Ashish Vaswani', 'Noam Shazeer']);
    expect(insert?.params[4]).toBe('2017');
    expect(insert?.params[13]).toEqual(['transformers']);
    expect(insert?.params[14]).toBe('crossref');
    // Optional fields the body omitted are nulled, not undefined.
    expect(insert?.params[5]).toBeNull();
  });

  it('POST /references maps a duplicate DOI to 409, not 500', async () => {
    fakeDb.on(/INSERT INTO writer_references/, () => {
      throw dbError('23505', 'duplicate key value violates unique constraint "writer_references_user_doi_key"');
    });

    const res = await app.request(
      REFS,
      json({ title: 'Attention Is All You Need', doi: '10.48550/arXiv.1706.03762' })
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'A reference with this DOI already exists in your library',
    });
  });

  it('DELETE /references/:id scopes the delete to the caller', async () => {
    fakeDb.on(/DELETE FROM writer_references/, () => ({ rows: [], rowCount: 1, command: 'DELETE' }));

    const res = await app.request(`${REFS}/${REF_ROW.id}`, {
      method: 'DELETE',
      headers: auth(),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const del = fakeDb.callsMatching(/DELETE FROM writer_references/).pop();
    expect(del?.params).toEqual([REF_ROW.id, USER.id]);
  });

  it('DELETE /references/:id reports 404 when nothing matched', async () => {
    fakeDb.on(/DELETE FROM writer_references/, () => noRows());

    const res = await app.request(`${REFS}/${REF_ROW.id}`, {
      method: 'DELETE',
      headers: auth(),
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });
});
