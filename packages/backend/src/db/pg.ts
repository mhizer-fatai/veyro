import pg from "pg";
import type { Db, DbExecutor, QueryResult, Row } from "./types.js";

interface Queryable {
  query(text: string, params?: unknown[]): Promise<pg.QueryResult>;
}

function wrapExecutor(queryable: Queryable): DbExecutor {
  return {
    async query<T = Row>(text: string, params?: readonly unknown[]): Promise<QueryResult<T>> {
      const result = await queryable.query(text, params as unknown[] | undefined);
      return { rows: result.rows as T[], rowCount: result.rowCount ?? 0 };
    },

    async exec(sql: string): Promise<void> {
      await queryable.query(sql);
    },
  };
}

/** Wraps a `pg.Pool` in the driver-agnostic `Db` interface. */
export function createPgDb(pool: pg.Pool): Db {
  const executor = wrapExecutor(pool);
  return {
    query: executor.query,
    exec: executor.exec,

    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(wrapExecutor(client));
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    async close(): Promise<void> {
      await pool.end();
    },
  };
}
