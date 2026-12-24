import type { Db, DbExecutor } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import { BadRequestError, ConflictError, NotFoundError } from "../errors.js";
import * as orgs from "../repositories/organizations.js";
import type { OrgRole, OrganizationRecord, OrganizationWithRole, MemberRecord } from "../repositories/organizations.js";
import { insertAuditLog } from "../repositories/audit.js";

export interface MembershipContext {
  orgId: string;
  userId: string;
  walletAddress: string;
  role: OrgRole;
}

export interface CreateOrganizationInput {
  name: string;
  countryCode?: string;
  baseCurrency?: string;
}

export interface UpdateOrganizationInput {
  name?: string;
  countryCode?: string;
  kybStatus?: string;
  baseCurrency?: string;
  payrollVaultAddress?: string | null;
  invoicePayAddress?: string | null;
}

export function createOrganizationsService(db: Db) {
  async function updateMemberInternal(
    actor: AuthContext,
    membership: MembershipContext,
    targetUserId: string,
    patch: { role?: OrgRole; status?: "ACTIVE" | "INVITED" | "REVOKED" },
  ): Promise<MemberRecord> {
    return db.transaction(async (tx) => {
      const target = await orgs.getMember(tx, membership.orgId, targetUserId);
      if (!target) throw new NotFoundError("Member not found");

      const isActiveOwner = target.role === "OWNER" && target.status === "ACTIVE";
      const demotingOwner = patch.role !== undefined && patch.role !== "OWNER";
      const deactivatingOwner = patch.status !== undefined && patch.status !== "ACTIVE";
      if (isActiveOwner && (demotingOwner || deactivatingOwner)) {
        const owners = await orgs.countActiveOwners(tx, membership.orgId);
        if (owners <= 1) throw new ConflictError("Organization must keep at least one active OWNER");
      }

      if (patch.status === "ACTIVE" && target.status !== "ACTIVE") {
        // Reactivation keeps the existing role unless a new one is supplied.
      }

      const updated = await orgs.updateMember(tx, membership.orgId, targetUserId, patch);
      if (!updated) throw new NotFoundError("Member not found");

      await insertAuditLog(tx, {
        orgId: membership.orgId,
        actorUserId: actor.userId,
        actorWallet: actor.walletAddress,
        action: "MEMBER_UPDATED",
        entityType: "ORG_MEMBER",
        entityId: targetUserId,
        metadata: {
          previousRole: target.role,
          previousStatus: target.status,
          role: updated.role,
          status: updated.status,
        },
      });
      return updated;
    });
  }

  return {
    async createOrganization(actor: AuthContext, input: CreateOrganizationInput): Promise<OrganizationWithRole> {
      return db.transaction(async (tx) => {
        const org = await orgs.createOrganization(tx, {
          name: input.name,
          countryCode: (input.countryCode ?? "NG").toUpperCase(),
          createdBy: actor.userId,
        });
        if (input.baseCurrency) {
          await orgs.updateOrganization(tx, org.id, { baseCurrency: input.baseCurrency });
        }
        await orgs.addMember(tx, { orgId: org.id, userId: actor.userId, role: "OWNER", invitedBy: null });
        await insertAuditLog(tx, {
          orgId: org.id,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "ORG_CREATED",
          entityType: "ORGANIZATION",
          entityId: org.id,
          metadata: { name: org.name, countryCode: org.countryCode },
        });
        const fresh = (await orgs.getOrganizationById(tx, org.id)) ?? org;
        return { ...fresh, role: "OWNER" as const };
      });
    },

    async listOrganizations(actor: AuthContext): Promise<OrganizationWithRole[]> {
      return orgs.listOrganizationsForUser(db, actor.userId);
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
      return db.transaction(async (tx) => {
        const existing = await orgs.getOrganizationById(tx, membership.orgId);
        if (!existing) throw new NotFoundError("Organization not found");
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
    },

    async listMembers(orgId: string): Promise<MemberRecord[]> {
      return orgs.listMembers(db, orgId);
    },

    async getMembership(orgId: string, userId: string): Promise<MembershipContext | null> {
      const role = await orgs.getOrganizationRole(db, orgId, userId);
      if (!role) return null;
      const user = await orgs.findUserById(db, userId);
      return { orgId, userId, walletAddress: user?.walletAddress ?? "", role };
    },

    async addMember(
      actor: AuthContext,
      membership: MembershipContext,
      input: { walletAddress: string; role: OrgRole },
    ): Promise<MemberRecord> {
      return db.transaction(async (tx) => {
        const user = await orgs.findOrCreateUserByWallet(tx, input.walletAddress);
        const existing = await orgs.getMember(tx, membership.orgId, user.id);
        let member: MemberRecord;
        if (existing) {
          if (existing.status === "ACTIVE") {
            throw new ConflictError("Wallet is already an active member of this organization");
          }
          const updated = await orgs.updateMember(tx, membership.orgId, user.id, {
            role: input.role,
            status: "ACTIVE",
          });
          member = updated!;
        } else {
          member = await orgs.addMember(tx, {
            orgId: membership.orgId,
            userId: user.id,
            role: input.role,
            invitedBy: actor.userId,
            status: "ACTIVE",
          });
        }
        await insertAuditLog(tx, {
          orgId: membership.orgId,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: existing ? "MEMBER_REACTIVATED" : "MEMBER_ADDED",
          entityType: "ORG_MEMBER",
          entityId: user.id,
          metadata: { walletAddress: user.walletAddress, role: input.role },
        });
        return member;
      });
    },

    async updateMember(
      actor: AuthContext,
      membership: MembershipContext,
      targetUserId: string,
      patch: { role?: OrgRole; status?: "ACTIVE" | "INVITED" | "REVOKED" },
    ): Promise<MemberRecord> {
      if (Object.keys(patch).length === 0) {
        throw new BadRequestError("At least one of role or status must be provided");
      }
      return updateMemberInternal(actor, membership, targetUserId, patch);
    },

    async revokeMember(actor: AuthContext, membership: MembershipContext, targetUserId: string): Promise<MemberRecord> {
      return updateMemberInternal(actor, membership, targetUserId, { status: "REVOKED" });
    },

    /** Ensures a directory contact can sign in and see their own workspace (idempotent, never downgrades). */
    async ensureRoleMembership(
      tx: DbExecutor,
      input: { orgId: string; userId: string; role: OrgRole; invitedBy: string | null },
    ): Promise<void> {
      const existing = await orgs.getMember(tx, input.orgId, input.userId);
      if (existing) return;
      await orgs.addMember(tx, {
        orgId: input.orgId,
        userId: input.userId,
        role: input.role,
        invitedBy: input.invitedBy,
        status: "ACTIVE",
      });
    },
  };
}

export type OrganizationsService = ReturnType<typeof createOrganizationsService>;
