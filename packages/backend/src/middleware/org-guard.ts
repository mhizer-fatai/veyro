import type { FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "../db/types.js";
import type { OrgRole } from "../repositories/organizations.js";
import * as orgs from "../repositories/organizations.js";
import * as compliance from "../repositories/compliance.js";
import type { MembershipContext } from "../services/organizations.js";

declare module "fastify" {
  interface FastifyRequest {
    membership?: MembershipContext;
  }
}

export interface OrgGuardOptions {
  /** Allow wallets approved in compliance_auditors (external auditors) even without org_members row. */
  allowApprovedAuditor?: boolean;
}

/**
 * Factory for an RBAC preHandler. Always chain after `requireAuth`:
 *   preHandler: [requireAuth, orgGuard]
 *
 * Resolves the caller's membership in `:orgId` (URL param), verifies it is ACTIVE and
 * that its role is in `allowedRoles` (or null = any member), then attaches `request.membership`.
 */
export function createOrgGuard(db: Db, allowedRoles: OrgRole[] | null, options: OrgGuardOptions = {}) {
  return async function orgGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const auth = request.auth;
    if (!auth) {
      reply.code(401).send({ error: "unauthorized", message: "Missing Bearer token" });
      return;
    }
    const orgId = (request.params as { orgId?: string } | undefined)?.orgId;
    if (!orgId) {
      reply.code(400).send({ error: "bad_request", message: "orgId is required" });
      return;
    }

    if (options.allowApprovedAuditor) {
      const auditor = await compliance.getAuditor(db, orgId, auth.walletAddress);
      if (auditor?.approved) {
        request.membership = { orgId, userId: auth.userId, walletAddress: auth.walletAddress, role: "AUDITOR" };
        return;
      }
    }

    const role = await orgs.getOrganizationRole(db, orgId, auth.userId);
    if (!role) {
      reply.code(403).send({ error: "forbidden", message: "Not a member of this organization" });
      return;
    }
    if (allowedRoles && !allowedRoles.includes(role)) {
      reply.code(403).send({
        error: "forbidden",
        message: `This action requires one of roles: ${allowedRoles.join(", ")}`,
      });
      return;
    }
    request.membership = { orgId, userId: auth.userId, walletAddress: auth.walletAddress, role };
  };
}
