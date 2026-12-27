import type { DbExecutor } from "../db/types.js";

export type VaultKind = "payroll" | "invoice";

export interface VaultRegistration {
  address: string;
  chainId: number;
  kind: VaultKind;
  ownerAddress: string;
  orgId: string | null;
  createdBlock: number;
  createdTx: string;
}

interface VaultRow {
  address: string;
  chain_id: number;
  kind: VaultKind;
  owner_address: string;
  org_id: string | null;
  created_block: string | number;
  created_tx: string;
}

const VAULT_COLUMNS = "address, chain_id, kind, owner_address, org_id, created_block, created_tx";

function mapVault(row: VaultRow): VaultRegistration {
  return {
    address: row.address,
    chainId: row.chain_id,
    kind: row.kind,
    ownerAddress: row.owner_address,
    orgId: row.org_id,
    createdBlock: Number(row.created_block),
    createdTx: row.created_tx,
  };
}

/**
 * Records a vault issued by VeyroVaults. Idempotent: an event replayed later keeps the
 * original row and fills in the org link if it was missing.
 */
export async function registerVault(
  db: DbExecutor,
  input: {
    address: string;
    chainId: number;
    kind: VaultKind;
    ownerAddress: string;
    orgId: string | null;
    createdBlock: number;
    createdTx: string;
  },
): Promise<VaultRegistration> {
  const result = await db.query<VaultRow>(
    `INSERT INTO vault_registry (address, chain_id, kind, owner_address, org_id, created_block, created_tx)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (address) DO UPDATE SET org_id = COALESCE(vault_registry.org_id, EXCLUDED.org_id)
     RETURNING ${VAULT_COLUMNS}`,
    [
      input.address.toLowerCase(),
      input.chainId,
      input.kind,
      input.ownerAddress.toLowerCase(),
      input.orgId,
      input.createdBlock,
      input.createdTx.toLowerCase(),
    ],
  );
  return mapVault(result.rows[0]!);
}

/** Every vault known on this chain, oldest first (the indexer's dynamic contract list). */
export async function listVaults(db: DbExecutor, chainId: number): Promise<VaultRegistration[]> {
  const result = await db.query<VaultRow>(
    `SELECT ${VAULT_COLUMNS} FROM vault_registry WHERE chain_id = $1 ORDER BY created_block ASC, address ASC`,
    [chainId],
  );
  return result.rows.map(mapVault);
}

/** The registered vault of one kind for a business (null until its BusinessVaultsCreated is indexed). */
export async function findVaultForOrg(
  db: DbExecutor,
  chainId: number,
  orgId: string,
  kind: VaultKind,
): Promise<VaultRegistration | null> {
  const result = await db.query<VaultRow>(
    `SELECT ${VAULT_COLUMNS} FROM vault_registry WHERE chain_id = $1 AND org_id = $2 AND kind = $3 LIMIT 1`,
    [chainId, orgId, kind],
  );
  const row = result.rows[0];
  return row ? mapVault(row) : null;
}
