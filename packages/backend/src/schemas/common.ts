import { z } from "zod";
import { uuidSchema } from "../http/schema.js";

export const orgParams = z.object({ orgId: uuidSchema });

export const orgEmployeeParams = z.object({ orgId: uuidSchema, employeeId: uuidSchema });

export const orgVendorParams = z.object({ orgId: uuidSchema, vendorId: uuidSchema });

export const orgRunParams = z.object({ orgId: uuidSchema, runId: uuidSchema });

export const orgRunPayslipParams = z.object({
  orgId: uuidSchema,
  runId: uuidSchema,
  position: z.coerce.number().int().min(0).max(11),
});

export const orgInvoiceParams = z.object({ orgId: uuidSchema, invoiceId: uuidSchema });
