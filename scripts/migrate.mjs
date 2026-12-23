#!/usr/bin/env node
/**
 * Apply every migrations/*.sql file to the database in DATABASE_URL (or
 * NEON_DATABASE_URL), in filename order, once each.
 *
 *   npm run db:migrate
 *
 * Behaviour:
 *   - each file runs inside its own transaction; a failing file rolls back and
 *     the process exits 1 with the Postgres error, leaving earlier files applied
 *   - applied versions are recorded in schema_migrations, so a second run is a
 *     no-op rather than a re-apply
 *   - the files themselves use IF NOT EXISTS, so a database that already holds
 *     app-bootstrapped tables (project-schema.ts etc.) migrates cleanly too
 *
 * Exit codes: 0 applied or already up to date, 1 no URL / SQL error / bad dir.
 */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '..', 'migrations');

const rawUrl = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
if (!rawUrl) {
  console.error('[migrate] DATABASE_URL (or NEON_DATABASE_URL) is not set');
  process.exit(1);
}

// Same rule the app's pool uses (src/services/neon.ts): remote hosts need TLS,
// a local socket/loopback does not.
function connectionString(url) {
  if (url.includes('sslmode=')) return url;
  const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  if (isLocal) return url;
  return url + (url.includes('?') ? '&' : '?') + 'sslmode=require';
}

async function main() {
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  if (files.length === 0) {
    console.error(`[migrate] no .sql files in ${migrationsDir}`);
    process.exit(1);
  }

  const client = new pg.Client({ connectionString: connectionString(rawUrl) });
  await client.connect();

  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const { rows } = await client.query('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.version));

    let count = 0;
    for (const file of files) {
      if (applied.has(file)) {
        console.log(`[migrate] skip   ${file}`);
        continue;
      }
      const sql = await readFile(join(migrationsDir, file), 'utf8');
      const started = Date.now();
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`${file}: ${err.message}`);
      }
      count += 1;
      console.log(`[migrate] apply  ${file} (${Date.now() - started} ms)`);
    }

    console.log(`[migrate] ok — ${count} applied, ${files.length - count} already present`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[migrate] FAILED:', err.message);
  process.exit(1);
});
