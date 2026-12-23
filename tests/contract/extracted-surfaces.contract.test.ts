/**
 * Contract test — the surfaces that left the repo.
 *
 * Film studio, podcast, OCR and transcription were extracted to their own
 * repositories on 2026-12-23; plagiarism was deleted. The routers are gone, so
 * the old paths must no longer reach a handler (401 is gone, 410 is the answer)
 * and the 410 must name the successor so the access log is actionable.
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

describe('extracted surfaces answer 410 and name where they went', () => {
  it.each([
    ['/api/writer/film-studio/film/decompose', 'DIRGHA-AI/WRITER-STUDIO-FILM'],
    ['/api/writer/podcast/podcast/synthesize', 'DIRGHA-AI/WRITER-STUDIO-PODCAST'],
    ['/api/writer/ocr/ocr/math', 'DIRGHA-AI/WRITER-STUDIO-OCR'],
    ['/api/writer/transcribe/transcribe', 'DIRGHA-AI/WRITER-STUDIO-TRANSCRIBE'],
  ])('%s → 410', async (path, successor) => {
    const res = await app.request(path, { method: 'POST', headers: auth() });

    expect(res.status).toBe(410);
    expect(res.headers.get('deprecation')).toBe('true');
    const body = await res.json() as { code: string; successor: string };
    expect(body.code).toBe('surface_extracted');
    expect(String(body.successor).toUpperCase()).toContain(successor);
  });

  it('answers the same 410 without credentials — the route is gone, not guarded', async () => {
    const res = await app.request('/api/writer/ocr/ocr/math', { method: 'POST' });
    expect(res.status).toBe(410);
  });

  it('plagiarism is gone outright and names no successor', async () => {
    const res = await app.request('/api/writer/plagiarism/plagiarism/check', {
      method: 'POST',
      headers: auth(),
    });

    expect(res.status).toBe(410);
    const body = await res.json() as { successor: string | null; reason: string };
    expect(body.successor).toBeNull();
    expect(body.reason).toMatch(/plagiarism/i);
  });

  it('a surviving route is untouched: references still asks for credentials', async () => {
    const res = await app.request('/api/writer/references/references');
    expect(res.status).toBe(401);
  });
});
