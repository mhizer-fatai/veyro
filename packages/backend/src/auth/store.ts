import { randomUUID } from "node:crypto";
import { appDb } from "../db/pool.js";
import type { DbExecutor } from "../db/types.js";

export interface UserRecord {
  id: string;
  walletAddress: string;
  email: string | null;
  displayName: string | null;
}

export interface StoredNonce {
  nonce: string;
  walletAddress: string;
  expiresAt: Date;
  consumedAt: Date | null;
}

/**
 * Persistence abstraction for auth so routes can be tested without a live database.
 */
export interface AuthStore {
  saveNonce(input: { nonce: string; walletAddress: string; expiresAt: Date }): Promise<void>;
  getNonce(nonce: string): Promise<StoredNonce | null>;
  /** Atomically marks the nonce consumed. Returns false if it was already consumed. */
  consumeNonce(nonce: string): Promise<boolean>;
  findOrCreateUser(walletAddress: string): Promise<UserRecord>;
}

// ---------------------------------------------------------------------------
// In-memory implementation (tests)
// ---------------------------------------------------------------------------

export class MemoryAuthStore implements AuthStore {
  private readonly nonces = new Map<string, StoredNonce>();
  private readonly users = new Map<string, UserRecord>();

  async saveNonce(input: { nonce: string; walletAddress: string; expiresAt: Date }): Promise<void> {
    this.nonces.set(input.nonce, { ...input, consumedAt: null });
  }

  async getNonce(nonce: string): Promise<StoredNonce | null> {
    const record = this.nonces.get(nonce);
    return record ? { ...record } : null;
  }

  async consumeNonce(nonce: string): Promise<boolean> {
    const record = this.nonces.get(nonce);
    if (!record || record.consumedAt) return false;
    record.consumedAt = new Date();
    return true;
  }

  async findOrCreateUser(walletAddress: string): Promise<UserRecord> {
    const existing = this.users.get(walletAddress);
    if (existing) return existing;
    const created: UserRecord = {
      id: randomUUID(),
      walletAddress,
      email: null,
      displayName: null,
    };
    this.users.set(walletAddress, created);
    return created;
  }
}

// ---------------------------------------------------------------------------
// PostgreSQL implementation (production / Neon)
// ---------------------------------------------------------------------------

interface UserRow {
  id: string;
  wallet_address: string;
  email: string | null;
  display_name: string | null;
}

export class PgAuthStore implements AuthStore {
  constructor(private readonly db: DbExecutor = appDb) {}

  async saveNonce(input: { nonce: string; walletAddress: string; expiresAt: Date }): Promise<void> {
    await this.db.query(
      "INSERT INTO auth_nonces (nonce, wallet_address, expires_at) VALUES ($1, $2, $3)",
      [input.nonce, input.walletAddress, input.expiresAt],
    );
  }

  async getNonce(nonce: string): Promise<StoredNonce | null> {
    const result = await this.db.query<{
      nonce: string;
      wallet_address: string;
      expires_at: Date;
      consumed_at: Date | null;
    }>("SELECT nonce, wallet_address, expires_at, consumed_at FROM auth_nonces WHERE nonce = $1", [nonce]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      nonce: row.nonce,
      walletAddress: row.wallet_address,
      expiresAt: row.expires_at,
      consumedAt: row.consumed_at,
    };
  }

  async consumeNonce(nonce: string): Promise<boolean> {
    const result = await this.db.query(
      "UPDATE auth_nonces SET consumed_at = now() WHERE nonce = $1 AND consumed_at IS NULL RETURNING nonce",
      [nonce],
    );
    return result.rowCount > 0;
  }

  async findOrCreateUser(walletAddress: string): Promise<UserRecord> {
    const result = await this.db.query<UserRow>(
      `INSERT INTO users (wallet_address) VALUES ($1)
       ON CONFLICT (wallet_address) DO UPDATE SET wallet_address = EXCLUDED.wallet_address
       RETURNING id, wallet_address, email, display_name`,
      [walletAddress],
    );
    const row = result.rows[0]!;
    return {
      id: row.id,
      walletAddress: row.wallet_address,
      email: row.email,
      displayName: row.display_name,
    };
  }
}
