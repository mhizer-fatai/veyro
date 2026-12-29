import pg from "pg";
import { env } from "../config/env.js";
import { createPgDb } from "./pg.js";

const { Pool } = pg;

/**
 * Shared PostgreSQL connection pool (Neon).
 * Lazy: no connection is opened until the first query.
 */
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  // Close idle connections before a hosted Postgres does, and allow a slow cold start
  // (serverless Postgres resumes in a few seconds, sometimes more under a burst of requests).
  idleTimeoutMillis: 30_000,
  // Fail in time to tell the client what happened: a connection that cannot be opened within
  // this window is reported as an error well before the browser gives up waiting.
  connectionTimeoutMillis: 15_000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10_000,
});

// Neon (and other hosted Postgres) resets idle connections now and then. pg-pool re-emits the
// socket error of an idle client as an `error` event on the pool; without a listener Node treats
// it as uncaught and exits the process. Log it instead — the pool opens a fresh connection on
// the next query.
pool.on("error", (err) => {
  console.error(`[db] idle connection error (ignored, the pool reconnects): ${err.message}`);
});

/** Application-wide database handle. */
export const appDb = createPgDb(pool);
