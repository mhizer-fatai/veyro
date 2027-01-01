import type { DbExecutor } from "../db/types.js";
import { dateOnly, iso } from "./mappers.js";

export type PayrollRunStatus =
  | "DRAFT"
  | "PENDING_BUDGET_CHECK"
  | "CERTIFIED"
  | "EXECUTED"
  | "CANCELLED";

export interface PayrollRunRecord {
  id: string;
  orgId: string;
  onchainRunId: string;
  label: string;
  periodStart: string | null;
  periodEnd: string | null;
  status: PayrollRunStatus;
  totalGrossHandle: string | null;
  totalTaxHandle: string | null;
  totalNetHandle: string | null;
  withinBudgetHandle: string | null;
  budgetPassed: boolean | null;
  solvencyPassed: boolean | null;
  taxEscrowHandle: string | null;
  createdBy: string | null;
  confirmedBy: string | null;
  txHashCreated: string | null;
  txHashBudgetRequested: string | null;
  txHashBudgetCertified: string | null;
  txHashSolvencyRequested: string | null;
  txHashSolvencyCertified: string | null;
  txHashExecuted: string | null;
  txHashCancelled: string | null;
  createdAt: string;
  updatedAt: string;
  executedAt: string | null;
}

export interface PayslipRecord {
  id: string;
  runId: string;
  employeeId: string | null;
  walletAddress: string;
  position: number;
  taxBps: number;
  grossHandle: string;
  taxHandle: string;
  netHandle: string;
  createdAt: string;
}

interface PayrollRunRow {
  id: string;
  org_id: string;
  onchain_run_id: string;
  label: string;
  period_start: unknown;
  period_end: unknown;
  status: PayrollRunStatus;
  total_gross_handle: string | null;
  total_tax_handle: string | null;
  total_net_handle: string | null;
  within_budget_handle: string | null;
  budget_passed: boolean | null;
  solvency_passed: boolean | null;
  tax_escrow_handle: string | null;
  created_by: string | null;
  confirmed_by: string | null;
  tx_hash_created: string | null;
  tx_hash_budget_requested: string | null;
  tx_hash_budget_certified: string | null;
  tx_hash_solvency_requested: string | null;
  tx_hash_solvency_certified: string | null;
  tx_hash_executed: string | null;
  tx_hash_cancelled: string | null;
  created_at: unknown;
  updated_at: unknown;
  executed_at: unknown;
}

interface PayslipRow {
  id: string;
  run_id: string;
  employee_id: string | null;
  wallet_address: string;
  position: number;
  tax_bps: number;
  gross_handle: string;
  tax_handle: string;
  net_handle: string;
  created_at: unknown;
}

const RUN_COLUMNS = `id, org_id, onchain_run_id, label, to_char(period_start, 'YYYY-MM-DD') AS period_start,
  to_char(period_end, 'YYYY-MM-DD') AS period_end, status, total_gross_handle, total_tax_handle,
  total_net_handle, within_budget_handle, budget_passed, solvency_passed, tax_escrow_handle, created_by, confirmed_by,
  tx_hash_created, tx_hash_budget_requested, tx_hash_budget_certified, tx_hash_solvency_requested,
  tx_hash_solvency_certified, tx_hash_executed,
  tx_hash_cancelled, created_at, updated_at, executed_at`;

const PAYSLIP_COLUMNS = `id, run_id, employee_id, wallet_address, position, tax_bps, gross_handle,
  tax_handle, net_handle, created_at`;

function mapRun(row: PayrollRunRow): PayrollRunRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    onchainRunId: row.onchain_run_id,
    label: row.label,
    periodStart: dateOnly(row.period_start),
    periodEnd: dateOnly(row.period_end),
    status: row.status,
    totalGrossHandle: row.total_gross_handle,
    totalTaxHandle: row.total_tax_handle,
    totalNetHandle: row.total_net_handle,
    withinBudgetHandle: row.within_budget_handle,
    budgetPassed: row.budget_passed,
    solvencyPassed: row.solvency_passed,
    taxEscrowHandle: row.tax_escrow_handle,
    createdBy: row.created_by,
    confirmedBy: row.confirmed_by,
    txHashCreated: row.tx_hash_created,
    txHashBudgetRequested: row.tx_hash_budget_requested,
    txHashBudgetCertified: row.tx_hash_budget_certified,
    txHashSolvencyRequested: row.tx_hash_solvency_requested,
    txHashSolvencyCertified: row.tx_hash_solvency_certified,
    txHashExecuted: row.tx_hash_executed,
    txHashCancelled: row.tx_hash_cancelled,
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
    executedAt: iso(row.executed_at),
  };
}

function mapPayslip(row: PayslipRow): PayslipRecord {
  return {
    id: row.id,
    runId: row.run_id,
    employeeId: row.employee_id,
    walletAddress: row.wallet_address,
    position: row.position,
    taxBps: row.tax_bps,
    grossHandle: row.gross_handle,
    taxHandle: row.tax_handle,
    netHandle: row.net_handle,
    createdAt: iso(row.created_at) ?? "",
  };
}

export interface CreatePayrollRunInput {
  orgId: string;
  onchainRunId: string;
  label: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  createdBy: string;
  txHashCreated?: string | null;
  totalGrossHandle?: string | null;
  totalTaxHandle?: string | null;
  totalNetHandle?: string | null;
  withinBudgetHandle?: string | null;
}

export async function createPayrollRun(db: DbExecutor, input: CreatePayrollRunInput): Promise<PayrollRunRecord> {
  const result = await db.query<PayrollRunRow>(
    `INSERT INTO payroll_runs
       (org_id, onchain_run_id, label, period_start, period_end, created_by, tx_hash_created,
        total_gross_handle, total_tax_handle, total_net_handle, within_budget_handle)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING ${RUN_COLUMNS}`,
    [
      input.orgId,
      input.onchainRunId,
      input.label,
      input.periodStart ?? null,
      input.periodEnd ?? null,
      input.createdBy,
      input.txHashCreated ?? null,
      input.totalGrossHandle ?? null,
      input.totalTaxHandle ?? null,
      input.totalNetHandle ?? null,
      input.withinBudgetHandle ?? null,
    ],
  );
  return mapRun(result.rows[0]!);
}

export async function addPayslip(
  db: DbExecutor,
  input: {
    runId: string;
    employeeId?: string | null;
    walletAddress: string;
    position: number;
    taxBps: number;
    grossHandle: string;
    taxHandle: string;
    netHandle: string;
  },
): Promise<PayslipRecord> {
  const result = await db.query<PayslipRow>(
    `INSERT INTO payslips (run_id, employee_id, wallet_address, position, tax_bps, gross_handle, tax_handle, net_handle)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${PAYSLIP_COLUMNS}`,
    [
      input.runId,
      input.employeeId ?? null,
      input.walletAddress,
      input.position,
      input.taxBps,
      input.grossHandle,
      input.taxHandle,
      input.netHandle,
    ],
  );
  return mapPayslip(result.rows[0]!);
}

export async function getPayrollRun(db: DbExecutor, orgId: string, runId: string): Promise<PayrollRunRecord | null> {
  const result = await db.query<PayrollRunRow>(
    `SELECT ${RUN_COLUMNS} FROM payroll_runs WHERE org_id = $1 AND id = $2`,
    [orgId, runId],
  );
  const row = result.rows[0];
  return row ? mapRun(row) : null;
}

export async function findPayrollRunByOnchainId(db: DbExecutor, onchainRunId: string): Promise<PayrollRunRecord | null> {
  const result = await db.query<PayrollRunRow>(`SELECT ${RUN_COLUMNS} FROM payroll_runs WHERE onchain_run_id = $1`, [
    onchainRunId,
  ]);
  const row = result.rows[0];
  return row ? mapRun(row) : null;
}

export interface PayrollRunPatch {
  label?: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  status?: PayrollRunStatus;
  totalGrossHandle?: string | null;
  totalTaxHandle?: string | null;
  totalNetHandle?: string | null;
  withinBudgetHandle?: string | null;
  budgetPassed?: boolean | null;
  solvencyPassed?: boolean | null;
  taxEscrowHandle?: string | null;
  confirmedBy?: string | null;
  txHashCreated?: string | null;
  txHashBudgetRequested?: string | null;
  txHashBudgetCertified?: string | null;
  txHashSolvencyRequested?: string | null;
  txHashSolvencyCertified?: string | null;
  txHashExecuted?: string | null;
  txHashCancelled?: string | null;
  executedAt?: string | null;
}

export async function updatePayrollRun(
  db: DbExecutor,
  orgId: string,
  runId: string,
  patch: PayrollRunPatch,
): Promise<PayrollRunRecord | null> {
  const columns: Record<string, unknown> = {};
  if (patch.label !== undefined) columns.label = patch.label;
  if (patch.periodStart !== undefined) columns.period_start = patch.periodStart;
  if (patch.periodEnd !== undefined) columns.period_end = patch.periodEnd;
  if (patch.status !== undefined) columns.status = patch.status;
  if (patch.totalGrossHandle !== undefined) columns.total_gross_handle = patch.totalGrossHandle;
  if (patch.totalTaxHandle !== undefined) columns.total_tax_handle = patch.totalTaxHandle;
  if (patch.totalNetHandle !== undefined) columns.total_net_handle = patch.totalNetHandle;
  if (patch.withinBudgetHandle !== undefined) columns.within_budget_handle = patch.withinBudgetHandle;
  if (patch.budgetPassed !== undefined) columns.budget_passed = patch.budgetPassed;
  if (patch.solvencyPassed !== undefined) columns.solvency_passed = patch.solvencyPassed;
  if (patch.taxEscrowHandle !== undefined) columns.tax_escrow_handle = patch.taxEscrowHandle;
  if (patch.confirmedBy !== undefined) columns.confirmed_by = patch.confirmedBy;
  if (patch.txHashCreated !== undefined) columns.tx_hash_created = patch.txHashCreated;
  if (patch.txHashBudgetRequested !== undefined) columns.tx_hash_budget_requested = patch.txHashBudgetRequested;
  if (patch.txHashBudgetCertified !== undefined) columns.tx_hash_budget_certified = patch.txHashBudgetCertified;
  if (patch.txHashSolvencyRequested !== undefined) columns.tx_hash_solvency_requested = patch.txHashSolvencyRequested;
  if (patch.txHashSolvencyCertified !== undefined) columns.tx_hash_solvency_certified = patch.txHashSolvencyCertified;
  if (patch.txHashExecuted !== undefined) columns.tx_hash_executed = patch.txHashExecuted;
  if (patch.txHashCancelled !== undefined) columns.tx_hash_cancelled = patch.txHashCancelled;
  if (patch.executedAt !== undefined) columns.executed_at = patch.executedAt;

  const sets: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  for (const [column, value] of Object.entries(columns)) {
    sets.push(`${column} = $${index}`);
    values.push(value);
    index += 1;
  }
  if (sets.length === 0) return getPayrollRun(db, orgId, runId);
  sets.push(`updated_at = now()`);
  values.push(orgId, runId);

  const result = await db.query<PayrollRunRow>(
    `UPDATE payroll_runs SET ${sets.join(", ")} WHERE org_id = $${index} AND id = $${index + 1} RETURNING ${RUN_COLUMNS}`,
    values,
  );
  const row = result.rows[0];
  return row ? mapRun(row) : null;
}

export async function listPayrollRuns(
  db: DbExecutor,
  orgId: string,
  filters: { status?: PayrollRunStatus; limit: number; offset: number },
): Promise<{ items: PayrollRunRecord[]; total: number }> {
  const where = ["org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
  if (filters.status) {
    where.push(`status = $${index}`);
    values.push(filters.status);
    index += 1;
  }
  const totalResult = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM payroll_runs WHERE ${where.join(" AND ")}`,
    values,
  );
  const result = await db.query<PayrollRunRow>(
    `SELECT ${RUN_COLUMNS} FROM payroll_runs WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC, id DESC LIMIT $${index} OFFSET $${index + 1}`,
    [...values, filters.limit, filters.offset],
  );
  return { total: Number(totalResult.rows[0]?.count ?? "0"), items: result.rows.map(mapRun) };
}

export async function listPayslips(db: DbExecutor, runId: string): Promise<PayslipRecord[]> {
  const result = await db.query<PayslipRow>(
    `SELECT ${PAYSLIP_COLUMNS} FROM payslips WHERE run_id = $1 ORDER BY position ASC`,
    [runId],
  );
  return result.rows.map(mapPayslip);
}

export async function getPayslipByPosition(
  db: DbExecutor,
  runId: string,
  position: number,
): Promise<PayslipRecord | null> {
  const result = await db.query<PayslipRow>(
    `SELECT ${PAYSLIP_COLUMNS} FROM payslips WHERE run_id = $1 AND position = $2`,
    [runId, position],
  );
  const row = result.rows[0];
  return row ? mapPayslip(row) : null;
}

export interface WorkerPayslipRecord extends PayslipRecord {
  run: {
    id: string;
    orgId: string;
    orgName: string;
    onchainRunId: string;
    label: string;
    periodStart: string | null;
    periodEnd: string | null;
    status: PayrollRunStatus;
    executedAt: string | null;
  };
}

export async function listPayslipsByWallet(db: DbExecutor, walletAddress: string): Promise<WorkerPayslipRecord[]> {
  const result = await db.query<
    PayslipRow & {
      run_org_id: string;
      org_name: string;
      run_onchain_id: string;
      run_label: string;
      run_period_start: unknown;
      run_period_end: unknown;
      run_status: PayrollRunStatus;
      run_executed_at: unknown;
    }
  >(
    `SELECT p.id, p.run_id, p.employee_id, p.wallet_address, p.position, p.tax_bps,
            p.gross_handle, p.tax_handle, p.net_handle, p.created_at,
            r.org_id AS run_org_id, o.name AS org_name, r.onchain_run_id AS run_onchain_id,
            r.label AS run_label, to_char(r.period_start, 'YYYY-MM-DD') AS run_period_start,
            to_char(r.period_end, 'YYYY-MM-DD') AS run_period_end, r.status AS run_status,
            r.executed_at AS run_executed_at
     FROM payslips p
     JOIN payroll_runs r ON r.id = p.run_id
     JOIN organizations o ON o.id = r.org_id
     WHERE p.wallet_address = $1 AND r.status = 'EXECUTED'
     ORDER BY p.created_at DESC, p.position ASC`,
    [walletAddress],
  );
  return result.rows.map((row) => ({
    ...mapPayslip(row),
    run: {
      id: row.run_id,
      orgId: row.run_org_id,
      orgName: row.org_name,
      onchainRunId: row.run_onchain_id,
      label: row.run_label,
      periodStart: dateOnly(row.run_period_start),
      periodEnd: dateOnly(row.run_period_end),
      status: row.run_status,
      executedAt: iso(row.run_executed_at),
    },
  }));
}
