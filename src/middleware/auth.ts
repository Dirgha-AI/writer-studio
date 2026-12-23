/**
 * Auth middleware — simplified for standalone deployment.
 *
 * Supports three strategies:
 *   1. Bearer token matched against WRITER_API_KEYS env var (comma-separated)
 *   2. X-User-Id header, only when WRITER_TRUST_PROXY=true (trusted gateway)
 *   3. Open mode (set WRITER_OPEN=true)
 *
 * X-User-Id is a caller-supplied identity with no signature behind it. Behind a
 * gateway that strips it from inbound requests and re-sets it, that is fine;
 * exposed to the internet it lets anyone act as anyone. So it is ignored unless
 * the deployment opts in with WRITER_TRUST_PROXY=true.
 *
 * Replace with your own auth (Supabase, Firebase, Better-auth, etc.)
 */
import type { Context } from 'hono';

export interface AuthUser {
  id: string;
  email: string;
  role?: string;
  plan?: string;
}

const API_KEYS = new Set(
  (process.env.WRITER_API_KEYS || '')
    .split(',')
    .map(k => k.trim())
    .filter(Boolean)
);

const OPEN_MODE = process.env.WRITER_OPEN === 'true';

/** Read at call time so a test can flip it without reloading the module. */
export function trustsProxyHeader(): boolean {
  return process.env.WRITER_TRUST_PROXY === 'true';
}

export async function getUser(c: Context): Promise<AuthUser | null> {
  if (OPEN_MODE) {
    return { id: 'anonymous', email: 'anonymous@local', role: 'user', plan: 'free' };
  }

  if (trustsProxyHeader()) {
    const userId = c.req.header('x-user-id');
    if (userId) {
      return { id: userId, email: `${userId}@internal`, role: 'user', plan: 'pro' };
    }
  }

  const authHeader = c.req.header('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '');
  if (!token || (API_KEYS.size > 0 && !API_KEYS.has(token))) {
    return null;
  }

  return { id: token.slice(0, 16), email: 'api@dirgha.ai', role: 'api', plan: 'pro' };
}

export function requireUser(c: Context, user: AuthUser | null): AuthUser {
  if (!user) {
    throw Object.assign(new Error('Unauthorized'), { status: 401 });
  }
  return user;
}
