import { defineConfig } from 'vitest/config';

/**
 * Contract tests: no network, no database, no model.
 *
 * The Postgres layer is replaced per test file with `tests/helpers/fake-db.ts`.
 * DATABASE_URL is blanked so a handler that slips past the mock cannot open a
 * pool and reach a real database by accident.
 */
export default defineConfig({
  test: {
    include: ['tests/contract/**/*.test.ts'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      WRITER_API_KEYS: 'w18-test-key',
      DATABASE_URL: '',
      NEON_DATABASE_URL: '',
      // The second identity a scoping test needs arrives as X-User-Id, which the
      // server honours only from a trusted proxy. tests/contract/auth.contract.test.ts
      // covers the untrusted case by flipping this back off.
      WRITER_TRUST_PROXY: 'true',
      // Self-hosted default: no credits are debited during the suite.
      WRITER_BILLING_ENABLED: 'false',
    },
  },
});
