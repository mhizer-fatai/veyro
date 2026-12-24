import { z } from "zod";
import { paginationSchema, uuidSchema } from "../http/schema.js";

export const orgParams = z.object({ orgId: uuidSchema });

export const orgMemberParams = z.object({ orgId: uuidSchema, userId: uuidSchema });

export const orgEmployeeParams = z.object({ orgId: uuidSchema, employeeId: uuidSchema });

export const orgVendorParams = z.object({ orgId: uuidSchema, vendorId: uuidSchema });

export const orgRunParams = z.object({ orgId: uuidSchema, runId: uuidSchema });

export const orgRunPayslipParams = z.object({
  orgId: uuidSchema,
  runId: uuidSchema,
  position: z.coerce.number().int().min(0).max(11),
});

export const orgInvoiceParams = z.object({ orgId: uuidSchema, invoiceId: uuidSchema });

export const orgApprovalParams = z.object({ orgId: uuidSchema, approvalId: uuidSchema });

export const orgDisclosureParams = z.object({ orgId: uuidSchema, disclosureId: uuidSchema });

export const orgAuditorWalletParams = z.object({ orgId: uuidSchema, wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/, "must be a 20-byte hex address").transform((v) => v.toLowerCase()) });

export type OrgParams = z.infer<typeof orgParams>;

export { paginationSchema };
