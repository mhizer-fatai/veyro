import type { DbExecutor } from "../db/types.js";
import { iso } from "./mappers.js";

// ---------------------------------------------------------------------------
// Employees directory (off-chain PII — never written on-chain)
// ---------------------------------------------------------------------------

export interface EmployeeRecord {
  id: string;
  orgId: string;
  userId: string | null;
  walletAddress: string;
  fullName: string;
  email: string | null;
  countryCode: string;
  taxId: string | null;
  department: string | null;
  taxTemplateCode: string;
  taxBps: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

interface EmployeeRow {
  id: string;
  org_id: string;
  user_id: string | null;
  wallet_address: string;
  full_name: string;
  email: string | null;
  country_code: string;
  tax_id: string | null;
  department: string | null;
  tax_template_code: string;
  tax_bps: number;
  status: string;
  created_at: unknown;
  updated_at: unknown;
}

const EMPLOYEE_COLUMNS = `id, org_id, user_id, wallet_address, full_name, email, country_code, tax_id,
  department, tax_template_code, tax_bps, status, created_at, updated_at`;

function mapEmployee(row: EmployeeRow): EmployeeRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    userId: row.user_id,
    walletAddress: row.wallet_address,
    fullName: row.full_name,
    email: row.email,
    countryCode: row.country_code.trim(),
    taxId: row.tax_id,
    department: row.department,
    taxTemplateCode: row.tax_template_code,
    taxBps: row.tax_bps,
    status: row.status,
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}

export interface CreateEmployeeInput {
  orgId: string;
  walletAddress: string;
  fullName: string;
  email?: string | null;
  countryCode: string;
  taxId?: string | null;
  department?: string | null;
  taxTemplateCode: string;
  taxBps: number;
  userId?: string | null;
}

export async function createEmployee(db: DbExecutor, input: CreateEmployeeInput): Promise<EmployeeRecord> {
  const result = await db.query<EmployeeRow>(
    `INSERT INTO employees
       (org_id, user_id, wallet_address, full_name, email, country_code, tax_id, department, tax_template_code, tax_bps)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING ${EMPLOYEE_COLUMNS}`,
    [
      input.orgId,
      input.userId ?? null,
      input.walletAddress,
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

export interface EmployeePatch {
  fullName?: string;
  email?: string | null;
  countryCode?: string;
  taxId?: string | null;
  department?: string | null;
  taxTemplateCode?: string;
  taxBps?: number;
  status?: string;
  userId?: string | null;
}

export async function updateEmployee(
  db: DbExecutor,
  orgId: string,
  employeeId: string,
  patch: EmployeePatch,
): Promise<EmployeeRecord | null> {
  const columns: Record<string, unknown> = {};
  if (patch.fullName !== undefined) columns.full_name = patch.fullName;
  if (patch.email !== undefined) columns.email = patch.email;
  if (patch.countryCode !== undefined) columns.country_code = patch.countryCode;
  if (patch.taxId !== undefined) columns.tax_id = patch.taxId;
  if (patch.department !== undefined) columns.department = patch.department;
  if (patch.taxTemplateCode !== undefined) columns.tax_template_code = patch.taxTemplateCode;
  if (patch.taxBps !== undefined) columns.tax_bps = patch.taxBps;
  if (patch.status !== undefined) columns.status = patch.status;
  if (patch.userId !== undefined) columns.user_id = patch.userId;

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
    where.push(`(full_name ILIKE $${index} OR wallet_address ILIKE $${index} OR coalesce(email, '') ILIKE $${index})`);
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

// ---------------------------------------------------------------------------
// Vendors directory
// ---------------------------------------------------------------------------

export interface VendorRecord {
  id: string;
  orgId: string;
  legalName: string;
  walletAddress: string;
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
  legal_name: string;
  wallet_address: string;
  country_code: string;
  tax_id: string | null;
  wht_bps: number;
  payment_terms_days: number;
  contact_email: string | null;
  status: string;
  created_at: unknown;
  updated_at: unknown;
}

const VENDOR_COLUMNS = `id, org_id, legal_name, wallet_address, country_code, tax_id, wht_bps,
  payment_terms_days, contact_email, status, created_at, updated_at`;

function mapVendor(row: VendorRow): VendorRecord {
  return {
    id: row.id,
    orgId: row.org_id,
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
  legalName: string;
  walletAddress: string;
  countryCode: string;
  taxId?: string | null;
  whtBps: number;
  paymentTermsDays: number;
  contactEmail?: string | null;
}

export async function createVendor(db: DbExecutor, input: CreateVendorInput): Promise<VendorRecord> {
  const result = await db.query<VendorRow>(
    `INSERT INTO vendors
       (org_id, legal_name, wallet_address, country_code, tax_id, wht_bps, payment_terms_days, contact_email)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${VENDOR_COLUMNS}`,
    [
      input.orgId,
      input.legalName,
      input.walletAddress,
      input.countryCode,
      input.taxId ?? null,
      input.whtBps,
      input.paymentTermsDays,
      input.contactEmail ?? null,
    ],
  );
  return mapVendor(result.rows[0]!);
}

export async function getVendor(db: DbExecutor, orgId: string, vendorId: string): Promise<VendorRecord | null> {
  const result = await db.query<VendorRow>(`SELECT ${VENDOR_COLUMNS} FROM vendors WHERE org_id = $1 AND id = $2`, [
    orgId,
    vendorId,
  ]);
  const row = result.rows[0];
  return row ? mapVendor(row) : null;
}

export interface VendorPatch {
  legalName?: string;
  countryCode?: string;
  taxId?: string | null;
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
  if (patch.legalName !== undefined) columns.legal_name = patch.legalName;
  if (patch.countryCode !== undefined) columns.country_code = patch.countryCode;
  if (patch.taxId !== undefined) columns.tax_id = patch.taxId;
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

  const result = await db.query<VendorRow>(
    `UPDATE vendors SET ${sets.join(", ")} WHERE org_id = $${index} AND id = $${index + 1} RETURNING ${VENDOR_COLUMNS}`,
    values,
  );
  const row = result.rows[0];
  return row ? mapVendor(row) : null;
}

export async function listVendors(
  db: DbExecutor,
  orgId: string,
  filters: { status?: string; search?: string; limit: number; offset: number },
): Promise<{ items: VendorRecord[]; total: number }> {
  const where = ["org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
  if (filters.status) {
    where.push(`status = $${index}`);
    values.push(filters.status);
    index += 1;
  }
  if (filters.search) {
    where.push(`(legal_name ILIKE $${index} OR wallet_address ILIKE $${index} OR coalesce(tax_id, '') ILIKE $${index})`);
    values.push(`%${filters.search}%`);
    index += 1;
  }
  const totalResult = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM vendors WHERE ${where.join(" AND ")}`,
    values,
  );
  const result = await db.query<VendorRow>(
    `SELECT ${VENDOR_COLUMNS} FROM vendors WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC, id DESC LIMIT $${index} OFFSET $${index + 1}`,
    [...values, filters.limit, filters.offset],
  );
  return { total: Number(totalResult.rows[0]?.count ?? "0"), items: result.rows.map(mapVendor) };
}
