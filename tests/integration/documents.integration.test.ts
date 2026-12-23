/**
 * Integration test — documents, against real Postgres.
 *
 * Skipped unless DATABASE_URL is set. Proves the migration in
 * migrations/0002_writer_documents.sql satisfies every query the handler
 * issues, including the jsonb_set favourite toggle that the fake query()
 * cannot check.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { loadApp, asUser, jsonAs, type TestApp } from '../helpers/app';
import { query } from '../../src/services/neon';

const hasDb = Boolean(process.env.DATABASE_URL || process.env.NEON_DATABASE_URL);
const USER = 'w18-int-documents';
// Canonical path. The doubled 0.1.x path is exercised separately below.
const DOCS = '/api/writer/documents';
const LEGACY_DOCS = '/api/writer/documents/documents';

let app: TestApp;

describe.skipIf(!hasDb)('documents against Postgres', () => {
  beforeAll(async () => {
    app = await loadApp();
    await query('DELETE FROM writer_documents WHERE user_id = $1', [USER]);
  });

  afterAll(async () => {
    if (!hasDb) return;
    await query('DELETE FROM writer_documents WHERE user_id = $1', [USER]);
  });

  it('round-trips create → list → get → patch → favourite → delete', async () => {
    const created = await app.request(
      DOCS,
      jsonAs(USER, { title: 'Salt', content: '<p>Salt flats of Gujarat.</p>', type: 'essay' })
    );
    expect(created.status).toBe(201);
    const doc: any = await created.json();
    expect(doc.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(doc.title).toBe('Salt');
    expect(doc.type).toBe('essay');
    expect(doc.excerpt).toBe('Salt flats of Gujarat.');

    const list = await app.request(DOCS, { headers: asUser(USER) });
    expect(list.status).toBe(200);
    expect(((await list.json()) as any[]).map((d) => d.id)).toContain(doc.id);

    const detail = await app.request(`${DOCS}/${doc.id}`, { headers: asUser(USER) });
    expect(detail.status).toBe(200);
    expect((await detail.json()) as any).toMatchObject({ id: doc.id, title: 'Salt' });

    const patched = await app.request(`${DOCS}/${doc.id}`, {
      ...jsonAs(USER, { title: 'Salt Flats', content: '<p>Revised.</p>', status: 'review' }),
      method: 'PATCH',
    });
    expect(patched.status).toBe(200);
    const patchedBody: any = await patched.json();
    expect(patchedBody.document.title).toBe('Salt Flats');
    expect(patchedBody.document.status).toBe('review');

    // jsonb_set(COALESCE(metadata::jsonb, '{}'), ...)::json — only valid if the
    // column really is json, which is what migration 0002 declares.
    const fav = await app.request(`${DOCS}/${doc.id}/favorite`, {
      method: 'POST',
      headers: asUser(USER),
    });
    expect(fav.status).toBe(200);
    expect((await fav.json()) as any).toMatchObject({ ok: true, is_favorite: true });

    const unfav = await app.request(`${DOCS}/${doc.id}/favorite`, {
      method: 'POST',
      headers: asUser(USER),
    });
    expect((await unfav.json()) as any).toMatchObject({ is_favorite: false });

    const removed = await app.request(`${DOCS}/${doc.id}`, {
      method: 'DELETE',
      headers: asUser(USER),
    });
    expect(removed.status).toBe(200);

    const gone = await app.request(`${DOCS}/${doc.id}`, { headers: asUser(USER) });
    expect(gone.status).toBe(404);

    const { rows } = await query('SELECT deleted_at FROM writer_documents WHERE id = $1', [doc.id]);
    expect(rows[0].deleted_at).not.toBeNull();
  });

  it('serves the same list on the legacy doubled path', async () => {
    const created = await app.request(DOCS, jsonAs(USER, { title: 'Legacy path', content: '' }));
    expect(created.status).toBe(201);

    const res = await app.request(LEGACY_DOCS, { headers: asUser(USER) });

    expect(res.status).toBe(200);
    expect(((await res.json()) as any[]).map((d) => d.title)).toContain('Legacy path');
  });

  it('keeps one user’s document invisible to another', async () => {
    const created = await app.request(DOCS, jsonAs(USER, { title: 'Private', content: '' }));
    const doc: any = await created.json();

    const other = await app.request(`${DOCS}/${doc.id}`, { headers: asUser('w18-int-other') });
    expect(other.status).toBe(404);
  });

  it('writes version snapshots with monotonically increasing version_num', async () => {
    const created = await app.request(DOCS, jsonAs(USER, { title: 'Versioned', content: '<p>v0</p>' }));
    const doc: any = await created.json();

    const base = '/api/writer/versions/documents';
    const first = await app.request(
      `${base}/${doc.id}/versions`,
      jsonAs(USER, { content: '<p>v1</p>', title: 'Versioned', word_count: 1 })
    );
    const second = await app.request(
      `${base}/${doc.id}/versions`,
      jsonAs(USER, { content: '<p>v2</p>', title: 'Versioned', word_count: 1 })
    );

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const v1: any = await first.json();
    const v2: any = await second.json();
    expect(v1.version_num).toBe(1);
    expect(v2.version_num).toBe(2);
  });
});
