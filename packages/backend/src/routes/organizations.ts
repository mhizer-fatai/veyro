import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { requireOrgOwner } from "../middleware/org-guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { orgParams } from "../schemas/common.js";
import { createOrgBody, updateOrgBody } from "../schemas/orgs.js";
import * as controller from "../controllers/organizations.js";
import type { RouteContext } from "./context.js";

const TAGS = ["organizations"];

export async function organizationRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.organizations;
  const ownerOnly = requireOrgOwner(db);

  app.post(
    "/",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "Create a business workspace (caller becomes the owner)",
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
        summary: "List business workspaces owned by the authenticated wallet",
        security: bearerSecurity,
      }),
    },
    async (request) => controller.listOrganizations(service, request.auth!),
  );

  app.get(
    "/:orgId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get a business workspace (owner only)",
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
        summary: "Update business profile, username or on-chain contract addresses (owner only)",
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
}
