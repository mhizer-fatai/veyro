/**
 * Minimal SQL migration runner.
 *
 * Applies every `migrations/*.sql` file exactly once, in filename order, inside a
 * transaction, and records it in `schema_migrations`.
 *
 * Usage: npm run migrate
 */
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(__dirname, "..", "..", "migrations");

export async function runMigrations(db: Db): Promise<string[]> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];

  for (const file of files) {
    const already = await db.query("SELECT 1 FROM schema_migrations WHERE filename = $1", [file]);
    if (already.rowCount > 0) continue;

    const sql = await readFile(join(migrationsDir, file), "utf8");
    try {
      await db.transaction(async (tx) => {
        await tx.exec(sql);
        await tx.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
      });
      applied.push(file);
    } catch (err) {
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
  }

  return applied;
}

// Direct execution: `tsx src/db/migrate.ts`
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const { appDb } = await import("./pool.js");
  runMigrations(appDb)
    .then(async (applied) => {
      console.log(applied.length ? `Applied: ${applied.join(", ")}` : "No pending migrations.");
      await appDb.close();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
