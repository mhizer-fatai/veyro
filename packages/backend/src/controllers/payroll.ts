import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "../services/organizations.js";
import type { PayrollService, CreatePayrollRunInput } from "../services/payroll.js";
import type { PayrollRunStatus } from "../repositories/payroll.js";
import { NotFoundError } from "../errors.js";

export async function createPayrollRun(
  service: PayrollService,
  auth: AuthContext,
  membership: MembershipContext,
  body: CreatePayrollRunInput,
) {
  return service.createRun(auth, membership, body);
}

export async function listPayrollRuns(
  service: PayrollService,
  orgId: string,
  query: { status?: PayrollRunStatus; limit: number; offset: number },
) {
  const { items, total } = await service.listRuns(orgId, query);
  return { items, total, limit: query.limit, offset: query.offset };
}

export async function getPayrollRun(service: PayrollService, orgId: string, runId: string) {
  return service.getRun(orgId, runId);
}

export async function confirmPayrollRun(service: PayrollService, auth: AuthContext, orgId: string, runId: string) {
  return { run: await service.confirmRun(auth, orgId, runId) };
}

export async function recordBudgetCheck(
  service: PayrollService,
  auth: AuthContext,
  orgId: string,
  runId: string,
  body: { txHash: string },
) {
  return { run: await service.recordBudgetCheck(auth, orgId, runId, body) };
}

export async function recordCertifyBudget(
  service: PayrollService,
  auth: AuthContext,
  orgId: string,
  runId: string,
  body: { passed: boolean; txHash: string; withinBudgetHandle?: string },
) {
  return { run: await service.recordCertify(auth, orgId, runId, body) };
}

export async function recordSolvencyCheck(service: PayrollService, auth: AuthContext, orgId: string, runId: string, body: { txHash: string }) {
  return { run: await service.recordSolvencyCheck(auth, orgId, runId, body) };
}

export async function recordCertifySolvency(service: PayrollService, auth: AuthContext, orgId: string, runId: string, body: { passed: boolean; txHash: string }) {
  return { run: await service.recordCertifySolvency(auth, orgId, runId, body) };
}

export async function recordExecutePayroll(
  service: PayrollService,
  auth: AuthContext,
  orgId: string,
  runId: string,
  body: {
    txHash: string;
    taxEscrowHandle?: string;
    totalNetHandle?: string;
    totalTaxHandle?: string;
  },
) {
  return { run: await service.recordExecute(auth, orgId, runId, body) };
}

export async function cancelPayrollRun(
  service: PayrollService,
  auth: AuthContext,
  orgId: string,
  runId: string,
  body: { txHash?: string },
) {
  return { run: await service.recordCancel(auth, orgId, runId, body) };
}

export async function listMyPayslips(service: PayrollService, auth: AuthContext) {
  return { items: await service.listPayslipsForWallet(auth.walletAddress) };
}

export async function getPayrollPayslip(service: PayrollService, orgId: string, runId: string, position: number) {
  const payslip = await service.getPayslipRecord(orgId, runId, position);
  if (!payslip) throw new NotFoundError("Payslip not found");
  return { payslip };
}
