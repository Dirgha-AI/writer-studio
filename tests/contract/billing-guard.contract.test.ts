/**
 * Contract test — the billing guard.
 *
 * The guard used to be `return { allowed: true }` with a comment saying "wire
 * your billing system here", while six AI routes treated `allowed` as a real
 * gate. It is now wired to services/credits.ts and switched by
 * WRITER_BILLING_ENABLED: off (the self-hosted default) charges nothing and
 * says so; on, each call debits a credit atomically and a caller who cannot pay
 * is refused with `insufficient_credits`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { fakeDb, rows, noRows } from '../helpers/fake-db';
import { checkBilling, getModelCost } from '../../src/middleware/billing-guard';

vi.mock('../../src/services/neon', () => ({
  query: (text: string, params: unknown[] = []) => fakeDb.query(text, params),
  neon: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
  queryAsUser: (_userId: string, text: string, params: unknown[] = []) => fakeDb.query(text, params),
  pool: { query: (text: string, params: unknown[] = []) => fakeDb.query(text, params) },
}));

const DEBIT = /UPDATE profiles\s+SET ai_credits = ai_credits - \$2/;
const LEDGER = /INSERT INTO billing_transactions/;

beforeEach(() => {
  fakeDb.reset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('billing guard', () => {
  it('allows and charges nothing when billing is disabled, and says so', async () => {
    vi.stubEnv('WRITER_BILLING_ENABLED', '');

    const result = await checkBilling('w26-user', 'groq/llama-3.3-70b-versatile');

    expect(result.allowed).toBe(true);
    expect(result.costCredits).toBe(0);
    expect(result.message).toContain('WRITER_BILLING_ENABLED');
    expect(fakeDb.calls).toHaveLength(0);
  });

  it('refuses with insufficient_credits when the balance cannot pay', async () => {
    vi.stubEnv('WRITER_BILLING_ENABLED', 'true');
    fakeDb.on(DEBIT, () => noRows());

    const result = await checkBilling('w26-user', 'groq/llama-3.3-70b-versatile');

    expect(result.allowed).toBe(false);
    expect(result.code).toBe('insufficient_credits');
    expect(result.error).toBe('Insufficient AI credits');
    const debit = fakeDb.callsMatching(DEBIT).pop();
    expect(debit?.params).toEqual(['w26-user', 1]);
    // A failed debit writes no ledger row.
    expect(fakeDb.issued(LEDGER)).toBe(false);
  });

  it('debits a credit and reports the balance left', async () => {
    vi.stubEnv('WRITER_BILLING_ENABLED', 'true');
    fakeDb.on(DEBIT, () => rows({ ai_credits: 7 }));
    fakeDb.on(LEDGER, () => noRows());

    const result = await checkBilling('w26-user', 'groq/llama-3.3-70b-versatile');

    expect(result).toMatchObject({ allowed: true, costCredits: 1, remainingCredits: 7 });
    const ledger = fakeDb.callsMatching(LEDGER).pop();
    expect(ledger?.params?.slice(0, 2)).toEqual(['w26-user', -1]);
    expect(ledger?.params?.[2]).toBe('ai:groq/llama-3.3-70b-versatile');
  });

  it('reads the per-call price from WRITER_CREDIT_COST_PER_CALL', () => {
    vi.stubEnv('WRITER_CREDIT_COST_PER_CALL', '3');
    expect(getModelCost('anything')).toBe(3);

    vi.stubEnv('WRITER_CREDIT_COST_PER_CALL', 'not-a-number');
    expect(getModelCost('anything')).toBe(1);
  });

  it('lets a call through without charging when the price is set to zero', async () => {
    vi.stubEnv('WRITER_BILLING_ENABLED', 'true');
    vi.stubEnv('WRITER_CREDIT_COST_PER_CALL', '0');

    const result = await checkBilling('w26-user', 'groq/llama-3.3-70b-versatile');

    expect(result.allowed).toBe(true);
    expect(result.costCredits).toBe(0);
    expect(fakeDb.calls).toHaveLength(0);
  });
});
