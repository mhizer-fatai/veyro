import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "./organizations.js";
import { BadRequestError, ConflictError, NotFoundError, isUniqueViolation } from "../errors.js";
import * as invoiceRepo from "../repositories/invoices.js";
import type {
  IncomingInvoiceRecord,
  IncomingInvoiceSummary,
  InvoiceRecord,
  InvoiceStatus,
} from "../repositories/invoices.js";
import * as dirs from "../repositories/directories.js";
import { insertAuditLog } from "../repositories/audit.js";

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MiB E2EE blob

function decodeBase64Strict(value: string, field: string): Buffer {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new BadRequestError(`${field} must be valid base64`);
  }
  return Buffer.from(value, "base64");
}

export interface CreateInvoiceInput {
  onchainInvoiceId: string;
  referenceHash: string;
  invoiceNumber: string;
  vendorId: string;
  poNumber?: string | null;
  dueDate?: string | null;
  whtBps?: number;
  amountHandle?: string | null;
  whtHandle?: string | null;
  netHandle?: string | null;
  txHashCreated?: string | null;
  attachment?: { ciphertextBase64: string; ivBase64: string; sha256: string } | null;
}

export interface InvoiceWithAttachment extends InvoiceRecord {
  attachment: { ciphertextBase64: string; ivBase64: string; sha256: string | null } | null;
}

/**
 * Bills (outbound supplier invoices) + Get paid (the same invoices seen by the
 * supplier business). One owner confirms DRAFT → APPROVED ("Ready to pay").
 */
export function createInvoicesService(db: Db) {
  return {
    async createInvoice(actor: AuthContext, membership: MembershipContext, input: CreateInvoiceInput): Promise<InvoiceRecord> {
      const vendor = await dirs.getVendor(db, membership.orgId, input.vendorId);
      if (!vendor) throw new NotFoundError("Supplier not found");
      if (vendor.status !== "ACTIVE") throw new BadRequestError("Supplier is not active");

      let ciphertext: Buffer | null = null;
      let iv: Buffer | null = null;
      let sha256: string | null = null;
      if (input.attachment) {
        ciphertext = decodeBase64Strict(input.attachment.ciphertextBase64, "attachment.ciphertextBase64");
        iv = decodeBase64Strict(input.attachment.ivBase64, "attachment.ivBase64");
        if (ciphertext.length === 0) throw new BadRequestError("attachment ciphertext must not be empty");
        if (ciphertext.length > MAX_ATTACHMENT_BYTES) throw new BadRequestError("attachment exceeds 5 MiB limit");
        if (iv.length !== 12) throw new BadRequestError("attachment IV must be 12 bytes (AES-256-GCM)");
        sha256 = input.attachment.sha256;
      }

      const whtBps = input.whtBps ?? vendor.whtBps;

      try {
        return await db.transaction(async (tx) => {
          const invoice = await invoiceRepo.createInvoice(tx, {
            orgId: membership.orgId,
            vendorId: vendor.id,
            onchainInvoiceId: input.onchainInvoiceId,
            referenceHash: input.referenceHash,
            invoiceNumber: input.invoiceNumber,
            poNumber: input.poNumber ?? null,
            dueDate: input.dueDate ?? null,
            whtBps,
            createdBy: actor.userId,
            amountHandle: input.amountHandle ?? null,
            whtHandle: input.whtHandle ?? null,
            netHandle: input.netHandle ?? null,
            txHashCreated: input.txHashCreated ?? null,
            attachmentCiphertext: ciphertext,
            attachmentIv: iv,
            attachmentSha256: sha256,
          });
          await insertAuditLog(tx, {
            orgId: membership.orgId,
            actorUserId: actor.userId,
            actorWallet: actor.walletAddress,
            action: "INVOICE_CREATED",
            entityType: "INVOICE",
            entityId: invoice.id,
            metadata: {
              invoiceNumber: invoice.invoiceNumber,
              vendorId: vendor.id,
              supplierOrgId: vendor.supplierOrgId,
              onchainInvoiceId: invoice.onchainInvoiceId,
              hasAttachment: ciphertext !== null,
            },
          });
          return invoice;
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictError("An invoice with this number or on-chain invoice id already exists");
        }
        throw err;
      }
    },

    async getInvoice(orgId: string, invoiceId: string, includeAttachment: boolean): Promise<InvoiceWithAttachment> {
      const invoice = await invoiceRepo.getInvoice(db, orgId, invoiceId);
      if (!invoice) throw new NotFoundError("Invoice not found");
      const attachment = includeAttachment ? await invoiceRepo.getInvoiceAttachment(db, orgId, invoice.id) : null;
      return { ...invoice, attachment: includeAttachment ? attachment : null };
    },

    async listInvoices(
      orgId: string,
      filters: { status?: InvoiceStatus; vendorId?: string; limit: number; offset: number },
    ): Promise<{ items: InvoiceRecord[]; total: number }> {
      return invoiceRepo.listInvoices(db, orgId, filters);
    },

    /** Single-owner Review & confirm: DRAFT → APPROVED ("Ready to pay"). */
    async confirmInvoice(actor: AuthContext, membership: MembershipContext, invoiceId: string): Promise<InvoiceRecord> {
      return db.transaction(async (tx) => {
        const invoice = await invoiceRepo.getInvoice(tx, membership.orgId, invoiceId);
        if (!invoice) throw new NotFoundError("Invoice not found");
        if (invoice.status !== "DRAFT") {
          throw new ConflictError(`Only DRAFT bills can be confirmed (current status: ${invoice.status})`);
        }
        const updated = await invoiceRepo.updateInvoice(tx, membership.orgId, invoice.id, {
          status: "APPROVED",
          confirmedBy: actor.userId,
        });
        await insertAuditLog(tx, {
          orgId: membership.orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "INVOICE_CONFIRMED",
          entityType: "INVOICE",
          entityId: invoice.id,
          metadata: { invoiceNumber: invoice.invoiceNumber, vendorId: invoice.vendorId },
        });
        return updated!;
      });
    },

    async recordPay(actor: AuthContext, orgId: string, invoiceId: string, input: { txHash: string }): Promise<InvoiceRecord> {
      return db.transaction(async (tx) => {
        const invoice = await invoiceRepo.getInvoice(tx, orgId, invoiceId);
        if (!invoice) throw new NotFoundError("Invoice not found");
        if (invoice.status !== "APPROVED") {
          throw new ConflictError(`Only confirmed bills can be paid (current status: ${invoice.status})`);
        }
        const updated = await invoiceRepo.updateInvoice(tx, orgId, invoice.id, {
          status: "PAID",
          txHashPaid: input.txHash,
          paidAt: new Date().toISOString(),
        });
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "INVOICE_PAID",
          entityType: "INVOICE",
          entityId: invoice.id,
          metadata: { txHash: input.txHash, invoiceNumber: invoice.invoiceNumber },
        });
        return updated!;
      });
    },

    async recordBatchPay(
      actor: AuthContext,
      orgId: string,
      input: { invoiceIds: string[]; txHash: string },
    ): Promise<InvoiceRecord[]> {
      const uniqueIds = [...new Set(input.invoiceIds)];
      if (uniqueIds.length === 0) throw new BadRequestError("invoiceIds must not be empty");
      if (uniqueIds.length !== input.invoiceIds.length) throw new BadRequestError("invoiceIds contains duplicates");

      return db.transaction(async (tx) => {
        const invoices: InvoiceRecord[] = [];
        for (const invoiceId of uniqueIds) {
          const invoice = await invoiceRepo.getInvoice(tx, orgId, invoiceId);
          if (!invoice) throw new NotFoundError(`Invoice ${invoiceId} not found`);
          if (invoice.status !== "APPROVED") {
            throw new ConflictError(
              `Invoice ${invoice.invoiceNumber} is ${invoice.status}; all bills in a batch must be confirmed first`,
            );
          }
          invoices.push(invoice);
        }
        const paidAt = new Date().toISOString();
        const paid: InvoiceRecord[] = [];
        for (const invoice of invoices) {
          const updated = await invoiceRepo.updateInvoice(tx, orgId, invoice.id, {
            status: "PAID",
            txHashPaid: input.txHash,
            paidAt,
          });
          paid.push(updated!);
        }
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "INVOICES_BATCH_PAID",
          entityType: "INVOICE",
          entityId: null,
          metadata: { invoiceIds: uniqueIds, txHash: input.txHash, count: uniqueIds.length },
        });
        return paid;
      });
    },

    async recordCancel(
      actor: AuthContext,
      membership: MembershipContext,
      invoiceId: string,
      input: { txHash?: string | null },
    ): Promise<InvoiceRecord> {
      return db.transaction(async (tx) => {
        const invoice = await invoiceRepo.getInvoice(tx, membership.orgId, invoiceId);
        if (!invoice) throw new NotFoundError("Invoice not found");
        const cancellable: InvoiceStatus[] = ["DRAFT", "APPROVED"];
        if (!cancellable.includes(invoice.status)) {
          throw new ConflictError(`Invoice cannot be cancelled from status ${invoice.status}`);
        }
        const updated = await invoiceRepo.updateInvoice(tx, membership.orgId, invoice.id, {
          status: "CANCELLED",
          txHashCancelled: input.txHash ?? null,
        });
        await insertAuditLog(tx, {
          orgId: membership.orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "INVOICE_CANCELLED",
          entityType: "INVOICE",
          entityId: invoice.id,
          metadata: { txHash: input.txHash ?? null, previousStatus: invoice.status },
        });
        return updated!;
      });
    },

    // -------------------------------- Get paid --------------------------------
    async listIncomingInvoices(
      orgId: string,
      filters: { status?: InvoiceStatus; limit: number; offset: number },
    ): Promise<{ items: IncomingInvoiceRecord[]; total: number; summary: IncomingInvoiceSummary }> {
      return invoiceRepo.listIncomingInvoices(db, orgId, filters);
    },

    async getIncomingInvoice(orgId: string, invoiceId: string): Promise<IncomingInvoiceRecord> {
      const invoice = await invoiceRepo.getIncomingInvoice(db, orgId, invoiceId);
      if (!invoice) throw new NotFoundError("Incoming bill not found");
      return invoice;
    },

    async getInvoiceRecord(orgId: string, invoiceId: string): Promise<InvoiceRecord | null> {
      return invoiceRepo.getInvoice(db, orgId, invoiceId);
    },
  };
}

export type InvoicesService = ReturnType<typeof createInvoicesService>;
