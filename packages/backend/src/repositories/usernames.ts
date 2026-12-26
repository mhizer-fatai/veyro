import type { DbExecutor } from "../db/types.js";
import { iso } from "./mappers.js";

// ---------------------------------------------------------------------------
// Global username registry — one namespace shared by businesses and employees
// ---------------------------------------------------------------------------

export type AccountType = "BUSINESS" | "EMPLOYEE";

export interface UsernameRecord {
  username: string;
  accountType: AccountType;
  claimedBy: string | null;
  claimedAt: string | null;
  createdAt: string;
}

interface UsernameRow {
  username: string;
  account_type: AccountType;
  claimed_by: string | null;
  claimed_at: unknown;
  created_at: unknown;
}

const USERNAME_COLUMNS = `username, account_type, claimed_by, claimed_at, created_at`;

function mapUsername(row: UsernameRow): UsernameRecord {
  return {
    username: row.username,
    accountType: row.account_type,
    claimedBy: row.claimed_by,
    claimedAt: iso(row.claimed_at),
    createdAt: iso(row.created_at) ?? "",
  };
}

/** Reserves a username. Throws a PostgreSQL unique violation when already taken. */
export async function createUsername(
  db: DbExecutor,
  input: { username: string; accountType: AccountType; claimedBy?: string | null },
): Promise<UsernameRecord> {
  const claimedBy = input.claimedBy ?? null;
  const result = await db.query<UsernameRow>(
    `INSERT INTO usernames (username, account_type, claimed_by, claimed_at)
     VALUES ($1, $2, $3, CASE WHEN $3::uuid IS NULL THEN NULL ELSE now() END)
     RETURNING ${USERNAME_COLUMNS}`,
    [input.username, input.accountType, claimedBy],
  );
  return mapUsername(result.rows[0]!);
}

export async function getUsername(db: DbExecutor, username: string): Promise<UsernameRecord | null> {
  const result = await db.query<UsernameRow>(`SELECT ${USERNAME_COLUMNS} FROM usernames WHERE username = $1`, [
    username,
  ]);
  const row = result.rows[0];
  return row ? mapUsername(row) : null;
}

/** Reads and row-locks a username for the duration of a transaction. */
export async function lockUsername(db: DbExecutor, username: string): Promise<UsernameRecord | null> {
  const result = await db.query<UsernameRow>(
    `SELECT ${USERNAME_COLUMNS} FROM usernames WHERE username = $1 FOR UPDATE`,
    [username],
  );
  const row = result.rows[0];
  return row ? mapUsername(row) : null;
}

export async function markUsernameClaimed(
  db: DbExecutor,
  username: string,
  userId: string,
): Promise<UsernameRecord | null> {
  const result = await db.query<UsernameRow>(
    `UPDATE usernames SET claimed_by = $2, claimed_at = now()
      WHERE username = $1 AND (claimed_by IS NULL OR claimed_by = $2)
      RETURNING ${USERNAME_COLUMNS}`,
    [username, userId],
  );
  const row = result.rows[0];
  return row ? mapUsername(row) : null;
}

export async function releaseUsernameClaim(db: DbExecutor, username: string): Promise<UsernameRecord | null> {
  const result = await db.query<UsernameRow>(
    `UPDATE usernames SET claimed_by = NULL, claimed_at = NULL WHERE username = $1 RETURNING ${USERNAME_COLUMNS}`,
    [username],
  );
  const row = result.rows[0];
  return row ? mapUsername(row) : null;
}

/** Renames a username (used while an employee claim is still pending). */
export async function renameUsername(
  db: DbExecutor,
  oldUsername: string,
  newUsername: string,
): Promise<UsernameRecord | null> {
  const result = await db.query<UsernameRow>(
    `UPDATE usernames SET username = $2 WHERE username = $1 RETURNING ${USERNAME_COLUMNS}`,
    [oldUsername, newUsername],
  );
  const row = result.rows[0];
  return row ? mapUsername(row) : null;
}
