import { defineConfig } from 'vitest/config';

/**
 * Integration tests: real Postgres, real migrations, real SQL.
 *
 * Requires DATABASE_URL to point at an already-migrated database:
 *
 *   npm run db:migrate && npm run test:integration
 *
 * Without DATABASE_URL every suite here is skipped, so `npm test` stays green
 * on a machine with no database installed.
 */
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      WRITER_API_KEYS: 'w18-test-key',
      // These suites act as several users by sending X-User-Id.
      WRITER_TRUST_PROXY: 'true',
      WRITER_BILLING_ENABLED: 'false',
    },
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
