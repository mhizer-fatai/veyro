import type { DbExecutor } from "../db/types.js";

export interface IndexedEventInput {
  chainId: number;
  blockNumber: number;
  txHash: string;
  logIndex: number;
  contractAddress: string;
  eventName: string;
  payload: Record<string, unknown>;
}

/**
 * Inserts an indexed event idempotently.
 * Returns true when the row is new (and side effects should be applied).
 */
export async function insertIndexedEvent(db: DbExecutor, input: IndexedEventInput): Promise<boolean> {
  const result = await db.query(
    `INSERT INTO indexed_events
       (chain_id, block_number, tx_hash, log_index, contract_address, event_name, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
     ON CONFLICT (chain_id, tx_hash, log_index) DO NOTHING
     RETURNING id`,
    [
      input.chainId,
      input.blockNumber,
      input.txHash,
      input.logIndex,
      input.contractAddress.toLowerCase(),
      input.eventName,
      JSON.stringify(input.payload),
    ],
  );
  return result.rowCount > 0;
}

/**
 * Block numbers where the indexer has seen events of a contract, oldest first.
 * The web app uses them as hints: when a public RPC has pruned old logs, these are the only old
 * blocks worth asking for instead of searching a whole range.
 */
export async function listEventBlocks(
  db: DbExecutor,
  chainId: number,
  contractAddress: string,
  limit = 500,
): Promise<number[]> {
  const result = await db.query<{ block_number: string | number }>(
    `SELECT DISTINCT block_number FROM indexed_events
      WHERE chain_id = $1 AND lower(contract_address) = lower($2)
      ORDER BY block_number ASC
      LIMIT $3`,
    [chainId, contractAddress, limit],
  );
  return result.rows.map((row) => Number(row.block_number));
}

export async function getCursor(db: DbExecutor, chainId: number, contractKey: string): Promise<number> {
  const result = await db.query<{ last_block: string | number }>(
    "SELECT last_block FROM indexer_cursor WHERE chain_id = $1 AND contract_key = $2",
    [chainId, contractKey],
  );
  const value = result.rows[0]?.last_block;
  return value === undefined ? 0 : Number(value);
}

export async function setCursor(
  db: DbExecutor,
  chainId: number,
  contractKey: string,
  lastBlock: number,
): Promise<void> {
  await db.query(
    `INSERT INTO indexer_cursor (chain_id, contract_key, last_block, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (chain_id, contract_key) DO UPDATE SET last_block = EXCLUDED.last_block, updated_at = now()`,
    [chainId, contractKey, lastBlock],
  );
}

export interface IndexedEventRecord {
  id: string;
  chainId: number;
  blockNumber: number;
  txHash: string;
  logIndex: number;
  contractAddress: string;
  eventName: string;
  payload: Record<string, unknown>;
  processedAt: string;
}
