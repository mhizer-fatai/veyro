import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import { ConflictError, NotFoundError, isUniqueViolation } from "../errors.js";
import * as dirs from "../repositories/directories.js";
import type { EmployeeRecord, EmployeePatch, VendorRecord, VendorPatch } from "../repositories/directories.js";
import * as orgs from "../repositories/organizations.js";
import { insertAuditLog } from "../repositories/audit.js";

export interface CreateEmployeeInput {
  walletAddress: string;
  fullName: string;
  email?: string;
  countryCode?: string;
  taxId?: string;
  department?: string;
  taxTemplateCode?: "NG_PAYE" | "KE_PAYE" | "GH_PAYE" | "CONTRACTOR_0";
  taxBps: number;
}

export interface UpdateEmployeeInput {
  fullName?: string;
  email?: string | null;
  countryCode?: string;
  taxId?: string | null;
  department?: string | null;
  taxTemplateCode?: "NG_PAYE" | "KE_PAYE" | "GH_PAYE" | "CONTRACTOR_0";
  taxBps?: number;
  status?: "ACTIVE" | "INACTIVE" | "TERMINATED";
}

export interface CreateVendorInput {
  legalName: string;
  walletAddress: string;
  countryCode?: string;
  taxId?: string;
  whtBps?: number;
  paymentTermsDays?: number;
  contactEmail?: string;
}

export interface UpdateVendorInput {
  legalName?: string;
  countryCode?: string;
  taxId?: string | null;
  whtBps?: number;
  paymentTermsDays?: number;
  contactEmail?: string | null;
  status?: "ACTIVE" | "INACTIVE" | "SUSPENDED";
}

export function createDirectoriesService(db: Db) {
  return {
    // ----------------------------- Employees -----------------------------
    async listEmployees(
      orgId: string,
      filters: { status?: string; search?: string; limit: number; offset: number },
    ): Promise<{ items: EmployeeRecord[]; total: number }> {
      return dirs.listEmployees(db, orgId, filters);
    },

    async getEmployee(orgId: string, employeeId: string): Promise<EmployeeRecord> {
      const employee = await dirs.getEmployee(db, orgId, employeeId);
      if (!employee) throw new NotFoundError("Employee not found");
      return employee;
    },

    async createEmployee(actor: AuthContext, orgId: string, input: CreateEmployeeInput): Promise<EmployeeRecord> {
      try {
        return await db.transaction(async (tx) => {
          const user = await orgs.findOrCreateUserByWallet(tx, input.walletAddress);
          const existingMember = await orgs.getMember(tx, orgId, user.id);
          if (!existingMember) {
            await orgs.addMember(tx, {
              orgId,
              userId: user.id,
              role: "WORKER",
              invitedBy: actor.userId,
              status: "ACTIVE",
            });
          }
          const employee = await dirs.createEmployee(tx, {
            orgId,
            userId: user.id,
            walletAddress: input.walletAddress,
            fullName: input.fullName,
            email: input.email ?? null,
            countryCode: (input.countryCode ?? "NG").toUpperCase(),
            taxId: input.taxId ?? null,
            department: input.department ?? null,
            taxTemplateCode: input.taxTemplateCode ?? "NG_PAYE",
            taxBps: input.taxBps,
          });
          await insertAuditLog(tx, {
            orgId,
            actorUserId: actor.userId,
            actorWallet: actor.walletAddress,
            action: "EMPLOYEE_CREATED",
            entityType: "EMPLOYEE",
            entityId: employee.id,
            metadata: { walletAddress: employee.walletAddress, taxTemplateCode: employee.taxTemplateCode },
          });
          return employee;
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictError("An employee with this wallet address already exists in this organization");
        }
        throw err;
      }
    },

    async updateEmployee(
      actor: AuthContext,
      orgId: string,
      employeeId: string,
      patch: UpdateEmployeeInput,
    ): Promise<EmployeeRecord> {
      return db.transaction(async (tx) => {
        const existing = await dirs.getEmployee(tx, orgId, employeeId);
        if (!existing) throw new NotFoundError("Employee not found");
        const repoPatch: EmployeePatch = {};
        if (patch.fullName !== undefined) repoPatch.fullName = patch.fullName;
        if (patch.email !== undefined) repoPatch.email = patch.email;
        if (patch.countryCode !== undefined) repoPatch.countryCode = patch.countryCode.toUpperCase();
        if (patch.taxId !== undefined) repoPatch.taxId = patch.taxId;
        if (patch.department !== undefined) repoPatch.department = patch.department;
        if (patch.taxTemplateCode !== undefined) repoPatch.taxTemplateCode = patch.taxTemplateCode;
        if (patch.taxBps !== undefined) repoPatch.taxBps = patch.taxBps;
        if (patch.status !== undefined) repoPatch.status = patch.status;

        const updated = await dirs.updateEmployee(tx, orgId, employeeId, repoPatch);
        if (!updated) throw new NotFoundError("Employee not found");
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "EMPLOYEE_UPDATED",
          entityType: "EMPLOYEE",
          entityId: employeeId,
          metadata: { fields: Object.keys(patch) },
        });
        return updated;
      });
    },

    // ------------------------------ Vendors ------------------------------
    async listVendors(
      orgId: string,
      filters: { status?: string; search?: string; limit: number; offset: number },
    ): Promise<{ items: VendorRecord[]; total: number }> {
      return dirs.listVendors(db, orgId, filters);
    },

    async getVendor(orgId: string, vendorId: string): Promise<VendorRecord> {
      const vendor = await dirs.getVendor(db, orgId, vendorId);
      if (!vendor) throw new NotFoundError("Vendor not found");
      return vendor;
    },

    async createVendor(actor: AuthContext, orgId: string, input: CreateVendorInput): Promise<VendorRecord> {
      try {
        return await db.transaction(async (tx) => {
          const user = await orgs.findOrCreateUserByWallet(tx, input.walletAddress);
          const existingMember = await orgs.getMember(tx, orgId, user.id);
          if (!existingMember) {
            await orgs.addMember(tx, {
              orgId,
              userId: user.id,
              role: "VENDOR",
              invitedBy: actor.userId,
              status: "ACTIVE",
            });
          }
          const vendor = await dirs.createVendor(tx, {
            orgId,
            legalName: input.legalName,
            walletAddress: input.walletAddress,
            countryCode: (input.countryCode ?? "NG").toUpperCase(),
            taxId: input.taxId ?? null,
            whtBps: input.whtBps ?? 500,
            paymentTermsDays: input.paymentTermsDays ?? 30,
            contactEmail: input.contactEmail ?? null,
          });
          await insertAuditLog(tx, {
            orgId,
            actorUserId: actor.userId,
            actorWallet: actor.walletAddress,
            action: "VENDOR_CREATED",
            entityType: "VENDOR",
            entityId: vendor.id,
            metadata: { walletAddress: vendor.walletAddress, whtBps: vendor.whtBps },
          });
          return vendor;
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictError("A vendor with this wallet address already exists in this organization");
        }
        throw err;
      }
    },

    async updateVendor(
      actor: AuthContext,
      orgId: string,
      vendorId: string,
      patch: UpdateVendorInput,
    ): Promise<VendorRecord> {
      return db.transaction(async (tx) => {
        const existing = await dirs.getVendor(tx, orgId, vendorId);
        if (!existing) throw new NotFoundError("Vendor not found");
        const repoPatch: VendorPatch = {};
        if (patch.legalName !== undefined) repoPatch.legalName = patch.legalName;
        if (patch.countryCode !== undefined) repoPatch.countryCode = patch.countryCode.toUpperCase();
        if (patch.taxId !== undefined) repoPatch.taxId = patch.taxId;
        if (patch.whtBps !== undefined) repoPatch.whtBps = patch.whtBps;
        if (patch.paymentTermsDays !== undefined) repoPatch.paymentTermsDays = patch.paymentTermsDays;
        if (patch.contactEmail !== undefined) repoPatch.contactEmail = patch.contactEmail;
        if (patch.status !== undefined) repoPatch.status = patch.status;

        const updated = await dirs.updateVendor(tx, orgId, vendorId, repoPatch);
        if (!updated) throw new NotFoundError("Vendor not found");
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "VENDOR_UPDATED",
          entityType: "VENDOR",
          entityId: vendorId,
          metadata: { fields: Object.keys(patch) },
        });
        return updated;
      });
    },
  };
}

export type DirectoriesService = ReturnType<typeof createDirectoriesService>;
