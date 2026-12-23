/**
 * Integration test — references, against real Postgres.
 *
 * Skipped unless DATABASE_URL is set. Proves the partial unique index in
 * migrations/0003_writer_references.sql produces the 409 the route expects, and
 * that TEXT[] / TEXT year survive a real round trip.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { loadApp, asUser, jsonAs, type TestApp } from '../helpers/app';
import { query } from '../../src/services/neon';

const hasDb = Boolean(process.env.DATABASE_URL || process.env.NEON_DATABASE_URL);
const USER = 'w18-int-references';
const REFS = '/api/writer/references/references';

let app: TestApp;

describe.skipIf(!hasDb)('references against Postgres', () => {
  beforeAll(async () => {
    app = await loadApp();
    await query('DELETE FROM writer_references WHERE user_id = $1', [USER]);
  });

  afterAll(async () => {
    if (!hasDb) return;
    await query('DELETE FROM writer_references WHERE user_id = $1', [USER]);
  });

  it('round-trips create → list → patch → delete with arrays and a string year', async () => {
    const created = await app.request(
      REFS,
      jsonAs(USER, {
        type: 'article',
        title: 'Attention Is All You Need',
        authors: ['Ashish Vaswani', 'Noam Shazeer'],
        year: '2017',
        publication: 'NeurIPS',
        doi: '10.48550/w18.1',
        tags: ['transformers', 'attention'],
      })
    );
    expect(created.status).toBe(201);
    const ref: any = await created.json();
    expect(ref.authors).toEqual(['Ashish Vaswani', 'Noam Shazeer']);
    expect(ref.year).toBe('2017');
    expect(ref.tags).toEqual(['transformers', 'attention']);
    expect(ref.citation_count).toBe(0);

    const list = await app.request(REFS, { headers: asUser(USER) });
    expect(list.status).toBe(200);
    expect(((await list.json()) as any[]).map((r) => r.id)).toContain(ref.id);

    const patched = await app.request(`${REFS}/${ref.id}`, {
      ...jsonAs(USER, { notes: 'read twice', citation_count: 12 }),
      method: 'PATCH',
    });
    expect(patched.status).toBe(200);
    const patchedBody: any = await patched.json();
    expect(patchedBody.notes).toBe('read twice');
    expect(patchedBody.citation_count).toBe(12);

    const removed = await app.request(`${REFS}/${ref.id}`, {
      method: 'DELETE',
      headers: asUser(USER),
    });
    expect(removed.status).toBe(200);

    const again = await app.request(`${REFS}/${ref.id}`, {
      method: 'DELETE',
      headers: asUser(USER),
    });
    expect(again.status).toBe(404);
  });

  it('rejects a duplicate DOI with 409 through the partial unique index', async () => {
    const body = { title: 'Duplicate DOI', doi: '10.48550/w18.dup' };
    const first = await app.request(REFS, jsonAs(USER, body));
    const second = await app.request(REFS, jsonAs(USER, body));

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
    expect((await second.json()) as any).toEqual({
      error: 'A reference with this DOI already exists in your library',
    });
  });

  it('allows several references with no DOI and several with an empty DOI', async () => {
    const a = await app.request(REFS, jsonAs(USER, { title: 'No DOI A' }));
    const b = await app.request(REFS, jsonAs(USER, { title: 'No DOI B' }));
    const c = await app.request(REFS, jsonAs(USER, { title: 'Empty DOI A', doi: '' }));
    const d = await app.request(REFS, jsonAs(USER, { title: 'Empty DOI B', doi: '' }));

    expect([a.status, b.status, c.status, d.status]).toEqual([201, 201, 201, 201]);
  });
});
