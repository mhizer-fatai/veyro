import type { DbExecutor } from "../db/types.js";
import { iso } from "./mappers.js";

// ---------------------------------------------------------------------------
// Business organizations (one owner wallet per workspace)
// ---------------------------------------------------------------------------

export interface OrganizationRecord {
  id: string;
  name: string;
  username: string;
  countryCode: string;
  kybStatus: string;
  baseCurrency: string;
  payrollVaultAddress: string | null;
  invoicePayAddress: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

interface OrgRow {
  id: string;
  name: string;
  username: string;
  country_code: string;
  kyb_status: string;
  base_currency: string;
  payroll_vault_address: string | null;
  invoice_pay_address: string | null;
  created_by: string | null;
  created_at: unknown;
  updated_at: unknown;
}

export function mapOrganization(row: OrgRow): OrganizationRecord {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    countryCode: row.country_code.trim(),
    kybStatus: row.kyb_status,
    baseCurrency: row.base_currency,
    payrollVaultAddress: row.payroll_vault_address,
    invoicePayAddress: row.invoice_pay_address,
    createdBy: row.created_by,
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}

const ORG_COLUMNS = `id, name, username, country_code, kyb_status, base_currency, payroll_vault_address,
  invoice_pay_address, created_by, created_at, updated_at`;

export async function createOrganization(
  db: DbExecutor,
  input: { name: string; username: string; countryCode: string; baseCurrency?: string; createdBy: string },
): Promise<OrganizationRecord> {
  const result = await db.query<OrgRow>(
    `INSERT INTO organizations (name, username, country_code, base_currency, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${ORG_COLUMNS}`,
    [input.name, input.username, input.countryCode, input.baseCurrency ?? "USDC", input.createdBy],
  );
  return mapOrganization(result.rows[0]!);
}

export async function getOrganizationById(db: DbExecutor, orgId: string): Promise<OrganizationRecord | null> {
  const result = await db.query<OrgRow>(`SELECT ${ORG_COLUMNS} FROM organizations WHERE id = $1`, [orgId]);
  const row = result.rows[0];
  return row ? mapOrganization(row) : null;
}

export async function findOrganizationByUsername(db: DbExecutor, username: string): Promise<OrganizationRecord | null> {
  const result = await db.query<OrgRow>(`SELECT ${ORG_COLUMNS} FROM organizations WHERE username = $1`, [username]);
  const row = result.rows[0];
  return row ? mapOrganization(row) : null;
}

/** The business workspace created by the wallet at `walletAddress` (the owner of its VeyroVaults pair). */
export async function findOrganizationByCreatorWallet(
  db: DbExecutor,
  walletAddress: string,
): Promise<OrganizationRecord | null> {
  const result = await db.query<OrgRow>(
    `SELECT ${ORG_COLUMNS.split(",").map((column) => `o.${column.trim()}`).join(", ")}
       FROM organizations o
       JOIN users u ON u.id = o.created_by
      WHERE u.wallet_address = $1
      ORDER BY o.created_at ASC
      LIMIT 1`,
    [walletAddress.toLowerCase()],
  );
  const row = result.rows[0];
  return row ? mapOrganization(row) : null;
}

export interface OrganizationPatch {
  name?: string;
  username?: string;
  countryCode?: string;
  kybStatus?: string;
  baseCurrency?: string;
  payrollVaultAddress?: string | null;
  invoicePayAddress?: string | null;
}

export async function updateOrganization(
  db: DbExecutor,
  orgId: string,
  patch: OrganizationPatch,
): Promise<OrganizationRecord | null> {
  const columns: Record<string, unknown> = {};
  if (patch.name !== undefined) columns.name = patch.name;
  if (patch.username !== undefined) columns.username = patch.username;
  if (patch.countryCode !== undefined) columns.country_code = patch.countryCode;
  if (patch.kybStatus !== undefined) columns.kyb_status = patch.kybStatus;
  if (patch.baseCurrency !== undefined) columns.base_currency = patch.baseCurrency;
  if (patch.payrollVaultAddress !== undefined) columns.payroll_vault_address = patch.payrollVaultAddress;
  if (patch.invoicePayAddress !== undefined) columns.invoice_pay_address = patch.invoicePayAddress;

  const sets: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  for (const [column, value] of Object.entries(columns)) {
    sets.push(`${column} = $${index}`);
    values.push(value);
    index += 1;
  }
  if (sets.length === 0) return getOrganizationById(db, orgId);
  sets.push(`updated_at = now()`);
  values.push(orgId);

  const result = await db.query<OrgRow>(
    `UPDATE organizations SET ${sets.join(", ")} WHERE id = $${index} RETURNING ${ORG_COLUMNS}`,
    values,
  );
  const row = result.rows[0];
  if (!row) return null;

  // Keep the supplier display name in sync when the business renames itself.
  if (patch.name !== undefined) {
    await db.query(`UPDATE vendors SET legal_name = $1, updated_at = now() WHERE supplier_org_id = $2`, [
      patch.name,
      orgId,
    ]);
  }
  return mapOrganization(row);
}

/** Every business workspace owned by this wallet (created_by). */
export async function listOrganizationsByOwner(db: DbExecutor, userId: string): Promise<OrganizationRecord[]> {
  const result = await db.query<OrgRow>(
    `SELECT ${ORG_COLUMNS} FROM organizations WHERE created_by = $1 ORDER BY created_at ASC`,
    [userId],
  );
  return result.rows.map(mapOrganization);
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export interface UserRecord {
  id: string;
  walletAddress: string;
  email: string | null;
  displayName: string | null;
}

export async function findUserById(db: DbExecutor, userId: string): Promise<UserRecord | null> {
  const result = await db.query<{ id: string; wallet_address: string; email: string | null; display_name: string | null }>(
    "SELECT id, wallet_address, email, display_name FROM users WHERE id = $1",
    [userId],
  );
  const row = result.rows[0];
  return row
    ? { id: row.id, walletAddress: row.wallet_address, email: row.email, displayName: row.display_name }
    : null;
}

/** Row-locks the user row for the duration of a transaction (used to serialise relayer drips per wallet). */
export async function lockUserRow(db: DbExecutor, userId: string): Promise<void> {
  await db.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
}
