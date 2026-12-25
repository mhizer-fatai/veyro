import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "./organizations.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, isUniqueViolation } from "../errors.js";
import * as payrollRepo from "../repositories/payroll.js";
import type { PayrollRunRecord, PayslipRecord, WorkerPayslipRecord } from "../repositories/payroll.js";
import * as dirs from "../repositories/directories.js";
import * as approvals from "../repositories/approvals.js";
import type { ApprovalRecord } from "../repositories/approvals.js";
import { insertAuditLog } from "../repositories/audit.js";

export const PAYROLL_MAX_BATCH_SIZE = 12;

export interface CreatePayrollRunInput {
  onchainRunId: string;
  label: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  txHashCreated?: string | null;
  totalGrossHandle?: string | null;
  totalTaxHandle?: string | null;
  totalNetHandle?: string | null;
  withinBudgetHandle?: string | null;
  payslips: Array<{
    employeeId?: string | null;
    walletAddress: string;
    taxBps: number;
    grossHandle: string;
    taxHandle: string;
    netHandle: string;
  }>;
}

export interface PayrollRunWithPayslips {
  run: PayrollRunRecord;
  payslips: PayslipRecord[];
}

export function createPayrollService(db: Db) {
  async function assertMakerCanManage(actor: AuthContext, membership: MembershipContext, run: PayrollRunRecord): Promise<void> {
    if (membership.role === "OPS_ADMIN" && run.createdBy !== actor.userId) {
      throw new ForbiddenError("Only the maker who created this payroll run can perform this action");
    }
  }

  async function getRunOrThrow(orgId: string, runId: string): Promise<PayrollRunRecord> {
    const run = await payrollRepo.getPayrollRun(db, orgId, runId);
    if (!run) throw new NotFoundError("Payroll run not found");
    return run;
  }

  return {
    async createRun(actor: AuthContext, membership: MembershipContext, input: CreatePayrollRunInput): Promise<PayrollRunWithPayslips> {
      const n = input.payslips.length;
      if (n < 1 || n > PAYROLL_MAX_BATCH_SIZE) {
        throw new BadRequestError(`A payroll run must contain between 1 and ${PAYROLL_MAX_BATCH_SIZE} payslips`);
      }
      const wallets = new Set<string>();
      for (const slip of input.payslips) {
        if (wallets.has(slip.walletAddress)) {
          throw new BadRequestError(`Duplicate wallet in payslips: ${slip.walletAddress}`);
        }
        wallets.add(slip.walletAddress);
      }
      if (input.periodStart && input.periodEnd && input.periodStart > input.periodEnd) {
        throw new BadRequestError("periodStart must be on or before periodEnd");
      }

      try {
        return await db.transaction(async (tx) => {
          for (const slip of input.payslips) {
            if (slip.employeeId) {
              const employee = await dirs.getEmployee(tx, membership.orgId, slip.employeeId);
              if (!employee) throw new NotFoundError(`Employee ${slip.employeeId} not found in this organization`);
              if (employee.walletAddress !== slip.walletAddress) {
                throw new BadRequestError(`Payslip wallet does not match employee ${slip.employeeId}`);
              }
            }
          }

          const run = await payrollRepo.createPayrollRun(tx, {
            orgId: membership.orgId,
            onchainRunId: input.onchainRunId,
            label: input.label,
            periodStart: input.periodStart ?? null,
            periodEnd: input.periodEnd ?? null,
            createdBy: actor.userId,
            txHashCreated: input.txHashCreated ?? null,
            totalGrossHandle: input.totalGrossHandle ?? null,
            totalTaxHandle: input.totalTaxHandle ?? null,
            totalNetHandle: input.totalNetHandle ?? null,
            withinBudgetHandle: input.withinBudgetHandle ?? null,
          });

          const payslips: PayslipRecord[] = [];
          for (let position = 0; position < n; position += 1) {
            const slip = input.payslips[position]!;
            payslips.push(
              await payrollRepo.addPayslip(tx, {
                runId: run.id,
                employeeId: slip.employeeId ?? null,
                walletAddress: slip.walletAddress,
                position,
                taxBps: slip.taxBps,
                grossHandle: slip.grossHandle,
                taxHandle: slip.taxHandle,
                netHandle: slip.netHandle,
              }),
            );
          }

          await insertAuditLog(tx, {
            orgId: membership.orgId,
            actorUserId: actor.userId,
            actorWallet: actor.walletAddress,
            action: "PAYROLL_RUN_CREATED",
            entityType: "PAYROLL_RUN",
            entityId: run.id,
            metadata: { onchainRunId: run.onchainRunId, label: run.label, payslipCount: n },
          });

          return { run, payslips };
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictError("A payroll run with this on-chain run id already exists");
        }
        throw err;
      }
    },

    async getRun(orgId: string, runId: string): Promise<PayrollRunWithPayslips> {
      const run = await getRunOrThrow(orgId, runId);
      const payslips = await payrollRepo.listPayslips(db, run.id);
      return { run, payslips };
    },

    async listRuns(
      orgId: string,
      filters: { status?: payrollRepo.PayrollRunStatus; limit: number; offset: number },
    ): Promise<{ items: PayrollRunRecord[]; total: number }> {
      return payrollRepo.listPayrollRuns(db, orgId, filters);
    },

    async submitRun(
      actor: AuthContext,
      membership: MembershipContext,
      runId: string,
    ): Promise<{ run: PayrollRunRecord; approval: ApprovalRecord }> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, membership.orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        await assertMakerCanManage(actor, membership, run);
        if (run.status !== "DRAFT") {
          throw new ConflictError(`Only DRAFT payroll runs can be submitted for approval (current status: ${run.status})`);
        }
        const existing = await approvals.findPendingApproval(tx, "PAYROLL_RUN", run.id);
        if (existing) throw new ConflictError("This payroll run already has a pending approval");

        const updated = await payrollRepo.updatePayrollRun(tx, membership.orgId, run.id, { status: "AWAITING_APPROVAL" });
        const approval = await approvals.createApproval(tx, {
          orgId: membership.orgId,
          entityType: "PAYROLL_RUN",
          entityId: run.id,
        });
        await insertAuditLog(tx, {
          orgId: membership.orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "PAYROLL_RUN_SUBMITTED",
          entityType: "PAYROLL_RUN",
          entityId: run.id,
          metadata: { approvalId: approval.id, onchainRunId: run.onchainRunId },
        });
        return { run: updated!, approval };
      });
    },

    async recordBudgetCheck(actor: AuthContext, orgId: string, runId: string, input: { txHash: string }): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        if (run.status !== "PENDING_BUDGET_CHECK") {
          throw new ConflictError(
            `requestBudgetCheck requires an approved run in PENDING_BUDGET_CHECK (current status: ${run.status})`,
          );
        }
        if (run.txHashBudgetRequested) throw new ConflictError("Budget check has already been requested for this run");
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, { txHashBudgetRequested: input.txHash });
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "PAYROLL_BUDGET_CHECK_REQUESTED",
          entityType: "PAYROLL_RUN",
          entityId: run.id,
          metadata: { txHash: input.txHash },
        });
        return updated!;
      });
    },

    async recordCertify(
      actor: AuthContext,
      orgId: string,
      runId: string,
      input: { passed: boolean; txHash: string; withinBudgetHandle?: string | null },
    ): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        if (run.status !== "PENDING_BUDGET_CHECK") {
          throw new ConflictError(`certifyBudget requires status PENDING_BUDGET_CHECK (current status: ${run.status})`);
        }
        if (!run.txHashBudgetRequested) {
          throw new ConflictError("requestBudgetCheck must be recorded before certifyBudget");
        }
        if (run.txHashBudgetCertified || run.budgetPassed !== null) {
          throw new ConflictError("Budget has already been certified for this run");
        }
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, {
          budgetPassed: input.passed,
          txHashBudgetCertified: input.txHash,
          withinBudgetHandle: input.withinBudgetHandle ?? run.withinBudgetHandle,
          // Only a passing 1-bit proof certifies the run (mirrors VeyroPayrollVault.certifyBudget).
          status: input.passed ? "CERTIFIED" : "PENDING_BUDGET_CHECK",
        });
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "PAYROLL_BUDGET_CERTIFIED",
          entityType: "PAYROLL_RUN",
          entityId: run.id,
          metadata: { passed: input.passed, txHash: input.txHash },
        });
        return updated!;
      });
    },

    async recordExecute(
      actor: AuthContext,
      orgId: string,
      runId: string,
      input: {
        txHash: string;
        taxEscrowHandle?: string | null;
        totalNetHandle?: string | null;
        totalTaxHandle?: string | null;
      },
    ): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        if (run.status !== "CERTIFIED") {
          throw new ConflictError(`executePayrollRun requires a CERTIFIED run (current status: ${run.status})`);
        }
        if (run.budgetPassed !== true) {
          throw new ConflictError("Budget proof did not pass; this run cannot be executed and must be cancelled");
        }
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, {
          status: "EXECUTED",
          txHashExecuted: input.txHash,
          executedAt: new Date().toISOString(),
          taxEscrowHandle: input.taxEscrowHandle ?? run.taxEscrowHandle,
          totalNetHandle: input.totalNetHandle ?? run.totalNetHandle,
          totalTaxHandle: input.totalTaxHandle ?? run.totalTaxHandle,
        });
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "PAYROLL_RUN_EXECUTED",
          entityType: "PAYROLL_RUN",
          entityId: run.id,
          metadata: { txHash: input.txHash, onchainRunId: run.onchainRunId },
        });
        return updated!;
      });
    },

    async recordCancel(
      actor: AuthContext,
      membership: MembershipContext,
      runId: string,
      input: { txHash?: string | null },
    ): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, membership.orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        await assertMakerCanManage(actor, membership, run);
        const cancellable: payrollRepo.PayrollRunStatus[] = ["DRAFT", "AWAITING_APPROVAL", "PENDING_BUDGET_CHECK", "CERTIFIED"];
        if (!cancellable.includes(run.status)) {
          throw new ConflictError(`Payroll run cannot be cancelled from status ${run.status}`);
        }
        const updated = await payrollRepo.updatePayrollRun(tx, membership.orgId, run.id, {
          status: "CANCELLED",
          txHashCancelled: input.txHash ?? null,
        });
        await approvals.closePendingApprovalsForEntity(tx, "PAYROLL_RUN", run.id, "Payroll run cancelled");
        await insertAuditLog(tx, {
          orgId: membership.orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "PAYROLL_RUN_CANCELLED",
          entityType: "PAYROLL_RUN",
          entityId: run.id,
          metadata: { txHash: input.txHash ?? null, previousStatus: run.status },
        });
        return updated!;
      });
    },

    async listPayslipsForWallet(walletAddress: string): Promise<WorkerPayslipRecord[]> {
      return payrollRepo.listPayslipsByWallet(db, walletAddress);
    },

    async getRunRecord(orgId: string, runId: string): Promise<PayrollRunRecord | null> {
      return payrollRepo.getPayrollRun(db, orgId, runId);
    },

    async getPayslipRecord(orgId: string, runId: string, position: number): Promise<PayslipRecord | null> {
      const run = await payrollRepo.getPayrollRun(db, orgId, runId);
      if (!run) return null;
      return payrollRepo.getPayslipByPosition(db, run.id, position);
    },
  };
}

export type PayrollService = ReturnType<typeof createPayrollService>;
