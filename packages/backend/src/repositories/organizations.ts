import type { DbExecutor } from "../db/types.js";
import { iso } from "./mappers.js";

export type OrgRole = "OWNER" | "APPROVER" | "OPS_ADMIN" | "WORKER" | "VENDOR" | "AUDITOR";
export type MemberStatus = "ACTIVE" | "INVITED" | "REVOKED";

export interface OrganizationRecord {
  id: string;
  name: string;
  countryCode: string;
  kybStatus: string;
  baseCurrency: string;
  payrollVaultAddress: string | null;
  invoicePayAddress: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationWithRole extends OrganizationRecord {
  role: OrgRole;
}

export interface MemberRecord {
  orgId: string;
  userId: string;
  walletAddress: string;
  email: string | null;
  displayName: string | null;
  role: OrgRole;
  status: MemberStatus;
  invitedBy: string | null;
  createdAt: string;
}

interface OrgRow {
  id: string;
  name: string;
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

const ORG_COLUMNS = `id, name, country_code, kyb_status, base_currency, payroll_vault_address,
  invoice_pay_address, created_by, created_at, updated_at`;

export async function createOrganization(
  db: DbExecutor,
  input: { name: string; countryCode: string; createdBy: string },
): Promise<OrganizationRecord> {
  const result = await db.query<OrgRow>(
    `INSERT INTO organizations (name, country_code, created_by)
     VALUES ($1, $2, $3)
     RETURNING ${ORG_COLUMNS}`,
    [input.name, input.countryCode, input.createdBy],
  );
  return mapOrganization(result.rows[0]!);
}

export async function getOrganizationById(db: DbExecutor, orgId: string): Promise<OrganizationRecord | null> {
  const result = await db.query<OrgRow>(`SELECT ${ORG_COLUMNS} FROM organizations WHERE id = $1`, [orgId]);
  const row = result.rows[0];
  return row ? mapOrganization(row) : null;
}

export interface OrganizationPatch {
  name?: string;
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
  sets.push(`updated_at = now()`);
  values.push(orgId);

  const result = await db.query<OrgRow>(
    `UPDATE organizations SET ${sets.join(", ")} WHERE id = $${index} RETURNING ${ORG_COLUMNS}`,
    values,
  );
  const row = result.rows[0];
  return row ? mapOrganization(row) : null;
}

export async function listOrganizationsForUser(db: DbExecutor, userId: string): Promise<OrganizationWithRole[]> {
  // Active org members see their member role; approved external auditors (compliance_auditors)
  // who are not already active members also discover the organization with the AUDITOR role.
  const result = await db.query<OrgRow & { role: OrgRole }>(
    `SELECT o.id, o.name, o.country_code, o.kyb_status, o.base_currency, o.payroll_vault_address,
            o.invoice_pay_address, o.created_by, o.created_at, o.updated_at, m.role
     FROM organizations o
     JOIN org_members m ON m.org_id = o.id
     WHERE m.user_id = $1 AND m.status = 'ACTIVE'
     UNION ALL
     SELECT o.id, o.name, o.country_code, o.kyb_status, o.base_currency, o.payroll_vault_address,
            o.invoice_pay_address, o.created_by, o.created_at, o.updated_at, 'AUDITOR'::org_role AS role
     FROM organizations o
     JOIN compliance_auditors a ON a.org_id = o.id
     WHERE a.auditor_wallet = (SELECT u.wallet_address FROM users u WHERE u.id = $1)
       AND a.approved = TRUE
       AND NOT EXISTS (
         SELECT 1 FROM org_members m2
         WHERE m2.org_id = o.id AND m2.user_id = $1 AND m2.status = 'ACTIVE'
       )
     ORDER BY created_at ASC`,
    [userId],
  );
  return result.rows.map((row) => ({ ...mapOrganization(row), role: row.role }));
}

export async function getOrganizationRole(db: DbExecutor, orgId: string, userId: string): Promise<OrgRole | null> {
  const result = await db.query<{ role: OrgRole }>(
    "SELECT role FROM org_members WHERE org_id = $1 AND user_id = $2 AND status = 'ACTIVE'",
    [orgId, userId],
  );
  return result.rows[0]?.role ?? null;
}

export interface UserRecord {
  id: string;
  walletAddress: string;
  email: string | null;
  displayName: string | null;
}

export async function findUserByWallet(db: DbExecutor, walletAddress: string): Promise<UserRecord | null> {
  const result = await db.query<{ id: string; wallet_address: string; email: string | null; display_name: string | null }>(
    "SELECT id, wallet_address, email, display_name FROM users WHERE wallet_address = $1",
    [walletAddress],
  );
  const row = result.rows[0];
  return row
    ? { id: row.id, walletAddress: row.wallet_address, email: row.email, displayName: row.display_name }
    : null;
}

export async function findOrCreateUserByWallet(db: DbExecutor, walletAddress: string): Promise<UserRecord> {
  const result = await db.query<{ id: string; wallet_address: string; email: string | null; display_name: string | null }>(
    `INSERT INTO users (wallet_address) VALUES ($1)
     ON CONFLICT (wallet_address) DO UPDATE SET wallet_address = EXCLUDED.wallet_address
     RETURNING id, wallet_address, email, display_name`,
    [walletAddress],
  );
  const row = result.rows[0]!;
  return { id: row.id, walletAddress: row.wallet_address, email: row.email, displayName: row.display_name };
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

export async function addMember(
  db: DbExecutor,
  input: { orgId: string; userId: string; role: OrgRole; invitedBy: string | null; status?: MemberStatus },
): Promise<MemberRecord> {
  const result = await db.query<MemberRow>(
    `INSERT INTO org_members (org_id, user_id, role, status, invited_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING org_id, user_id, role, status, invited_by, created_at`,
    [input.orgId, input.userId, input.role, input.status ?? "ACTIVE", input.invitedBy],
  );
  const row = result.rows[0]!;
  const user = await findUserById(db, input.userId);
  return {
    orgId: row.org_id,
    userId: row.user_id,
    walletAddress: user?.walletAddress ?? "",
    email: user?.email ?? null,
    displayName: user?.displayName ?? null,
    role: row.role,
    status: row.status,
    invitedBy: row.invited_by,
    createdAt: iso(row.created_at) ?? "",
  };
}

interface MemberRow {
  org_id: string;
  user_id: string;
  role: OrgRole;
  status: MemberStatus;
  invited_by: string | null;
  created_at: unknown;
}

export async function listMembers(db: DbExecutor, orgId: string): Promise<MemberRecord[]> {
  const result = await db.query<
    MemberRow & { wallet_address: string; email: string | null; display_name: string | null }
  >(
    `SELECT m.org_id, m.user_id, m.role, m.status, m.invited_by, m.created_at,
            u.wallet_address, u.email, u.display_name
     FROM org_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.org_id = $1
     ORDER BY m.created_at ASC`,
    [orgId],
  );
  return result.rows.map((row) => ({
    orgId: row.org_id,
    userId: row.user_id,
    walletAddress: row.wallet_address,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    invitedBy: row.invited_by,
    createdAt: iso(row.created_at) ?? "",
  }));
}

export async function getMember(db: DbExecutor, orgId: string, userId: string): Promise<MemberRecord | null> {
  const result = await db.query<
    MemberRow & { wallet_address: string; email: string | null; display_name: string | null }
  >(
    `SELECT m.org_id, m.user_id, m.role, m.status, m.invited_by, m.created_at,
            u.wallet_address, u.email, u.display_name
     FROM org_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.org_id = $1 AND m.user_id = $2`,
    [orgId, userId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    orgId: row.org_id,
    userId: row.user_id,
    walletAddress: row.wallet_address,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    invitedBy: row.invited_by,
    createdAt: iso(row.created_at) ?? "",
  };
}

export async function updateMember(
  db: DbExecutor,
  orgId: string,
  userId: string,
  patch: { role?: OrgRole; status?: MemberStatus },
): Promise<MemberRecord | null> {
  const sets: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  if (patch.role !== undefined) {
    sets.push(`role = $${index}`);
    values.push(patch.role);
    index += 1;
  }
  if (patch.status !== undefined) {
    sets.push(`status = $${index}`);
    values.push(patch.status);
    index += 1;
  }
  if (sets.length === 0) return getMember(db, orgId, userId);
  values.push(orgId, userId);
  const result = await db.query(
    `UPDATE org_members SET ${sets.join(", ")} WHERE org_id = $${index} AND user_id = $${index + 1}`,
    values,
  );
  if (result.rowCount === 0) return null;
  return getMember(db, orgId, userId);
}

export async function countActiveOwners(db: DbExecutor, orgId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM org_members WHERE org_id = $1 AND role = 'OWNER' AND status = 'ACTIVE'",
    [orgId],
  );
  return Number(result.rows[0]?.count ?? "0");
}

export async function findOrganizationByContractAddress(
  db: DbExecutor,
  address: string,
): Promise<{ id: string; name: string } | null> {
  const result = await db.query<{ id: string; name: string }>(
    `SELECT id, name FROM organizations
     WHERE lower(payroll_vault_address) = $1 OR lower(invoice_pay_address) = $1
     LIMIT 1`,
    [address.toLowerCase()],
  );
  return result.rows[0] ?? null;
}

/** Row-locks the user row for the duration of a transaction (used to serialise relayer drips per wallet). */
export async function lockUserRow(db: DbExecutor, userId: string): Promise<void> {
  await db.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
}
