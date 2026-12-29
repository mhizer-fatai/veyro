import type { DbExecutor } from "../db/types.js";
import { iso } from "./mappers.js";

// ---------------------------------------------------------------------------
// Employees directory (off-chain PII — never written on-chain)
// Added by @username; wallet binds when the employee claims the username.
// ---------------------------------------------------------------------------

export type ClaimStatus = "PENDING_CLAIM" | "CLAIMED";

export interface EmployeeRecord {
  id: string;
  orgId: string;
  username: string;
  userId: string | null;
  walletAddress: string | null;
  claimStatus: ClaimStatus;
  fullName: string;
  email: string | null;
  countryCode: string;
  taxId: string | null;
  department: string | null;
  taxTemplateCode: string;
  taxBps: number;
  status: string;
  claimedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface EmployeeRow {
  id: string;
  org_id: string;
  username: string;
  user_id: string | null;
  wallet_address: string | null;
  full_name: string;
  email: string | null;
  country_code: string;
  tax_id: string | null;
  department: string | null;
  tax_template_code: string;
  tax_bps: number;
  status: string;
  claimed_at: unknown;
  created_at: unknown;
  updated_at: unknown;
}

const EMPLOYEE_COLUMNS = `id, org_id, username, user_id, wallet_address, full_name, email, country_code,
  tax_id, department, tax_template_code, tax_bps, status, claimed_at, created_at, updated_at`;

function mapEmployee(row: EmployeeRow): EmployeeRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    username: row.username,
    userId: row.user_id,
    walletAddress: row.wallet_address,
    claimStatus: row.user_id ? "CLAIMED" : "PENDING_CLAIM",
    fullName: row.full_name,
    email: row.email,
    countryCode: row.country_code.trim(),
    taxId: row.tax_id,
    department: row.department,
    taxTemplateCode: row.tax_template_code,
    taxBps: row.tax_bps,
    status: row.status,
    claimedAt: iso(row.claimed_at),
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}

export interface CreateEmployeeInput {
  orgId: string;
  username: string;
  fullName: string;
  email?: string | null;
  countryCode: string;
  taxId?: string | null;
  department?: string | null;
  taxTemplateCode: string;
  taxBps: number;
}

export async function createEmployee(db: DbExecutor, input: CreateEmployeeInput): Promise<EmployeeRecord> {
  const result = await db.query<EmployeeRow>(
    `INSERT INTO employees
       (org_id, username, full_name, email, country_code, tax_id, department, tax_template_code, tax_bps)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING ${EMPLOYEE_COLUMNS}`,
    [
      input.orgId,
      input.username,
      input.fullName,
      input.email ?? null,
      input.countryCode,
      input.taxId ?? null,
      input.department ?? null,
      input.taxTemplateCode,
      input.taxBps,
    ],
  );
  return mapEmployee(result.rows[0]!);
}

export async function getEmployee(db: DbExecutor, orgId: string, employeeId: string): Promise<EmployeeRecord | null> {
  const result = await db.query<EmployeeRow>(
    `SELECT ${EMPLOYEE_COLUMNS} FROM employees WHERE org_id = $1 AND id = $2`,
    [orgId, employeeId],
  );
  const row = result.rows[0];
  return row ? mapEmployee(row) : null;
}

export async function getEmployeeByUsername(db: DbExecutor, username: string): Promise<EmployeeRecord | null> {
  const result = await db.query<EmployeeRow>(`SELECT ${EMPLOYEE_COLUMNS} FROM employees WHERE username = $1`, [
    username,
  ]);
  const row = result.rows[0];
  return row ? mapEmployee(row) : null;
}

export interface EmployeePatch {
  username?: string;
  fullName?: string;
  email?: string | null;
  countryCode?: string;
  taxId?: string | null;
  department?: string | null;
  taxTemplateCode?: string;
  taxBps?: number;
  status?: string;
}

export async function updateEmployee(
  db: DbExecutor,
  orgId: string,
  employeeId: string,
  patch: EmployeePatch,
): Promise<EmployeeRecord | null> {
  const columns: Record<string, unknown> = {};
  if (patch.username !== undefined) columns.username = patch.username;
  if (patch.fullName !== undefined) columns.full_name = patch.fullName;
  if (patch.email !== undefined) columns.email = patch.email;
  if (patch.countryCode !== undefined) columns.country_code = patch.countryCode;
  if (patch.taxId !== undefined) columns.tax_id = patch.taxId;
  if (patch.department !== undefined) columns.department = patch.department;
  if (patch.taxTemplateCode !== undefined) columns.tax_template_code = patch.taxTemplateCode;
  if (patch.taxBps !== undefined) columns.tax_bps = patch.taxBps;
  if (patch.status !== undefined) columns.status = patch.status;

  const sets: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  for (const [column, value] of Object.entries(columns)) {
    sets.push(`${column} = $${index}`);
    values.push(value);
    index += 1;
  }
  if (sets.length === 0) return getEmployee(db, orgId, employeeId);
  sets.push(`updated_at = now()`);
  values.push(orgId, employeeId);

  const result = await db.query<EmployeeRow>(
    `UPDATE employees SET ${sets.join(", ")} WHERE org_id = $${index} AND id = $${index + 1} RETURNING ${EMPLOYEE_COLUMNS}`,
    values,
  );
  const row = result.rows[0];
  return row ? mapEmployee(row) : null;
}

/** Binds the claiming wallet to a pending employee record. */
export async function bindEmployeeClaim(
  db: DbExecutor,
  employeeId: string,
  userId: string,
  walletAddress: string,
): Promise<EmployeeRecord | null> {
  const result = await db.query<EmployeeRow>(
    `UPDATE employees
        SET user_id = $2, wallet_address = $3, claimed_at = now(), updated_at = now()
      WHERE id = $1
      RETURNING ${EMPLOYEE_COLUMNS}`,
    [employeeId, userId, walletAddress],
  );
  const row = result.rows[0];
  return row ? mapEmployee(row) : null;
}

/** Clears the claimant's wallet, returning the employee record to PENDING_CLAIM. */
export async function releaseEmployeeClaim(
  db: DbExecutor,
  orgId: string,
  employeeId: string,
): Promise<EmployeeRecord | null> {
  const result = await db.query<EmployeeRow>(
    `UPDATE employees
        SET user_id = NULL, wallet_address = NULL, claimed_at = NULL, updated_at = now()
      WHERE org_id = $1 AND id = $2
      RETURNING ${EMPLOYEE_COLUMNS}`,
    [orgId, employeeId],
  );
  const row = result.rows[0];
  return row ? mapEmployee(row) : null;
}

export async function listEmployees(
  db: DbExecutor,
  orgId: string,
  filters: { status?: string; search?: string; limit: number; offset: number },
): Promise<{ items: EmployeeRecord[]; total: number }> {
  const where = ["org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
  if (filters.status) {
    where.push(`status = $${index}`);
    values.push(filters.status);
    index += 1;
  }
  if (filters.search) {
    where.push(
      `(username ILIKE $${index} OR full_name ILIKE $${index} OR coalesce(wallet_address, '') ILIKE $${index} OR coalesce(email, '') ILIKE $${index})`,
    );
    values.push(`%${filters.search}%`);
    index += 1;
  }
  const totalResult = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM employees WHERE ${where.join(" AND ")}`,
    values,
  );
  const result = await db.query<EmployeeRow>(
    `SELECT ${EMPLOYEE_COLUMNS} FROM employees WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC, id DESC LIMIT $${index} OFFSET $${index + 1}`,
    [...values, filters.limit, filters.offset],
  );
  return { total: Number(totalResult.rows[0]?.count ?? "0"), items: result.rows.map(mapEmployee) };
}

export interface EmployeeProfileRecord {
  employeeId: string;
  orgId: string;
  orgName: string;
  username: string;
  fullName: string;
  status: string;
  claimedAt: string | null;
  /** The employer's own payroll vault, so the employee's app knows which contract holds their payslips. */
  payrollVaultAddress: string | null;
  /** Creation block of that vault (from the VeyroVaults registry); no payslip events can exist before it. */
  payrollVaultCreatedBlock: number | null;
}

/** Linked employments for the authenticated wallet (Employee portal identity). */
export async function listEmployeeProfilesByUser(
  db: DbExecutor,
  userId: string,
): Promise<EmployeeProfileRecord[]> {
  const result = await db.query<{
    employee_id: string;
    org_id: string;
    org_name: string;
    username: string;
    full_name: string;
    status: string;
    claimed_at: unknown;
    payroll_vault_address: string | null;
    payroll_vault_created_block: string | number | null;
  }>(
    `SELECT e.id AS employee_id, e.org_id, o.name AS org_name, e.username, e.full_name, e.status, e.claimed_at,
            o.payroll_vault_address AS payroll_vault_address, pv.created_block AS payroll_vault_created_block
       FROM employees e
       JOIN organizations o ON o.id = e.org_id
       LEFT JOIN vault_registry pv ON pv.address = lower(o.payroll_vault_address) AND pv.kind = 'payroll'
      WHERE e.user_id = $1
      ORDER BY e.claimed_at DESC NULLS LAST, e.created_at DESC`,
    [userId],
  );
  return result.rows.map((row) => ({
    employeeId: row.employee_id,
    orgId: row.org_id,
    orgName: row.org_name,
    username: row.username,
    fullName: row.full_name,
    status: row.status,
    claimedAt: iso(row.claimed_at),
    payrollVaultAddress: row.payroll_vault_address,
    payrollVaultCreatedBlock: row.payroll_vault_created_block == null ? null : Number(row.payroll_vault_created_block),
  }));
}

// ---------------------------------------------------------------------------
// Vendors (suppliers) — references to other Veyro Business accounts
// ---------------------------------------------------------------------------

export interface VendorRecord {
  id: string;
  orgId: string;
  supplierOrgId: string | null;
  businessUsername: string | null;
  legalName: string;
  walletAddress: string | null;
  countryCode: string;
  taxId: string | null;
  whtBps: number;
  paymentTermsDays: number;
  contactEmail: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

interface VendorRow {
  id: string;
  org_id: string;
  supplier_org_id: string | null;
  business_username: string | null;
  legal_name: string;
  wallet_address: string | null;
  country_code: string;
  tax_id: string | null;
  wht_bps: number;
  payment_terms_days: number;
  contact_email: string | null;
  status: string;
  created_at: unknown;
  updated_at: unknown;
}

const VENDOR_FROM = `FROM vendors v LEFT JOIN organizations sup ON sup.id = v.supplier_org_id`;

const VENDOR_SELECT = `SELECT v.id, v.org_id, v.supplier_org_id, sup.username AS business_username, v.legal_name,
  v.wallet_address, v.country_code, v.tax_id, v.wht_bps, v.payment_terms_days, v.contact_email, v.status,
  v.created_at, v.updated_at ${VENDOR_FROM}`;

function mapVendor(row: VendorRow): VendorRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    supplierOrgId: row.supplier_org_id,
    businessUsername: row.business_username,
    legalName: row.legal_name,
    walletAddress: row.wallet_address,
    countryCode: row.country_code.trim(),
    taxId: row.tax_id,
    whtBps: row.wht_bps,
    paymentTermsDays: row.payment_terms_days,
    contactEmail: row.contact_email,
    status: row.status,
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}

export interface CreateVendorInput {
  orgId: string;
  supplierOrgId: string;
  legalName: string;
  walletAddress?: string | null;
  countryCode: string;
  whtBps: number;
  paymentTermsDays: number;
  contactEmail?: string | null;
}

export async function createVendor(db: DbExecutor, input: CreateVendorInput): Promise<VendorRecord> {
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO vendors
       (org_id, supplier_org_id, legal_name, wallet_address, country_code, wht_bps, payment_terms_days, contact_email)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      input.orgId,
      input.supplierOrgId,
      input.legalName,
      input.walletAddress ?? null,
      input.countryCode,
      input.whtBps,
      input.paymentTermsDays,
      input.contactEmail ?? null,
    ],
  );
  return (await getVendor(db, input.orgId, inserted.rows[0]!.id))!;
}

export async function getVendor(db: DbExecutor, orgId: string, vendorId: string): Promise<VendorRecord | null> {
  const result = await db.query<VendorRow>(`${VENDOR_SELECT} WHERE v.org_id = $1 AND v.id = $2`, [orgId, vendorId]);
  const row = result.rows[0];
  return row ? mapVendor(row) : null;
}

export async function getVendorBySupplierOrg(
  db: DbExecutor,
  orgId: string,
  supplierOrgId: string,
): Promise<VendorRecord | null> {
  const result = await db.query<VendorRow>(
    `${VENDOR_SELECT} WHERE v.org_id = $1 AND v.supplier_org_id = $2 LIMIT 1`,
    [orgId, supplierOrgId],
  );
  const row = result.rows[0];
  return row ? mapVendor(row) : null;
}

export interface VendorPatch {
  whtBps?: number;
  paymentTermsDays?: number;
  contactEmail?: string | null;
  status?: string;
}

export async function updateVendor(
  db: DbExecutor,
  orgId: string,
  vendorId: string,
  patch: VendorPatch,
): Promise<VendorRecord | null> {
  const columns: Record<string, unknown> = {};
  if (patch.whtBps !== undefined) columns.wht_bps = patch.whtBps;
  if (patch.paymentTermsDays !== undefined) columns.payment_terms_days = patch.paymentTermsDays;
  if (patch.contactEmail !== undefined) columns.contact_email = patch.contactEmail;
  if (patch.status !== undefined) columns.status = patch.status;

  const sets: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  for (const [column, value] of Object.entries(columns)) {
    sets.push(`${column} = $${index}`);
    values.push(value);
    index += 1;
  }
  if (sets.length === 0) return getVendor(db, orgId, vendorId);
  sets.push(`updated_at = now()`);
  values.push(orgId, vendorId);

  const result = await db.query<{ id: string }>(
    `UPDATE vendors v SET ${sets.join(", ")} WHERE v.org_id = $${index} AND v.id = $${index + 1} RETURNING v.id`,
    values,
  );
  if (result.rowCount === 0) return null;
  return getVendor(db, orgId, vendorId);
}

export async function listVendors(
  db: DbExecutor,
  orgId: string,
  filters: { status?: string; search?: string; limit: number; offset: number },
): Promise<{ items: VendorRecord[]; total: number }> {
  const where = ["v.org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
  if (filters.status) {
    where.push(`v.status = $${index}`);
    values.push(filters.status);
    index += 1;
  }
  if (filters.search) {
    where.push(
      `(v.legal_name ILIKE $${index} OR coalesce(v.wallet_address, '') ILIKE $${index} OR coalesce(sup.username, '') ILIKE $${index} OR coalesce(v.tax_id, '') ILIKE $${index})`,
    );
    values.push(`%${filters.search}%`);
    index += 1;
  }
  const totalResult = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count ${VENDOR_FROM} WHERE ${where.join(" AND ")}`,
    values,
  );
  const result = await db.query<VendorRow>(
    `${VENDOR_SELECT} WHERE ${where.join(" AND ")}
     ORDER BY v.created_at DESC, v.id DESC LIMIT $${index} OFFSET $${index + 1}`,
    [...values, filters.limit, filters.offset],
  );
  return { total: Number(totalResult.rows[0]?.count ?? "0"), items: result.rows.map(mapVendor) };
}
