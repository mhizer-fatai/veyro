import { z } from "zod";
import { bytes32Schema, dateOnlySchema, paginationSchema, usernameSchema, uuidSchema } from "../http/schema.js";

// ---------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------

export const payrollRunStatusSchema = z.enum([
  "DRAFT",
  "PENDING_BUDGET_CHECK",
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
        employeeId: uuidSchema,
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

export const solvencyCheckBody = z.object({ txHash: bytes32Schema });

export const certifySolvencyBody = z.object({
  passed: z.boolean(),
  txHash: bytes32Schema,
});

export const executePayrollBody = z.object({
  txHash: bytes32Schema,
  taxEscrowHandle: bytes32Schema.optional(),
  totalNetHandle: bytes32Schema.optional(),
  totalTaxHandle: bytes32Schema.optional(),
});

export const cancelBody = z.object({ txHash: bytes32Schema.optional() });

// ---------------------------------------------------------------------------
// Bills / invoices + Get paid
// ---------------------------------------------------------------------------

export const invoiceStatusSchema = z.enum(["DRAFT", "APPROVED", "PAID", "CANCELLED"]);

export const createInvoiceBody = z.object({
  onchainInvoiceId: bytes32Schema,
  referenceHash: bytes32Schema,
  // Private salt for the salted reference commitment; stored, never returned.
  referenceSalt: bytes32Schema.optional(),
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

export const listIncomingInvoicesQuery = paginationSchema.extend({
  status: invoiceStatusSchema.optional(),
});

export const payInvoiceBody = z.object({ txHash: bytes32Schema });

export const batchPayInvoicesBody = z.object({
  invoiceIds: z.array(uuidSchema).min(1).max(50),
  txHash: bytes32Schema,
});

// ---------------------------------------------------------------------------
// Username claim (Employee)
// ---------------------------------------------------------------------------

export const claimEmployeeBody = z.object({
  username: usernameSchema,
  // Required for a pending claim. Optional in the schema only so the already-claimed
  // same wallet can retry idempotently after its single-use invite was consumed.
  inviteToken: z.string().min(32).max(128).regex(/^[A-Za-z0-9_-]+$/).optional(),
});
