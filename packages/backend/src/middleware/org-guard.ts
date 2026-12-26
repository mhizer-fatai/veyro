import type { FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "../db/types.js";
import * as orgs from "../repositories/organizations.js";
import type { MembershipContext } from "../services/organizations.js";

declare module "fastify" {
  interface FastifyRequest {
    membership?: MembershipContext;
  }
}

/**
 * Factory for the business-owner preHandler. Always chain after `requireAuth`:
 *   preHandler: [requireAuth, ownerOnly]
 *
 * There are no org roles anymore: a Business workspace belongs to the wallet
 * that created it (`organizations.created_by`). Employees use /me endpoints.
 */
export function requireOrgOwner(db: Db) {
  return async function orgOwnerGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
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
    const org = await orgs.getOrganizationById(db, orgId);
    if (!org) {
      reply.code(404).send({ error: "not_found", message: "Organization not found" });
      return;
    }
    if (org.createdBy !== auth.userId) {
      reply.code(403).send({ error: "forbidden", message: "Only the business owner can access this workspace" });
      return;
    }
    request.membership = { orgId, userId: auth.userId, walletAddress: auth.walletAddress };
  };
}
