import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "./organizations.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors.js";
import * as approvalsRepo from "../repositories/approvals.js";
import type { ApprovalEntity, ApprovalRecord, ApprovalStatus } from "../repositories/approvals.js";
import * as payrollRepo from "../repositories/payroll.js";
import * as invoiceRepo from "../repositories/invoices.js";
import { insertAuditLog } from "../repositories/audit.js";

export interface ApprovalWithEntity extends ApprovalRecord {
  entity: {
    label: string;
    status: string;
    onchainId: string;
    createdBy: string | null;
  } | null;
}

export interface DecisionResult {
  approval: ApprovalRecord;
  entityType: ApprovalEntity;
  entityId: string;
  entityStatus: string;
}

export function createApprovalsService(db: Db) {
  return {
    async listApprovals(
      orgId: string,
      filters: { status?: ApprovalStatus; entityType?: ApprovalEntity; entityId?: string; limit: number; offset: number },
    ): Promise<{ items: ApprovalWithEntity[]; total: number }> {
      const { items, total } = await approvalsRepo.listApprovals(db, orgId, filters);
      const enriched: ApprovalWithEntity[] = [];
      for (const approval of items) {
        let entity: ApprovalWithEntity["entity"] = null;
        if (approval.entityType === "PAYROLL_RUN") {
          const run = await payrollRepo.getPayrollRun(db, orgId, approval.entityId);
          if (run) {
            entity = { label: run.label, status: run.status, onchainId: run.onchainRunId, createdBy: run.createdBy };
          }
        } else {
          const invoice = await invoiceRepo.getInvoice(db, orgId, approval.entityId);
          if (invoice) {
            entity = {
              label: invoice.invoiceNumber,
              status: invoice.status,
              onchainId: invoice.onchainInvoiceId,
              createdBy: invoice.createdBy,
            };
          }
        }
        enriched.push({ ...approval, entity });
      }
      return { items: enriched, total };
    },

    async decideApproval(
      actor: AuthContext,
      membership: MembershipContext,
      approvalId: string,
      input: { decision: "APPROVE" | "REJECT"; note?: string },
    ): Promise<DecisionResult> {
      if (membership.role !== "OWNER" && membership.role !== "APPROVER") {
        throw new ForbiddenError("Only OWNER or APPROVER can decide on approvals");
      }
      return db.transaction(async (tx) => {
        const approval = await approvalsRepo.getApproval(tx, membership.orgId, approvalId);
        if (!approval) throw new NotFoundError("Approval not found");
        if (approval.status !== "PENDING") {
          throw new ConflictError(`Approval has already been ${approval.status.toLowerCase()}`);
        }

        const newApprovalStatus = input.decision === "APPROVE" ? "APPROVED" : "REJECTED";
        let entityStatus: string;

        if (approval.entityType === "PAYROLL_RUN") {
          const run = await payrollRepo.getPayrollRun(tx, membership.orgId, approval.entityId);
          if (!run) throw new NotFoundError("Payroll run not found");
          if (run.createdBy === actor.userId) {
            throw new ForbiddenError("Maker cannot approve or reject their own request");
          }
          if (run.status !== "AWAITING_APPROVAL") {
            throw new ConflictError(`Payroll run is ${run.status}, expected AWAITING_APPROVAL`);
          }
          if (input.decision === "APPROVE") {
            const updated = await payrollRepo.updatePayrollRun(tx, membership.orgId, run.id, {
              status: "PENDING_BUDGET_CHECK",
              approvedBy: actor.userId,
            });
            entityStatus = updated!.status;
          } else {
            const updated = await payrollRepo.updatePayrollRun(tx, membership.orgId, run.id, { status: "DRAFT" });
            entityStatus = updated!.status;
          }
        } else {
          const invoice = await invoiceRepo.getInvoice(tx, membership.orgId, approval.entityId);
          if (!invoice) throw new NotFoundError("Invoice not found");
          if (invoice.createdBy === actor.userId) {
            throw new ForbiddenError("Maker cannot approve or reject their own request");
          }
          if (invoice.status !== "PENDING_APPROVAL") {
            throw new ConflictError(`Invoice is ${invoice.status}, expected PENDING_APPROVAL`);
          }
          if (input.decision === "APPROVE") {
            const updated = await invoiceRepo.updateInvoice(tx, membership.orgId, invoice.id, {
              status: "APPROVED",
              approvedBy: actor.userId,
            });
            entityStatus = updated!.status;
          } else {
            const updated = await invoiceRepo.updateInvoice(tx, membership.orgId, invoice.id, { status: "DRAFT" });
            entityStatus = updated!.status;
          }
        }

        const decided = await approvalsRepo.decideApproval(tx, membership.orgId, approval.id, {
          status: newApprovalStatus,
          approverUserId: actor.userId,
          note: input.note ?? null,
        });
        if (!decided) throw new ConflictError("Approval was decided concurrently");

        await insertAuditLog(tx, {
          orgId: membership.orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: input.decision === "APPROVE" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED",
          entityType: approval.entityType,
          entityId: approval.entityId,
          metadata: { approvalId: approval.id, note: input.note ?? null },
        });

        return {
          approval: decided,
          entityType: approval.entityType,
          entityId: approval.entityId,
          entityStatus,
        };
      });
    },
  };
}

export type ApprovalsService = ReturnType<typeof createApprovalsService>;
