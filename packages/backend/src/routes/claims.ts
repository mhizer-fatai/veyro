import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { claimEmployeeBody } from "../schemas/workflow.js";
import * as controller from "../controllers/claims.js";
import type { RouteContext } from "./context.js";

const TAGS = ["claims"];

export async function claimRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { services } = opts.ctx;
  const claims = services.claims;
  const { rateLimits } = opts.ctx;

  app.post(
    "/employee",
    {
      preHandler: [requireAuth],
      config: { rateLimit: rateLimits.claim },
      schema: routeSchema({
        tags: TAGS,
        summary: "Claim an employee @username with the authenticated wallet and single-use invite token",
        security: bearerSecurity,
        body: claimEmployeeBody,
      }),
    },
    async (request) => {
      const body = parseInput(claimEmployeeBody, request.body);
      return controller.claimEmployee(claims, request.auth!, body);
    },
  );
}
