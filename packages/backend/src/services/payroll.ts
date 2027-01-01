import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "./organizations.js";
import { BadRequestError, ConflictError, NotFoundError, isUniqueViolation } from "../errors.js";
import * as payrollRepo from "../repositories/payroll.js";
import type { PayrollRunRecord, PayslipRecord, WorkerPayslipRecord } from "../repositories/payroll.js";
import * as dirs from "../repositories/directories.js";
import { insertAuditLog } from "../repositories/audit.js";
import type { ChainVerifier } from "./chain-verifier.js";
import { resolveVaultAddress } from "./vault-address.js";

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
  /** Employees are referenced by id; wallet + tax rate are derived from the directory. */
  payslips: Array<{
    employeeId: string;
    grossHandle: string;
    taxHandle: string;
    netHandle: string;
  }>;
}

export interface PayrollRunWithPayslips {
  run: PayrollRunRecord;
  payslips: PayslipRecord[];
}

/**
 * Payroll workflow for a single business owner:
 *   DRAFT → confirm → PENDING_BUDGET_CHECK → certify (pass) → CERTIFIED → execute → EXECUTED
 *   (cancel is allowed before execution)
 */
export function createPayrollService(db: Db, deps: { verifier: ChainVerifier }) {
  const { verifier } = deps;

  async function getRunOrThrow(orgId: string, runId: string): Promise<PayrollRunRecord> {
    const run = await payrollRepo.getPayrollRun(db, orgId, runId);
    if (!run) throw new NotFoundError("Payroll run not found");
    return run;
  }

  return {
    async createRun(
      actor: AuthContext,
      membership: MembershipContext,
      input: CreatePayrollRunInput,
    ): Promise<PayrollRunWithPayslips> {
      const n = input.payslips.length;
      if (n < 1 || n > PAYROLL_MAX_BATCH_SIZE) {
        throw new BadRequestError(`A payroll run must contain between 1 and ${PAYROLL_MAX_BATCH_SIZE} payslips`);
      }
      const employeeIds = new Set<string>();
      for (const slip of input.payslips) {
        if (employeeIds.has(slip.employeeId)) {
          throw new BadRequestError(`Duplicate employee in payslips: ${slip.employeeId}`);
        }
        employeeIds.add(slip.employeeId);
      }
      if (input.periodStart && input.periodEnd && input.periodStart > input.periodEnd) {
        throw new BadRequestError("periodStart must be on or before periodEnd");
      }

      try {
        return await db.transaction(async (tx) => {
          // When the client says this draft came from a transaction, the handles are read from
          // that transaction's RunCreated event on the business's own payroll vault.
          const created = input.txHashCreated
            ? await verifier.verifyPayrollRunCreated(
                input.txHashCreated,
                await resolveVaultAddress(tx, membership.orgId, "payroll"),
                input.onchainRunId,
              )
            : {};

          const resolved: Array<{ employeeId: string; walletAddress: string; taxBps: number; slip: CreatePayrollRunInput["payslips"][number] }> = [];
          for (const slip of input.payslips) {
            const employee = await dirs.getEmployee(tx, membership.orgId, slip.employeeId);
            if (!employee) throw new NotFoundError(`Employee ${slip.employeeId} not found in this organization`);
            if (employee.status !== "ACTIVE") {
              throw new BadRequestError(`@${employee.username} is not an active employee`);
            }
            if (employee.claimStatus !== "CLAIMED" || !employee.walletAddress) {
              throw new ConflictError(`@${employee.username} hasn’t claimed their username yet`);
            }
            resolved.push({
              employeeId: employee.id,
              walletAddress: employee.walletAddress,
              taxBps: employee.taxBps,
              slip,
            });
          }

          const run = await payrollRepo.createPayrollRun(tx, {
            orgId: membership.orgId,
            onchainRunId: input.onchainRunId,
            label: input.label,
            periodStart: input.periodStart ?? null,
            periodEnd: input.periodEnd ?? null,
            createdBy: actor.userId,
            txHashCreated: input.txHashCreated ?? null,
            totalGrossHandle: created.totalGrossHandle ?? input.totalGrossHandle ?? null,
            totalTaxHandle: created.totalTaxHandle ?? input.totalTaxHandle ?? null,
            totalNetHandle: created.totalNetHandle ?? input.totalNetHandle ?? null,
            withinBudgetHandle: created.withinBudgetHandle ?? input.withinBudgetHandle ?? null,
          });

          const payslips: PayslipRecord[] = [];
          for (let position = 0; position < n; position += 1) {
            const item = resolved[position]!;
            payslips.push(
              await payrollRepo.addPayslip(tx, {
                runId: run.id,
                employeeId: item.employeeId,
                walletAddress: item.walletAddress,
                position,
                taxBps: item.taxBps,
                grossHandle: item.slip.grossHandle,
                taxHandle: item.slip.taxHandle,
                netHandle: item.slip.netHandle,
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
            metadata: { onchainRunId: run.onchainRunId, payslipCount: n },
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

    /** Single-owner review & confirm: DRAFT → PENDING_BUDGET_CHECK. No second approver. */
    async confirmRun(actor: AuthContext, orgId: string, runId: string): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        if (run.status !== "DRAFT") {
          throw new ConflictError(`Only DRAFT payroll runs can be confirmed (current status: ${run.status})`);
        }
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, {
          status: "PENDING_BUDGET_CHECK",
          confirmedBy: actor.userId,
        });
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "PAYROLL_RUN_CONFIRMED",
          entityType: "PAYROLL_RUN",
          entityId: run.id,
          metadata: { onchainRunId: run.onchainRunId },
        });
        return updated!;
      });
    },

    async recordBudgetCheck(actor: AuthContext, orgId: string, runId: string, input: { txHash: string }): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        if (run.status !== "PENDING_BUDGET_CHECK") {
          throw new ConflictError(
            `requestBudgetCheck requires a confirmed run in PENDING_BUDGET_CHECK (current status: ${run.status})`,
          );
        }
        if (run.txHashBudgetRequested) throw new ConflictError("Budget check has already been requested for this run");
        const verified = await verifier.verifyBudgetCheckRequested(
          input.txHash,
          await resolveVaultAddress(tx, orgId, "payroll"),
          run.onchainRunId,
        );
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, {
          txHashBudgetRequested: input.txHash,
          withinBudgetHandle: verified.withinBudgetHandle ?? run.withinBudgetHandle,
        });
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
        // The transaction must have certified this run with the same passed/failed answer.
        await verifier.verifyBudgetCertified(
          input.txHash,
          await resolveVaultAddress(tx, orgId, "payroll"),
          run.onchainRunId,
          input.passed,
        );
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

    async recordSolvencyCheck(actor: AuthContext, orgId: string, runId: string, input: { txHash: string }): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        if (run.status !== "CERTIFIED") {
          throw new ConflictError(`requestSolvencyCheck requires a CERTIFIED run (current status: ${run.status})`);
        }
        if (run.solvencyPassed === true) throw new ConflictError("Solvency has already passed for this run");
        await verifier.verifySolvencyCheckRequested(input.txHash, await resolveVaultAddress(tx, orgId, "payroll"), "payroll", run.onchainRunId);
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, { txHashSolvencyRequested: input.txHash });
        await insertAuditLog(tx, { orgId, actorUserId: actor.userId, actorWallet: actor.walletAddress, action: "PAYROLL_SOLVENCY_CHECK_REQUESTED", entityType: "PAYROLL_RUN", entityId: run.id, metadata: { txHash: input.txHash } });
        return updated!;
      });
    },

    async recordCertifySolvency(actor: AuthContext, orgId: string, runId: string, input: { passed: boolean; txHash: string }): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        if (run.status !== "CERTIFIED") {
          throw new ConflictError(`certifySolvency requires a CERTIFIED run (current status: ${run.status})`);
        }
        if (run.solvencyPassed === true) throw new ConflictError("Solvency has already passed for this run");
        await verifier.verifySolvencyCertified(input.txHash, await resolveVaultAddress(tx, orgId, "payroll"), "payroll", run.onchainRunId, input.passed);
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, { solvencyPassed: input.passed, txHashSolvencyCertified: input.txHash });
        await insertAuditLog(tx, { orgId, actorUserId: actor.userId, actorWallet: actor.walletAddress, action: "PAYROLL_SOLVENCY_CERTIFIED", entityType: "PAYROLL_RUN", entityId: run.id, metadata: { passed: input.passed, txHash: input.txHash } });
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
        if (run.budgetPassed === false) {
          throw new ConflictError("Budget proof did not pass; this run cannot be executed and must be cancelled");
        }
        if (run.status !== "CERTIFIED") {
          throw new ConflictError(`executePayrollRun requires a CERTIFIED run (current status: ${run.status})`);
        }
        // The run is EXECUTED only once its own vault's RunExecuted event is on-chain; the
        // handles and execution time are taken from that event.
        const executed = await verifier.verifyRunExecuted(
          input.txHash,
          await resolveVaultAddress(tx, orgId, "payroll"),
          run.onchainRunId,
        );
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, {
          status: "EXECUTED",
          txHashExecuted: input.txHash,
          executedAt: executed.timestamp ? new Date(executed.timestamp * 1000).toISOString() : new Date().toISOString(),
          taxEscrowHandle: executed.taxEscrowHandle ?? input.taxEscrowHandle ?? run.taxEscrowHandle,
          totalNetHandle: executed.totalNetHandle ?? input.totalNetHandle ?? run.totalNetHandle,
          totalTaxHandle: executed.totalTaxHandle ?? input.totalTaxHandle ?? run.totalTaxHandle,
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
      orgId: string,
      runId: string,
      input: { txHash?: string | null },
    ): Promise<PayrollRunRecord> {
      return db.transaction(async (tx) => {
        const run = await payrollRepo.getPayrollRun(tx, orgId, runId);
        if (!run) throw new NotFoundError("Payroll run not found");
        const cancellable: payrollRepo.PayrollRunStatus[] = ["DRAFT", "PENDING_BUDGET_CHECK", "CERTIFIED"];
        if (!cancellable.includes(run.status)) {
          throw new ConflictError(`Payroll run cannot be cancelled from status ${run.status}`);
        }
        if (input.txHash) {
          await verifier.verifyRunCancelled(
            input.txHash,
            await resolveVaultAddress(tx, orgId, "payroll"),
            run.onchainRunId,
          );
        }
        const updated = await payrollRepo.updatePayrollRun(tx, orgId, run.id, {
          status: "CANCELLED",
          txHashCancelled: input.txHash ?? null,
        });
        await insertAuditLog(tx, {
          orgId,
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
