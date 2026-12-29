import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import { ConflictError, NotFoundError, UsernameTakenError, isUniqueViolation } from "../errors.js";
import * as orgs from "../repositories/organizations.js";
import type { OrganizationRecord } from "../repositories/organizations.js";
import * as usernames from "../repositories/usernames.js";
import { insertAuditLog } from "../repositories/audit.js";

/** Resolved ownership context attached by the org owner guard. */
export interface MembershipContext {
  orgId: string;
  userId: string;
  walletAddress: string;
}

export interface CreateOrganizationInput {
  name: string;
  username: string;
  countryCode?: string;
  baseCurrency?: string;
}

export interface UpdateOrganizationInput {
  name?: string;
  username?: string;
  countryCode?: string;
  kybStatus?: string;
  baseCurrency?: string;
  payrollVaultAddress?: string | null;
  invoicePayAddress?: string | null;
}

/**
 * Business workspaces. There is exactly one account type on this side: the
 * wallet that creates a workspace is its owner and performs every action.
 */
export function createOrganizationsService(db: Db) {
  return {
    async createOrganization(actor: AuthContext, input: CreateOrganizationInput): Promise<OrganizationRecord> {
      try {
        return await db.transaction(async (tx) => {
          // Reserve the globally unique business username first.
          await usernames.createUsername(tx, {
            username: input.username,
            accountType: "BUSINESS",
            claimedBy: actor.userId,
          });
          const org = await orgs.createOrganization(tx, {
            name: input.name,
            username: input.username,
            countryCode: (input.countryCode ?? "NG").toUpperCase(),
            baseCurrency: input.baseCurrency,
            createdBy: actor.userId,
          });
          await insertAuditLog(tx, {
            orgId: org.id,
            actorUserId: actor.userId,
            actorWallet: actor.walletAddress,
            action: "ORG_CREATED",
            entityType: "ORGANIZATION",
            entityId: org.id,
            metadata: { name: org.name, username: org.username, countryCode: org.countryCode },
          });
          return org;
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          // Retrying the same signup (for example after a lost reply on a slow connection) returns
          // the business this wallet already created instead of "username taken".
          const existing = await orgs.findOrganizationByUsername(db, input.username);
          if (existing && existing.createdBy === actor.userId) return existing;
          throw new UsernameTakenError(input.username);
        }
        throw err;
      }
    },

    async listOrganizations(actor: AuthContext): Promise<OrganizationRecord[]> {
      return orgs.listOrganizationsByOwner(db, actor.userId);
    },

    async getOrganization(orgId: string): Promise<OrganizationRecord> {
      const org = await orgs.getOrganizationById(db, orgId);
      if (!org) throw new NotFoundError("Organization not found");
      return org;
    },

    async updateOrganization(
      actor: AuthContext,
      membership: MembershipContext,
      patch: UpdateOrganizationInput,
    ): Promise<OrganizationRecord> {
      try {
        return await db.transaction(async (tx) => {
          const existing = await orgs.getOrganizationById(tx, membership.orgId);
          if (!existing) throw new NotFoundError("Organization not found");

          if (patch.username !== undefined && patch.username !== existing.username) {
            const renamed = await usernames.renameUsername(tx, existing.username, patch.username);
            if (!renamed) throw new ConflictError("Business username cannot be updated right now");
          }

          const updated = await orgs.updateOrganization(tx, membership.orgId, patch);
          if (!updated) throw new NotFoundError("Organization not found");

          await insertAuditLog(tx, {
            orgId: membership.orgId,
            actorUserId: actor.userId,
            actorWallet: actor.walletAddress,
            action: "ORG_UPDATED",
            entityType: "ORGANIZATION",
            entityId: membership.orgId,
            metadata: { fields: Object.keys(patch) },
          });
          return updated;
        });
      } catch (err) {
        if (isUniqueViolation(err) && patch.username) throw new UsernameTakenError(patch.username);
        throw err;
      }
    },
  };
}

export type OrganizationsService = ReturnType<typeof createOrganizationsService>;
