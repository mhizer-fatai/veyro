import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { createOrgGuard } from "../middleware/org-guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { orgMemberParams, orgParams } from "../schemas/common.js";
import { addMemberBody, createOrgBody, updateMemberBody, updateOrgBody } from "../schemas/orgs.js";
import * as controller from "../controllers/organizations.js";
import type { RouteContext } from "./context.js";

const TAGS = ["organizations"];

export async function organizationRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.organizations;
  const anyMember = createOrgGuard(db, null);
  const anyMemberOrAuditor = createOrgGuard(db, null, { allowApprovedAuditor: true });
  const ownerOnly = createOrgGuard(db, ["OWNER"]);

  app.post(
    "/",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "Create an organization (caller becomes OWNER)",
        security: bearerSecurity,
        body: createOrgBody,
      }),
    },
    async (request, reply) => {
      const body = parseInput(createOrgBody, request.body);
      const result = await controller.createOrganization(service, request.auth!, body);
      reply.code(201);
      return result;
    },
  );

  app.get(
    "/",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "List organizations the authenticated wallet is an active member of",
        security: bearerSecurity,
      }),
    },
    async (request) => controller.listOrganizations(service, request.auth!),
  );

  app.get(
    "/:orgId",
    {
      preHandler: [requireAuth, anyMemberOrAuditor],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get an organization",
        security: bearerSecurity,
        params: orgParams,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      return controller.getOrganization(service, orgId);
    },
  );

  app.patch(
    "/:orgId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Update organization profile / on-chain contract addresses (OWNER)",
        security: bearerSecurity,
        params: orgParams,
        body: updateOrgBody,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const body = parseInput(updateOrgBody, request.body);
      return controller.updateOrganization(service, request.auth!, request.membership!, body);
    },
  );

  app.get(
    "/:orgId/members",
    {
      preHandler: [requireAuth, anyMember],
      schema: routeSchema({
        tags: TAGS,
        summary: "List organization members",
        security: bearerSecurity,
        params: orgParams,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      return controller.listMembers(service, orgId);
    },
  );

  app.post(
    "/:orgId/members",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Add (or reactivate) a member by wallet address (OWNER)",
        security: bearerSecurity,
        params: orgParams,
        body: addMemberBody,
      }),
    },
    async (request, reply) => {
      parseInput(orgParams, request.params);
      const body = parseInput(addMemberBody, request.body);
      const result = await controller.addMember(service, request.auth!, request.membership!, body);
      reply.code(201);
      return result;
    },
  );

  app.patch(
    "/:orgId/members/:userId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Change a member's role or status (OWNER; last active OWNER is protected)",
        security: bearerSecurity,
        params: orgMemberParams,
        body: updateMemberBody,
      }),
    },
    async (request) => {
      const { userId } = parseInput(orgMemberParams, request.params);
      const body = parseInput(updateMemberBody, request.body);
      return controller.updateMember(service, request.auth!, request.membership!, userId, body);
    },
  );

  app.delete(
    "/:orgId/members/:userId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Revoke a member's access (OWNER; last active OWNER is protected)",
        security: bearerSecurity,
        params: orgMemberParams,
      }),
    },
    async (request) => {
      const { userId } = parseInput(orgMemberParams, request.params);
      return controller.revokeMember(service, request.auth!, request.membership!, userId);
    },
  );
}
