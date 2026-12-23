/**
 * Contract test — identity.
 *
 * `X-User-Id` is an unsigned header: whatever the caller sends is taken as the
 * user id. Behind a gateway that strips it and sets its own, that is a feature;
 * on a public deployment it lets anyone read anyone's library. So the header is
 * honoured only with WRITER_TRUST_PROXY=true, and these tests pin both sides of
 * that switch.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { fakeDb, rows, noRows } from '../helpers/fake-db';
import { loadApp, asUser, type TestApp } from '../helpers/app';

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

const DOCS = '/api/writer/documents';
const DOC_ROW = {
  id: 'doc-1',
  title: 'On Salt',
  content: '<p>Hello</p>',
  metadata: { docType: 'essay' },
  created_at: null,
  updated_at: null,
};

let app: TestApp;

beforeEach(async () => {
  app = await loadApp();
  fakeDb.reset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('X-User-Id trust', () => {
  it('is ignored when the deployment does not trust a proxy: 401, no database call', async () => {
    vi.stubEnv('WRITER_TRUST_PROXY', 'false');

    const res = await app.request(DOCS, { headers: asUser('anyone-at-all') });

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
    expect(fakeDb.calls).toHaveLength(0);
  });

  it('is ignored by default, with no WRITER_TRUST_PROXY set', async () => {
    vi.stubEnv('WRITER_TRUST_PROXY', '');

    const res = await app.request(DOCS, { headers: asUser('anyone-at-all') });

    expect(res.status).toBe(401);
  });

  it('names the caller when WRITER_TRUST_PROXY=true', async () => {
    vi.stubEnv('WRITER_TRUST_PROXY', 'true');
    fakeDb.on(/ALTER TABLE writer_documents/, () => noRows());
    fakeDb.on(/FROM writer_documents WHERE user_id = \$1 AND doc_type = 'tiptap'/, () => rows(DOC_ROW));

    const res = await app.request(DOCS, { headers: asUser('gateway-user') });

    expect(res.status).toBe(200);
    const select = fakeDb.callsMatching(/FROM writer_documents WHERE user_id = \$1 AND doc_type = 'tiptap'/).pop();
    expect(select?.params).toEqual(['gateway-user']);
  });
});
