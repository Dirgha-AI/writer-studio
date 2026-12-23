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
    include: ['tests/contract/**/*.test.ts', 'tests/export/**/*.test.ts'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      WRITER_API_KEYS: 'w18-test-key',
      DATABASE_URL: '',
      NEON_DATABASE_URL: '',
    },
  },
});
