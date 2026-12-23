/**
 * Fake `query()` double for the Postgres layer (`src/services/neon.ts`).
 *
 * Purpose: run a Hono handler in-process with no database, and assert the SQL
 * the handler actually issued. You register a responder per SQL pattern:
 *
 *   fakeDb.on(/FROM writer_documents/, () => rows({ id: 'doc-1' }));
 *
 * What it does:
 *   - records every (text, params) pair, in order
 *   - returns the rows you hand it for the first matching registered pattern
 *   - throws on an unregistered statement, so a handler that issues SQL you did
 *     not expect fails loudly instead of silently returning nothing
 *
 * What it does NOT simulate:
 *   - SQL itself: no parsing, no type casting, no column validation. A typo in
 *     a column name passes here and fails in Postgres. Migrations plus the
 *     integration suite cover that.
 *   - constraints: no unique/foreign-key/not-null enforcement. A duplicate DOI
 *     only returns code 23505 if your responder says so.
 *   - WHERE / ORDER BY / LIMIT / OFFSET: rows come back exactly as given.
 *   - json/jsonb round-tripping, DEFAULT values, triggers, NOW().
 *   - transactions: `queryAsUser` is recorded but `set_config` is not emulated.
 *
 * When a test must prove a handler works against real SQL, use
 * `tests/integration/*` with DATABASE_URL set instead of this double.
 */

export interface QueryCall {
  text: string;
  params: unknown[];
}

export interface QueryResult {
  rows: any[];
  rowCount: number;
  command?: string;
}

type Responder = (params: unknown[]) => QueryResult | Promise<QueryResult>;

interface RegisteredResponder {
  match: RegExp;
  respond: Responder;
}

export class FakeDb {
  readonly calls: QueryCall[] = [];
  private registered: RegisteredResponder[] = [];

  /** Register a responder for statements matching `match` (later registrations win). */
  on(match: RegExp, respond: QueryResult | Responder): this {
    this.registered.push({
      match,
      respond: typeof respond === 'function' ? respond : () => respond,
    });
    return this;
  }

  /** Clear recorded calls and responders between tests. */
  reset(): void {
    this.calls.length = 0;
    this.registered.length = 0;
  }

  async query(text: string, params: unknown[] = []): Promise<QueryResult> {
    this.calls.push({ text, params });
    for (let i = this.registered.length - 1; i >= 0; i--) {
      const entry = this.registered[i];
      if (entry.match.test(text)) return entry.respond(params);
    }
    throw new Error(
      `[fake-db] no responder registered for SQL:\n${text.trim()}\n` +
        `Register one with fakeDb.on(/pattern/, rows(...)) in the test.`,
    );
  }

  /** Calls whose SQL matches `match`, in issue order. */
  callsMatching(match: RegExp): QueryCall[] {
    return this.calls.filter((call) => match.test(call.text));
  }

  /** Whether any issued statement matched, for readable assertions. */
  issued(match: RegExp): boolean {
    return this.callsMatching(match).length > 0;
  }

  lastCall(): QueryCall | undefined {
    return this.calls[this.calls.length - 1];
  }
}

/** Shared instance that the `vi.mock` factory delegates to. */
export const fakeDb = new FakeDb();

/** Build a result with the given rows. */
export function rows(...rowData: any[]): QueryResult {
  return { rows: rowData, rowCount: rowData.length, command: 'SELECT' };
}

/** Build an empty result. */
export function noRows(): QueryResult {
  return { rows: [], rowCount: 0, command: 'SELECT' };
}

/** Build an error shaped like a node-pg error, e.g. a unique violation. */
export function dbError(code: string, message = 'simulated database error'): Error {
  return Object.assign(new Error(message), { code });
}
