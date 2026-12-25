import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "./organizations.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, isUniqueViolation } from "../errors.js";
import * as complianceRepo from "../repositories/compliance.js";
import type {
  AuditorAccessGrantRecord,
  AuditorRecord,
  DisclosureEntity,
  DisclosureRecord,
} from "../repositories/compliance.js";
import * as payrollRepo from "../repositories/payroll.js";
import type { PayrollRunRecord, PayslipRecord } from "../repositories/payroll.js";
import * as invoiceRepo from "../repositories/invoices.js";
import type { InvoiceRecord } from "../repositories/invoices.js";
import * as dirs from "../repositories/directories.js";
import type { ApprovalEntity } from "../repositories/approvals.js";
import { insertAuditLog } from "../repositories/audit.js";

const MAX_DISCLOSURE_DURATION_MS = 365 * 24 * 60 * 60 * 1000;

export interface DisclosureInput {
  onchainGrantId: string;
  viewerWallet: string;
  label?: string;
  expiresAt: string;
  txHashGranted?: string | null;
}

export interface AuditorAccessView {
  orgId: string;
  auditorWallet: string;
  payrollRuns: Array<PayrollRunRecord & { payslips: PayslipRecord[] }>;
  invoices: InvoiceRecord[];
}

function validateDisclosureWindow(expiresAtInput: string): Date {
  const expiresAt = new Date(expiresAtInput);
  if (Number.isNaN(expiresAt.getTime())) throw new BadRequestError("expiresAt must be a valid timestamp");
  const now = Date.now();
  if (expiresAt.getTime() <= now) throw new BadRequestError("expiresAt must be in the future");
  if (expiresAt.getTime() > now + MAX_DISCLOSURE_DURATION_MS) {
    throw new BadRequestError("Disclosure duration cannot exceed 365 days");
  }
  return expiresAt;
}

export function createComplianceService(db: Db) {
  async function createDisclosureRecord(
    actor: AuthContext,
    orgId: string,
    entityType: DisclosureEntity,
    entityId: string,
    input: DisclosureInput,
  ): Promise<DisclosureRecord> {
    if (input.viewerWallet === actor.walletAddress) {
      throw new BadRequestError("viewerWallet must differ from the grantor wallet");
    }
    const expiresAt = validateDisclosureWindow(input.expiresAt);
    try {
      const record = await complianceRepo.createDisclosure(db, {
        orgId,
        onchainGrantId: input.onchainGrantId,
        entityType,
        entityId,
        grantorWallet: actor.walletAddress,
        viewerWallet: input.viewerWallet,
        label: input.label ?? null,
        expiresAt,
        txHashGranted: input.txHashGranted ?? null,
      });
      await insertAuditLog(db, {
        orgId,
        actorUserId: actor.userId,
        actorWallet: actor.walletAddress,
        action: "DISCLOSURE_GRANTED",
        entityType,
        entityId,
        metadata: {
          disclosureId: record.id,
          onchainGrantId: record.onchainGrantId,
          viewerWallet: record.viewerWallet,
          expiresAt: record.expiresAt,
        },
      });
      return record;
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictError("A disclosure with this on-chain grant id already exists");
      throw err;
    }
  }

  return {
    // ----------------------------- Auditors -----------------------------
    async listAuditors(orgId: string): Promise<AuditorRecord[]> {
      return complianceRepo.listAuditors(db, orgId);
    },

    async addAuditor(
      actor: AuthContext,
      membership: MembershipContext,
      input: { auditorWallet: string; displayName?: string; firm?: string; txHashSet?: string },
    ): Promise<AuditorRecord> {
      const auditor = await complianceRepo.upsertAuditor(db, {
        orgId: membership.orgId,
        auditorWallet: input.auditorWallet,
        displayName: input.displayName ?? null,
        firm: input.firm ?? null,
        approved: true,
        txHashSet: input.txHashSet ?? null,
      });
      await insertAuditLog(db, {
        orgId: membership.orgId,
        actorUserId: actor.userId,
        actorWallet: actor.walletAddress,
        action: "AUDITOR_APPROVED",
        entityType: "AUDITOR",
        entityId: auditor.auditorWallet,
        metadata: { auditorWallet: auditor.auditorWallet, firm: auditor.firm, txHashSet: auditor.txHashSet },
      });
      return auditor;
    },

    async updateAuditor(
      actor: AuthContext,
      membership: MembershipContext,
      auditorWallet: string,
      patch: { approved?: boolean; displayName?: string; firm?: string; txHashSet?: string },
    ): Promise<AuditorRecord> {
      const existing = await complianceRepo.getAuditor(db, membership.orgId, auditorWallet);
      if (!existing) throw new NotFoundError("Auditor not found");
      const updated = await complianceRepo.updateAuditor(db, membership.orgId, auditorWallet, {
        approved: patch.approved,
        displayName: patch.displayName,
        firm: patch.firm,
        txHashSet: patch.txHashSet,
      });
      if (!updated) throw new NotFoundError("Auditor not found");
      await insertAuditLog(db, {
        orgId: membership.orgId,
        actorUserId: actor.userId,
        actorWallet: actor.walletAddress,
        action: patch.approved === false ? "AUDITOR_REVOKED" : "AUDITOR_UPDATED",
        entityType: "AUDITOR",
        entityId: updated.auditorWallet,
        metadata: { approved: updated.approved, fields: Object.keys(patch) },
      });
      return updated;
    },

    async grantAuditorAccess(
      actor: AuthContext,
      membership: MembershipContext,
      entityType: ApprovalEntity,
      entityId: string,
      input: { auditorWallet: string; txHash: string },
    ): Promise<AuditorAccessGrantRecord> {
      return db.transaction(async (tx) => {
        const auditor = await complianceRepo.getAuditor(tx, membership.orgId, input.auditorWallet);
        if (!auditor || !auditor.approved) {
          throw new ConflictError("Auditor is not approved for this organization");
        }
        if (entityType === "PAYROLL_RUN") {
          const run = await payrollRepo.getPayrollRun(tx, membership.orgId, entityId);
          if (!run) throw new NotFoundError("Payroll run not found");
        } else {
          const invoice = await invoiceRepo.getInvoice(tx, membership.orgId, entityId);
          if (!invoice) throw new NotFoundError("Invoice not found");
        }
        const grant = await complianceRepo.upsertAuditorAccessGrant(tx, {
          orgId: membership.orgId,
          entityType,
          entityId,
          auditorWallet: input.auditorWallet,
          txHash: input.txHash,
        });
        await insertAuditLog(tx, {
          orgId: membership.orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "AUDITOR_ACCESS_GRANTED",
          entityType,
          entityId,
          metadata: { auditorWallet: input.auditorWallet, txHash: input.txHash },
        });
        return grant;
      });
    },

    async listAuditorAccessGrants(
      orgId: string,
      filters: { auditorWallet?: string; entityType?: ApprovalEntity; entityId?: string },
    ): Promise<AuditorAccessGrantRecord[]> {
      return complianceRepo.listAuditorAccessGrants(db, orgId, filters);
    },

    /** Read view for an approved auditor: only runs/invoices explicitly granted to their wallet. */
    async getAuditorAccess(orgId: string, auditorWallet: string): Promise<AuditorAccessView> {
      const auditor = await complianceRepo.getAuditor(db, orgId, auditorWallet);
      if (!auditor || !auditor.approved) {
        throw new ForbiddenError("Wallet is not an approved auditor for this organization");
      }
      const grants = await complianceRepo.listAuditorAccessGrants(db, orgId, { auditorWallet });
      const payrollRuns: AuditorAccessView["payrollRuns"] = [];
      const invoices: AuditorAccessView["invoices"] = [];
      for (const grant of grants) {
        if (grant.entityType === "PAYROLL_RUN") {
          const run = await payrollRepo.getPayrollRun(db, orgId, grant.entityId);
          if (run) {
            payrollRuns.push({ ...run, payslips: await payrollRepo.listPayslips(db, run.id) });
          }
        } else if (grant.entityType === "INVOICE") {
          const invoice = await invoiceRepo.getInvoice(db, orgId, grant.entityId);
          if (invoice) invoices.push(invoice);
        }
      }
      return { orgId, auditorWallet, payrollRuns, invoices };
    },

    // --------------------------- Disclosures ---------------------------
    async createPayslipDisclosure(
      actor: AuthContext,
      membership: MembershipContext,
      runId: string,
      position: number,
      input: DisclosureInput,
    ): Promise<DisclosureRecord> {
      const run = await payrollRepo.getPayrollRun(db, membership.orgId, runId);
      if (!run) throw new NotFoundError("Payroll run not found");
      const payslip = await payrollRepo.getPayslipByPosition(db, run.id, position);
      if (!payslip) throw new NotFoundError("Payslip not found");
      if (run.status !== "EXECUTED") {
        throw new ConflictError("Payslip disclosure can only be granted after the payroll run is EXECUTED");
      }
      if (payslip.walletAddress !== actor.walletAddress) {
        throw new ForbiddenError("Only the payslip employee can grant disclosure for this payslip");
      }
      return createDisclosureRecord(actor, membership.orgId, "PAYSLIP", payslip.id, input);
    },

    async createInvoiceDisclosure(
      actor: AuthContext,
      membership: MembershipContext,
      invoiceId: string,
      input: DisclosureInput,
    ): Promise<DisclosureRecord> {
      const invoice = await invoiceRepo.getInvoice(db, membership.orgId, invoiceId);
      if (!invoice) throw new NotFoundError("Invoice not found");
      if (invoice.status !== "PAID") {
        throw new ConflictError("Invoice disclosure can only be granted after the invoice is PAID");
      }
      const vendor = invoice.vendorId ? await dirs.getVendor(db, membership.orgId, invoice.vendorId) : null;
      if (!vendor || vendor.walletAddress !== actor.walletAddress) {
        throw new ForbiddenError("Only the invoice vendor can grant disclosure for this invoice");
      }
      return createDisclosureRecord(actor, membership.orgId, "INVOICE", invoice.id, input);
    },

    async revokeDisclosure(
      actor: AuthContext,
      membership: MembershipContext,
      disclosureId: string,
      input: { txHashRevoked?: string | null },
    ): Promise<DisclosureRecord> {
      const existing = await complianceRepo.getDisclosure(db, membership.orgId, disclosureId);
      if (!existing) throw new NotFoundError("Disclosure grant not found");
      if (existing.grantorWallet !== actor.walletAddress) {
        throw new ForbiddenError("Only the grantor can revoke this disclosure");
      }
      if (existing.revokedAt) throw new ConflictError("Disclosure grant is already revoked");
      const revoked = await complianceRepo.revokeDisclosure(db, membership.orgId, disclosureId, input.txHashRevoked ?? null);
      if (!revoked) throw new ConflictError("Disclosure grant is already revoked");
      await insertAuditLog(db, {
        orgId: membership.orgId,
        actorUserId: actor.userId,
        actorWallet: actor.walletAddress,
        action: "DISCLOSURE_REVOKED",
        entityType: existing.entityType,
        entityId: existing.entityId,
        metadata: { disclosureId: existing.id, txHashRevoked: input.txHashRevoked ?? null },
      });
      return revoked;
    },

    async listOrgDisclosures(
      orgId: string,
      filters: { entityType?: DisclosureEntity; entityId?: string; limit: number; offset: number },
    ): Promise<{ items: DisclosureRecord[]; total: number }> {
      return complianceRepo.listDisclosuresForOrg(db, orgId, filters);
    },

    async listRunDisclosures(
      orgId: string,
      runId: string,
      filters: { limit: number; offset: number },
    ): Promise<{ items: DisclosureRecord[]; total: number }> {
      const run = await payrollRepo.getPayrollRun(db, orgId, runId);
      if (!run) throw new NotFoundError("Payroll run not found");
      const payslips = await payrollRepo.listPayslips(db, run.id);
      return complianceRepo.listDisclosuresForEntities(
        db,
        orgId,
        "PAYSLIP",
        payslips.map((p) => p.id),
        filters,
      );
    },

    async listGrantedDisclosures(grantorWallet: string): Promise<DisclosureRecord[]> {
      return complianceRepo.listDisclosuresByGrantor(db, grantorWallet);
    },

    async listSharedDisclosures(viewerWallet: string): Promise<DisclosureRecord[]> {
      return complianceRepo.listActiveDisclosuresForViewer(db, viewerWallet);
    },

    async isApprovedAuditor(orgId: string, walletAddress: string): Promise<boolean> {
      const auditor = await complianceRepo.getAuditor(db, orgId, walletAddress);
      return Boolean(auditor?.approved);
    },
  };
}

export type ComplianceService = ReturnType<typeof createComplianceService>;
