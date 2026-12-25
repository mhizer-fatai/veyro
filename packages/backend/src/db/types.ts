/** Row shape returned by PostgreSQL drivers (pg / PGlite). */
export type Row = Record<string, unknown>;

export interface QueryResult<T = Row> {
  rows: T[];
  rowCount: number;
}

/** Minimal query executor: satisfied by a pool, a transaction client, or the test PGlite wrapper. */
export interface DbExecutor {
  query<T = Row>(text: string, params?: readonly unknown[]): Promise<QueryResult<T>>;
  /** Executes a multi-statement SQL script (migrations only — never user input). */
  exec(sql: string): Promise<void>;
}

/** Full database handle used by services, the migration runner and tests. */
export interface Db extends DbExecutor {
  /** Runs `fn` inside a transaction on a dedicated connection; rolls back on error. */
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
