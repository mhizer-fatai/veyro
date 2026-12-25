import { z } from "zod";
import { walletSchema } from "../http/schema.js";

export const orgRoleSchema = z.enum(["OWNER", "APPROVER", "OPS_ADMIN", "WORKER", "VENDOR", "AUDITOR"]);

export const createOrgBody = z.object({
  name: z.string().trim().min(1).max(120),
  countryCode: z
    .string()
    .regex(/^[A-Za-z]{2}$/, "countryCode must be a 2-letter ISO code")
    .optional(),
  baseCurrency: z.enum(["USDC", "USDT", "USD"]).optional(),
});

export const updateOrgBody = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    countryCode: z
      .string()
      .regex(/^[A-Za-z]{2}$/, "countryCode must be a 2-letter ISO code")
      .optional(),
    kybStatus: z.string().trim().min(1).max(40).optional(),
    baseCurrency: z.string().trim().min(1).max(12).optional(),
    payrollVaultAddress: walletSchema.nullable().optional(),
    invoicePayAddress: walletSchema.nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "At least one field must be provided" });

export const addMemberBody = z.object({
  walletAddress: walletSchema,
  role: orgRoleSchema,
});

export const updateMemberBody = z
  .object({
    role: orgRoleSchema.optional(),
    status: z.enum(["ACTIVE", "INVITED", "REVOKED"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "At least one of role or status must be provided" });
