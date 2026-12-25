import { z } from "zod";
import {
  bytes32Schema,
  dateOnlySchema,
  isoDateTimeSchema,
  paginationSchema,
  uuidSchema,
  walletSchema,
} from "../http/schema.js";

// ---------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------

export const payrollRunStatusSchema = z.enum([
  "DRAFT",
  "PENDING_BUDGET_CHECK",
  "AWAITING_APPROVAL",
  "CERTIFIED",
  "EXECUTED",
  "CANCELLED",
]);

export const createPayrollRunBody = z.object({
  onchainRunId: bytes32Schema,
  label: z.string().trim().min(1).max(120),
  periodStart: dateOnlySchema.nullable().optional(),
  periodEnd: dateOnlySchema.nullable().optional(),
  txHashCreated: bytes32Schema.optional(),
  totalGrossHandle: bytes32Schema.optional(),
  totalTaxHandle: bytes32Schema.optional(),
  totalNetHandle: bytes32Schema.optional(),
  withinBudgetHandle: bytes32Schema.optional(),
  payslips: z
    .array(
      z.object({
        employeeId: uuidSchema.optional(),
        walletAddress: walletSchema,
        taxBps: z.number().int().min(0).max(10000),
        grossHandle: bytes32Schema,
        taxHandle: bytes32Schema,
        netHandle: bytes32Schema,
      }),
    )
    .min(1)
    .max(12),
});

export const listPayrollRunsQuery = paginationSchema.extend({
  status: payrollRunStatusSchema.optional(),
});

export const budgetCheckBody = z.object({ txHash: bytes32Schema });

export const certifyBudgetBody = z.object({
  passed: z.boolean(),
  txHash: bytes32Schema,
  withinBudgetHandle: bytes32Schema.optional(),
});

export const executePayrollBody = z.object({
  txHash: bytes32Schema,
  taxEscrowHandle: bytes32Schema.optional(),
  totalNetHandle: bytes32Schema.optional(),
  totalTaxHandle: bytes32Schema.optional(),
});

export const cancelBody = z.object({ txHash: bytes32Schema.optional() });

export const auditorGrantBody = z.object({
  auditorWallet: walletSchema,
  txHash: bytes32Schema,
});

export const disclosureBody = z.object({
  onchainGrantId: bytes32Schema,
  viewerWallet: walletSchema,
  label: z.string().trim().min(1).max(120).optional(),
  expiresAt: isoDateTimeSchema,
  txHashGranted: bytes32Schema.optional(),
});

export const revokeDisclosureBody = z.object({ txHashRevoked: bytes32Schema.optional() });

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export const invoiceStatusSchema = z.enum(["DRAFT", "PENDING_APPROVAL", "APPROVED", "PAID", "CANCELLED"]);

export const createInvoiceBody = z.object({
  onchainInvoiceId: bytes32Schema,
  referenceHash: bytes32Schema,
  invoiceNumber: z.string().trim().min(1).max(60),
  vendorId: uuidSchema,
  poNumber: z.string().trim().min(1).max(60).optional(),
  dueDate: dateOnlySchema.optional(),
  whtBps: z.number().int().min(0).max(10000).optional(),
  amountHandle: bytes32Schema.optional(),
  whtHandle: bytes32Schema.optional(),
  netHandle: bytes32Schema.optional(),
  txHashCreated: bytes32Schema.optional(),
  attachment: z
    .object({
      ciphertextBase64: z.string().min(1),
      ivBase64: z.string().min(1),
      sha256: bytes32Schema,
    })
    .optional(),
});

export const listInvoicesQuery = paginationSchema.extend({
  status: invoiceStatusSchema.optional(),
  vendorId: uuidSchema.optional(),
});

export const payInvoiceBody = z.object({ txHash: bytes32Schema });

export const batchPayInvoicesBody = z.object({
  invoiceIds: z.array(uuidSchema).min(1).max(50),
  txHash: bytes32Schema,
});

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------

export const approvalStatusSchema = z.enum(["PENDING", "APPROVED", "REJECTED"]);
export const approvalEntitySchema = z.enum(["PAYROLL_RUN", "INVOICE"]);

export const listApprovalsQuery = paginationSchema.extend({
  status: approvalStatusSchema.optional(),
  entityType: approvalEntitySchema.optional(),
  entityId: uuidSchema.optional(),
});

export const approvalDecisionBody = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().max(500).optional(),
});

// ---------------------------------------------------------------------------
// Compliance: auditors, access grants, disclosures, audit log
// ---------------------------------------------------------------------------

export const addAuditorBody = z.object({
  auditorWallet: walletSchema,
  displayName: z.string().trim().min(1).max(120).optional(),
  firm: z.string().trim().min(1).max(120).optional(),
  txHashSet: bytes32Schema.optional(),
});

export const updateAuditorBody = z
  .object({
    approved: z.boolean().optional(),
    displayName: z.string().trim().min(1).max(120).optional(),
    firm: z.string().trim().min(1).max(120).optional(),
    txHashSet: bytes32Schema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "At least one field must be provided" });

export const disclosureEntitySchema = z.enum(["PAYSLIP", "INVOICE"]);

export const listAuditorGrantsQuery = z.object({
  auditorWallet: walletSchema.optional(),
  entityType: approvalEntitySchema.optional(),
  entityId: uuidSchema.optional(),
});

export const listDisclosuresQuery = paginationSchema.extend({
  entityType: disclosureEntitySchema.optional(),
  entityId: uuidSchema.optional(),
});

export const auditLogQuery = paginationSchema.extend({
  action: z.string().trim().min(1).max(80).optional(),
  entityType: z.string().trim().min(1).max(40).optional(),
  entityId: z.string().trim().min(1).max(80).optional(),
});
