import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import {
  BadRequestError,
  BusinessNotFoundError,
  ConflictError,
  NotFoundError,
  UsernameTakenError,
  isUniqueViolation,
} from "../errors.js";
import * as dirs from "../repositories/directories.js";
import type {
  CreateEmployeeInput as RepoCreateEmployeeInput,
  EmployeePatch,
  EmployeeProfileRecord,
  EmployeeRecord,
  VendorPatch,
  VendorRecord,
} from "../repositories/directories.js";
import * as orgs from "../repositories/organizations.js";
import * as usernames from "../repositories/usernames.js";
import * as claimInvites from "../repositories/claim-invites.js";
import { issueClaimInvite, type IssuedClaimInvite } from "./claim-invites.js";
import { insertAuditLog } from "../repositories/audit.js";

export interface CreateEmployeeInput {
  username: string;
  fullName: string;
  email?: string;
  countryCode?: string;
  taxId?: string;
  department?: string;
  taxTemplateCode?: "NG_PAYE" | "KE_PAYE" | "GH_PAYE" | "CONTRACTOR_0";
  taxBps: number;
}

export interface UpdateEmployeeInput {
  username?: string;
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
  businessUsername: string;
  whtBps?: number;
  paymentTermsDays?: number;
  contactEmail?: string;
}

export interface UpdateVendorInput {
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

    async listEmployeeProfilesForUser(userId: string): Promise<EmployeeProfileRecord[]> {
      return dirs.listEmployeeProfilesByUser(db, userId);
    },

    async createEmployee(
      actor: AuthContext,
      orgId: string,
      input: CreateEmployeeInput,
    ): Promise<{ employee: EmployeeRecord; invite: IssuedClaimInvite }> {
      try {
        return await db.transaction(async (tx) => {
          await usernames.createUsername(tx, { username: input.username, accountType: "EMPLOYEE" });
          const repoInput: RepoCreateEmployeeInput = {
            orgId,
            username: input.username,
            fullName: input.fullName,
            email: input.email ?? null,
            countryCode: (input.countryCode ?? "NG").toUpperCase(),
            taxId: input.taxId ?? null,
            department: input.department ?? null,
            taxTemplateCode: input.taxTemplateCode ?? "NG_PAYE",
            taxBps: input.taxBps,
          };
          const employee = await dirs.createEmployee(tx, repoInput);
          const invite = await issueClaimInvite(tx, { employeeId: employee.id, orgId, createdBy: actor.userId });
          await insertAuditLog(tx, {
            orgId,
            actorUserId: actor.userId,
            actorWallet: actor.walletAddress,
            action: "EMPLOYEE_CREATED",
            entityType: "EMPLOYEE",
            entityId: employee.id,
            metadata: { username: employee.username, taxTemplateCode: employee.taxTemplateCode },
          });
          return { employee, invite };
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new UsernameTakenError(input.username);
        throw err;
      }
    },

    async updateEmployee(
      actor: AuthContext,
      orgId: string,
      employeeId: string,
      patch: UpdateEmployeeInput,
    ): Promise<EmployeeRecord> {
      try {
        return await db.transaction(async (tx) => {
          const existing = await dirs.getEmployee(tx, orgId, employeeId);
          if (!existing) throw new NotFoundError("Employee not found");

          const repoPatch: EmployeePatch = {};
          if (patch.username !== undefined && patch.username !== existing.username) {
            if (existing.userId) {
              throw new ConflictError("This username has already been claimed. Release the claim before changing it.");
            }
            const renamed = await usernames.renameUsername(tx, existing.username, patch.username);
            if (!renamed) throw new ConflictError("Username cannot be updated right now");
            repoPatch.username = patch.username;
          }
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
          if (repoPatch.username !== undefined || (patch.status !== undefined && patch.status !== "ACTIVE")) {
            await claimInvites.revokeActiveClaimInvites(tx, employeeId);
          }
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
      } catch (err) {
        if (isUniqueViolation(err)) throw new UsernameTakenError(patch.username ?? "");
        throw err;
      }
    },

    /** Unlinks the claimant's wallet and returns the employee to PENDING_CLAIM. */
    async releaseEmployeeClaim(actor: AuthContext, orgId: string, employeeId: string): Promise<EmployeeRecord> {
      return db.transaction(async (tx) => {
        const existing = await dirs.getEmployee(tx, orgId, employeeId);
        if (!existing) throw new NotFoundError("Employee not found");
        if (!existing.userId) throw new ConflictError("This employee has not claimed their username yet");
        const updated = await dirs.releaseEmployeeClaim(tx, orgId, employeeId);
        if (!updated) throw new NotFoundError("Employee not found");
        await usernames.releaseUsernameClaim(tx, existing.username);
        await claimInvites.revokeActiveClaimInvites(tx, employeeId);
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "EMPLOYEE_CLAIM_RELEASED",
          entityType: "EMPLOYEE",
          entityId: employeeId,
          metadata: { username: existing.username },
        });
        return updated;
      });
    },

    /** Issues/reissues the single-use invite that lets an employee bind a wallet. */
    async issueEmployeeClaimInvite(
      actor: AuthContext,
      orgId: string,
      employeeId: string,
    ): Promise<{ employee: EmployeeRecord; invite: IssuedClaimInvite }> {
      return db.transaction(async (tx) => {
        const employee = await dirs.getEmployee(tx, orgId, employeeId);
        if (!employee) throw new NotFoundError("Employee not found");
        if (employee.userId) throw new ConflictError("This employee has already claimed their username");
        if (employee.status !== "ACTIVE") {
          throw new ConflictError("This employee record is not active. Reactivate it before sending an invite.");
        }
        const invite = await issueClaimInvite(tx, { employeeId, orgId, createdBy: actor.userId });
        await insertAuditLog(tx, {
          orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "EMPLOYEE_CLAIM_INVITE_ISSUED",
          entityType: "EMPLOYEE",
          entityId: employeeId,
          metadata: { username: employee.username, expiresAt: invite.expiresAt },
        });
        return { employee, invite };
      });
    },

    // ----------------------------- Suppliers -----------------------------
    async listVendors(
      orgId: string,
      filters: { status?: string; search?: string; limit: number; offset: number },
    ): Promise<{ items: VendorRecord[]; total: number }> {
      return dirs.listVendors(db, orgId, filters);
    },

    async getVendor(orgId: string, vendorId: string): Promise<VendorRecord> {
      const vendor = await dirs.getVendor(db, orgId, vendorId);
      if (!vendor) throw new NotFoundError("Business partner not found");
      return vendor;
    },

    /** Adds another Veyro business as a supplier by its business username. */
    async createVendor(actor: AuthContext, orgId: string, input: CreateVendorInput): Promise<VendorRecord> {
      try {
        return await db.transaction(async (tx) => {
          const supplier = await orgs.findOrganizationByUsername(tx, input.businessUsername);
          if (!supplier) throw new BusinessNotFoundError(input.businessUsername);
          if (supplier.id === orgId) {
            throw new BadRequestError("You cannot add your own business as a business partner");
          }
          const existing = await dirs.getVendorBySupplierOrg(tx, orgId, supplier.id);
          if (existing) throw new ConflictError("This business is already one of your business partners");

          const owner = supplier.createdBy ? await orgs.findUserById(tx, supplier.createdBy) : null;
          const vendor = await dirs.createVendor(tx, {
            orgId,
            supplierOrgId: supplier.id,
            legalName: supplier.name,
            walletAddress: owner?.walletAddress ?? null,
            countryCode: supplier.countryCode,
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
            metadata: { supplierOrgId: supplier.id, businessUsername: supplier.username, whtBps: vendor.whtBps },
          });
          return vendor;
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictError("This business is already one of your business partners");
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
        if (!existing) throw new NotFoundError("Business partner not found");
        const repoPatch: VendorPatch = {};
        if (patch.whtBps !== undefined) repoPatch.whtBps = patch.whtBps;
        if (patch.paymentTermsDays !== undefined) repoPatch.paymentTermsDays = patch.paymentTermsDays;
        if (patch.contactEmail !== undefined) repoPatch.contactEmail = patch.contactEmail;
        if (patch.status !== undefined) repoPatch.status = patch.status;

        const updated = await dirs.updateVendor(tx, orgId, vendorId, repoPatch);
        if (!updated) throw new NotFoundError("Business partner not found");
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
