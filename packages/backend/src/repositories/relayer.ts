import type { DbExecutor } from "../db/types.js";
import { iso, numericString } from "./mappers.js";

export type RelayerTxStatus = "PENDING" | "SENT" | "FAILED";

export interface GasDripRecord {
  id: string;
  walletAddress: string;
  amountWei: string;
  txHash: string | null;
  status: RelayerTxStatus;
  reason: string;
  createdAt: string;
}

interface GasDripRow {
  id: string;
  wallet_address: string;
  amount_wei: string;
  tx_hash: string | null;
  status: RelayerTxStatus;
  reason: string;
  created_at: unknown;
}

function mapDrip(row: GasDripRow): GasDripRecord {
  return {
    id: row.id,
    walletAddress: row.wallet_address,
    amountWei: numericString(row.amount_wei),
    txHash: row.tx_hash,
    status: row.status,
    reason: row.reason,
    createdAt: iso(row.created_at) ?? "",
  };
}

/** Most recent drip that was sent or is still pending for this wallet (failed drips do not count). */
export async function getLastActiveDrip(db: DbExecutor, walletAddress: string): Promise<GasDripRecord | null> {
  const result = await db.query<GasDripRow>(
    `SELECT id, wallet_address, amount_wei, tx_hash, status, reason, created_at
     FROM gas_drips
     WHERE wallet_address = $1 AND status IN ('SENT', 'PENDING')
     ORDER BY created_at DESC LIMIT 1`,
    [walletAddress],
  );
  const row = result.rows[0];
  return row ? mapDrip(row) : null;
}

export async function getLastDrip(db: DbExecutor, walletAddress: string): Promise<GasDripRecord | null> {
  const result = await db.query<GasDripRow>(
    `SELECT id, wallet_address, amount_wei, tx_hash, status, reason, created_at
     FROM gas_drips WHERE wallet_address = $1 ORDER BY created_at DESC LIMIT 1`,
    [walletAddress],
  );
  const row = result.rows[0];
  return row ? mapDrip(row) : null;
}

/** Total wei committed (SENT or PENDING) since `since` — used for the daily budget cap. */
export async function sumDripsSince(db: DbExecutor, since: Date): Promise<string> {
  const result = await db.query<{ total: string }>(
    `SELECT COALESCE(sum(amount_wei), 0)::text AS total
     FROM gas_drips WHERE created_at >= $1 AND status IN ('SENT', 'PENDING')`,
    [since],
  );
  return numericString(result.rows[0]?.total ?? "0");
}

export async function insertDrip(
  db: DbExecutor,
  input: { walletAddress: string; amountWei: string; reason: string; ipHash?: string | null },
): Promise<GasDripRecord> {
  const result = await db.query<GasDripRow>(
    `INSERT INTO gas_drips (wallet_address, amount_wei, reason, ip_hash)
     VALUES ($1, $2, $3, $4)
     RETURNING id, wallet_address, amount_wei, tx_hash, status, reason, created_at`,
    [input.walletAddress, input.amountWei, input.reason, input.ipHash ?? null],
  );
  return mapDrip(result.rows[0]!);
}

export async function updateDrip(
  db: DbExecutor,
  id: string,
  patch: { status: RelayerTxStatus; txHash?: string | null; reason?: string },
): Promise<GasDripRecord | null> {
  const result = await db.query<GasDripRow>(
    `UPDATE gas_drips
     SET status = $2, tx_hash = COALESCE($3, tx_hash), reason = COALESCE($4, reason)
     WHERE id = $1
     RETURNING id, wallet_address, amount_wei, tx_hash, status, reason, created_at`,
    [id, patch.status, patch.txHash ?? null, patch.reason ?? null],
  );
  const row = result.rows[0];
  return row ? mapDrip(row) : null;
}
