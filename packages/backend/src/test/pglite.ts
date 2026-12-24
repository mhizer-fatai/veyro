import { PGlite } from "@electric-sql/pglite";
import type { Db, DbExecutor, QueryResult, Row } from "../db/types.js";
import { runMigrations } from "../db/migrate.js";

interface RawExecutor {
  query<T>(query: string, params?: unknown[]): Promise<{ rows: T[]; affectedRows?: number }>;
  exec(query: string): Promise<unknown>;
}

function wrap(raw: unknown): DbExecutor {
  const target = raw as RawExecutor;
  return {
    async query<T = Row>(text: string, params?: readonly unknown[]): Promise<QueryResult<T>> {
      const result = await target.query<T>(text, params ? [...params] : undefined);
      return {
        rows: result.rows,
        // PGlite reports affectedRows for writes; SELECTs may report 0, so prefer returned rows when present.
        rowCount: result.rows.length > 0 ? result.rows.length : (result.affectedRows ?? 0),
      };
    },
    async exec(sql: string): Promise<void> {
      await target.exec(sql);
    },
  };
}

export interface TestDb extends Db {
  /** Raw PGlite instance, for test-only assertions / resets. */
  raw: PGlite;
}

/**
 * Creates an in-memory PostgreSQL (PGlite) database and applies every SQL migration.
 * Gives integration tests the real schema, real transactions and real constraints.
 */
export async function createTestDb(): Promise<TestDb> {
  const pg = new PGlite();
  await pg.waitReady;

  const executor = wrap(pg);
  const db: TestDb = {
    raw: pg,
    query: executor.query,
    exec: executor.exec,
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      return pg.transaction(async (tx) => fn(wrap(tx)));
    },
    async close(): Promise<void> {
      await pg.close();
    },
  };

  await runMigrations(db);
  return db;
}
