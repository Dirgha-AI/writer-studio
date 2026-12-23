/**
 * Test app loader and auth helpers.
 *
 * Import this *after* declaring `vi.mock('../../src/services/neon')` in a test
 * file, and load the app with `loadApp()` inside a hook so the mock is applied
 * before the route modules resolve `query`.
 */

export const TEST_API_KEY = 'w18-test-key';
export const USER = { id: TEST_API_KEY } as const;

export type TestApp = { request: (path: string, init?: RequestInit) => Promise<Response> };

/** Import the app factory lazily so per-file mocks are in place first. */
export async function loadApp(): Promise<TestApp> {
  const { createApp } = await import('../../src/app');
  return createApp() as unknown as TestApp;
}

/** Headers that authenticate as TEST_API_KEY. */
export function auth(extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${TEST_API_KEY}`, ...extra };
}

/**
 * Headers that authenticate as an arbitrary user id via X-User-Id.
 *
 * The API-key allowlist only names one caller, so a second identity (to prove
 * row-level scoping) has to come through this trusted header.
 */
export function asUser(userId: string, extra: Record<string, string> = {}): Record<string, string> {
  return { 'x-user-id': userId, ...extra };
}

/** Headers for a JSON request body. */
export function json(body: unknown, extra: Record<string, string> = {}): RequestInit {
  return {
    method: 'POST',
    headers: auth({ 'Content-Type': 'application/json', ...extra }),
    body: JSON.stringify(body),
  };
}

/** JSON request body authenticated as `userId` via X-User-Id. */
export function jsonAs(userId: string, body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: asUser(userId, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  };
}
