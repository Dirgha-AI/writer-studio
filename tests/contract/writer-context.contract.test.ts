/**
 * Contract test — context assembly, vector-similarity half.
 *
 * `services/qdrant.ts` searched the `user_docs` collection with a 1536-dimension
 * zero vector, in parallel with `services/user-docs.ts`, which embeds the query
 * and searches the same collection properly. Two searches, one of them noise.
 * The zero-vector module is deleted; this test pins the surviving path: the
 * caller's own document matches reach the prompt, and the context claims no
 * "research library" it never searched.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { fakeDb, noRows } from '../helpers/fake-db';

const mocks = vi.hoisted(() => ({
  searchUserDocs: vi.fn(async (_userId: string, _query: string, _limit: number) => [
    { id: 'chunk-1', title: 'Salt Notes', text: 'Kharaghoda salt pans, 1872.', score: 0.83 },
  ]),
}));

vi.mock('../../src/services/neon', () => ({
  query: (text: string, params: unknown[] = []) => fakeDb.query(text, params),
  neon: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
  queryAsUser: (_userId: string, text: string, params: unknown[] = []) => fakeDb.query(text, params),
  pool: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
}));

vi.mock('../../src/services/user-docs', () => ({
  indexUserDoc: async () => ({ indexed: 0, skipped: 0 }),
  searchUserDocs: mocks.searchUserDocs,
}));

import { buildWriterContext } from '../../src/services/writer-context-builder';

beforeEach(() => {
  fakeDb.reset();
  fakeDb.on(/.*/, () => noRows());
  mocks.searchUserDocs.mockClear();
});

describe('writer context', () => {
  it('includes the caller’s semantic matches under "Your Private Documents"', async () => {
    const context = await buildWriterContext({ userId: 'w26-user', prompt: 'salt pans of Gujarat' });

    expect(mocks.searchUserDocs).toHaveBeenCalledWith('w26-user', 'salt pans of Gujarat', 3);
    expect(context).toContain('Your Private Documents');
    expect(context).toContain('Kharaghoda salt pans, 1872.');
  });

  it('does not advertise a research library nothing searched', async () => {
    const context = await buildWriterContext({ userId: 'w26-user', prompt: 'salt pans of Gujarat' });

    expect(context).not.toContain('Research Library');
  });

  it('returns no similarity block when there are no matches', async () => {
    mocks.searchUserDocs.mockResolvedValueOnce([]);

    const context = await buildWriterContext({ userId: 'w26-user', prompt: 'nothing indexed' });

    expect(context).not.toContain('Related Content');
  });
});
