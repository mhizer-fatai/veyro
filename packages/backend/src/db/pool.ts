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
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

/** Application-wide database handle. */
export const appDb = createPgDb(pool);
