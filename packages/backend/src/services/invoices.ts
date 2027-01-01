import { encodePacked, getAddress, keccak256, type Address, type Hex } from "viem";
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
import type { ChainVerifier, InvoicePaidEvent } from "./chain-verifier.js";
import { resolveVaultAddress } from "./vault-address.js";

const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MiB E2EE blob

/** Domain separator for salted invoice-reference commitments. Keep in sync with the web client. */
export const INVOICE_REFERENCE_DOMAIN = "veyro.invoice-reference.v1";

export function invoiceReferenceCommitment(input: {
  salt: string;
  vendorWallet: string;
  invoiceNumber: string;
  dueDate?: string | null;
}): string {
  return keccak256(
    encodePacked(
      ["string", "address", "string", "string", "bytes32"],
      [
        INVOICE_REFERENCE_DOMAIN,
        getAddress(input.vendorWallet) as Address,
        input.invoiceNumber.trim(),
        input.dueDate ?? "",
        input.salt as Hex,
      ],
    ),
  );
}

function decodeBase64Strict(value: string, field: string): Buffer {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new BadRequestError(`${field} must be valid base64`);
  }
  return Buffer.from(value, "base64");
}

export interface CreateInvoiceInput {
  onchainInvoiceId: string;
  referenceHash: string;
  referenceSalt?: string | null;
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
export function createInvoicesService(db: Db, deps: { verifier: ChainVerifier }) {
  const { verifier } = deps;

  return {
    async createInvoice(actor: AuthContext, membership: MembershipContext, input: CreateInvoiceInput): Promise<InvoiceRecord> {
      const vendor = await dirs.getVendor(db, membership.orgId, input.vendorId);
      if (!vendor) throw new NotFoundError("Business partner not found");
      if (vendor.status !== "ACTIVE") throw new BadRequestError("Business partner is not active");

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

      // If the client supplies the private salt, prove the public reference is
      // the salted commitment (not an unsalted/guessable invoice-number hash).
      // Legacy/random references without a salt remain accepted for recovery
      // flows where the original salt is unavailable.
      if (input.referenceSalt) {
        if (!vendor.walletAddress) {
          throw new BadRequestError("Business partner wallet is required to verify the invoice reference commitment");
        }
        const expected = invoiceReferenceCommitment({
          salt: input.referenceSalt,
          vendorWallet: vendor.walletAddress,
          invoiceNumber: input.invoiceNumber,
          dueDate: input.dueDate ?? null,
        });
        if (expected.toLowerCase() !== input.referenceHash.toLowerCase()) {
          throw new BadRequestError("Invoice reference commitment does not match the private salt");
        }
      }

      try {
        return await db.transaction(async (tx) => {
          // When the bill says it came from a transaction, its handles are read from that
          // transaction's InvoiceCreated event on the business's own bills vault.
          const created = input.txHashCreated
            ? await verifier.verifyInvoiceCreated(
                input.txHashCreated,
                await resolveVaultAddress(tx, membership.orgId, "invoice"),
                input.onchainInvoiceId,
              )
            : {};
          const invoice = await invoiceRepo.createInvoice(tx, {
            orgId: membership.orgId,
            vendorId: vendor.id,
            onchainInvoiceId: input.onchainInvoiceId,
            referenceHash: input.referenceHash,
            referenceSalt: input.referenceSalt ?? null,
            invoiceNumber: input.invoiceNumber,
            poNumber: input.poNumber ?? null,
            dueDate: input.dueDate ?? null,
            whtBps,
            createdBy: actor.userId,
            amountHandle: created.amountHandle ?? input.amountHandle ?? null,
            whtHandle: created.whtHandle ?? input.whtHandle ?? null,
            netHandle: created.netHandle ?? input.netHandle ?? null,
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
          metadata: { vendorId: invoice.vendorId },
        });
        return updated!;
      });
    },

    async recordSolvencyCheck(actor: AuthContext, orgId: string, invoiceId: string, input: { txHash: string }): Promise<InvoiceRecord> {
      return db.transaction(async (tx) => {
        const invoice = await invoiceRepo.getInvoice(tx, orgId, invoiceId);
        if (!invoice) throw new NotFoundError("Invoice not found");
        if (invoice.status !== "APPROVED") throw new ConflictError(`requestSolvencyCheck requires a confirmed bill (current status: ${invoice.status})`);
        if (invoice.solvencyPassed === true) throw new ConflictError("Solvency has already passed for this bill");
        await verifier.verifySolvencyCheckRequested(input.txHash, await resolveVaultAddress(tx, orgId, "invoice"), "invoice", invoice.onchainInvoiceId);
        const updated = await invoiceRepo.updateInvoice(tx, orgId, invoice.id, { txHashSolvencyRequested: input.txHash });
        await insertAuditLog(tx, { orgId, actorUserId: actor.userId, actorWallet: actor.walletAddress, action: "INVOICE_SOLVENCY_CHECK_REQUESTED", entityType: "INVOICE", entityId: invoice.id, metadata: { txHash: input.txHash } });
        return updated!;
      });
    },

    async recordCertifySolvency(actor: AuthContext, orgId: string, invoiceId: string, input: { passed: boolean; txHash: string }): Promise<InvoiceRecord> {
      return db.transaction(async (tx) => {
        const invoice = await invoiceRepo.getInvoice(tx, orgId, invoiceId);
        if (!invoice) throw new NotFoundError("Invoice not found");
        if (invoice.status !== "APPROVED") throw new ConflictError(`certifySolvency requires a confirmed bill (current status: ${invoice.status})`);
        if (invoice.solvencyPassed === true) throw new ConflictError("Solvency has already passed for this bill");
        await verifier.verifySolvencyCertified(input.txHash, await resolveVaultAddress(tx, orgId, "invoice"), "invoice", invoice.onchainInvoiceId, input.passed);
        const updated = await invoiceRepo.updateInvoice(tx, orgId, invoice.id, { solvencyPassed: input.passed, txHashSolvencyCertified: input.txHash });
        await insertAuditLog(tx, { orgId, actorUserId: actor.userId, actorWallet: actor.walletAddress, action: "INVOICE_SOLVENCY_CERTIFIED", entityType: "INVOICE", entityId: invoice.id, metadata: { passed: input.passed, txHash: input.txHash } });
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
        // PAID only after the business's own bills vault emitted InvoicePaid for this bill.
        const paid = await verifier.verifyInvoicePaid(
          input.txHash,
          await resolveVaultAddress(tx, orgId, "invoice"),
          invoice.onchainInvoiceId,
        );
        const updated = await invoiceRepo.updateInvoice(tx, orgId, invoice.id, {
          status: "PAID",
          txHashPaid: input.txHash,
          paidAt: paid.timestamp ? new Date(paid.timestamp * 1000).toISOString() : new Date().toISOString(),
          netHandle: paid.netHandle ?? invoice.netHandle,
          whtHandle: paid.whtHandle ?? invoice.whtHandle,
        });
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "INVOICE_PAID",
          entityType: "INVOICE",
          entityId: invoice.id,
          metadata: { txHash: input.txHash },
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
        // One batch transaction must have emitted InvoicePaid for every bill in the batch;
        // if any bill is missing its event the whole batch is rejected and nothing changes.
        const vault = await resolveVaultAddress(tx, orgId, "invoice");
        const proofs: InvoicePaidEvent[] = [];
        for (const invoice of invoices) {
          proofs.push(await verifier.verifyInvoicePaid(input.txHash, vault, invoice.onchainInvoiceId));
        }
        const now = new Date().toISOString();
        const paid: InvoiceRecord[] = [];
        for (let i = 0; i < invoices.length; i += 1) {
          const invoice = invoices[i]!;
          const proof = proofs[i]!;
          const updated = await invoiceRepo.updateInvoice(tx, orgId, invoice.id, {
            status: "PAID",
            txHashPaid: input.txHash,
            paidAt: proof.timestamp ? new Date(proof.timestamp * 1000).toISOString() : now,
            netHandle: proof.netHandle ?? invoice.netHandle,
            whtHandle: proof.whtHandle ?? invoice.whtHandle,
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
        if (input.txHash) {
          await verifier.verifyInvoiceCancelled(
            input.txHash,
            await resolveVaultAddress(tx, membership.orgId, "invoice"),
            invoice.onchainInvoiceId,
          );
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
