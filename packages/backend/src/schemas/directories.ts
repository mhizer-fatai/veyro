import { z } from "zod";
import { paginationSchema, walletSchema } from "../http/schema.js";

export const listDirectoryQuery = paginationSchema.extend({
  status: z.string().trim().min(1).max(30).optional(),
  search: z.string().trim().min(1).max(80).optional(),
});

export const taxTemplateCodeSchema = z.enum(["NG_PAYE", "KE_PAYE", "GH_PAYE", "CONTRACTOR_0"]);

export const createEmployeeBody = z.object({
  walletAddress: walletSchema,
  fullName: z.string().trim().min(1).max(120),
  email: z.string().email().max(200).optional(),
  countryCode: z
    .string()
    .regex(/^[A-Za-z]{2}$/, "countryCode must be a 2-letter ISO code")
    .optional(),
  taxId: z.string().trim().min(1).max(60).optional(),
  department: z.string().trim().min(1).max(80).optional(),
  taxTemplateCode: taxTemplateCodeSchema.optional(),
  taxBps: z.number().int().min(0).max(10000),
});

export const updateEmployeeBody = z
  .object({
    fullName: z.string().trim().min(1).max(120).optional(),
    email: z.string().email().max(200).nullable().optional(),
    countryCode: z
      .string()
      .regex(/^[A-Za-z]{2}$/, "countryCode must be a 2-letter ISO code")
      .optional(),
    taxId: z.string().trim().min(1).max(60).nullable().optional(),
    department: z.string().trim().min(1).max(80).nullable().optional(),
    taxTemplateCode: taxTemplateCodeSchema.optional(),
    taxBps: z.number().int().min(0).max(10000).optional(),
    status: z.enum(["ACTIVE", "INACTIVE", "TERMINATED"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "At least one field must be provided" });

export const createVendorBody = z.object({
  legalName: z.string().trim().min(1).max(160),
  walletAddress: walletSchema,
  countryCode: z
    .string()
    .regex(/^[A-Za-z]{2}$/, "countryCode must be a 2-letter ISO code")
    .optional(),
  taxId: z.string().trim().min(1).max(60).optional(),
  whtBps: z.number().int().min(0).max(10000).optional(),
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
  contactEmail: z.string().email().max(200).optional(),
});

export const updateVendorBody = z
  .object({
    legalName: z.string().trim().min(1).max(160).optional(),
    countryCode: z
      .string()
      .regex(/^[A-Za-z]{2}$/, "countryCode must be a 2-letter ISO code")
      .optional(),
    taxId: z.string().trim().min(1).max(60).nullable().optional(),
    whtBps: z.number().int().min(0).max(10000).optional(),
    paymentTermsDays: z.number().int().min(0).max(365).optional(),
    contactEmail: z.string().email().max(200).nullable().optional(),
    status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "At least one field must be provided" });
