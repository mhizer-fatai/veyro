import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { bearerSecurity, routeSchema } from "../http/schema.js";
import * as payrollController from "../controllers/payroll.js";
import * as directoriesController from "../controllers/directories.js";
import type { RouteContext } from "./context.js";

const TAGS = ["me"];

/** Wallet-scoped views: any authenticated SIWE user sees only what belongs to their own wallet. */
export async function meRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { services } = opts.ctx;

  app.get(
    "/payslips",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "Executed payslips addressed to the authenticated wallet (handles only)",
        security: bearerSecurity,
      }),
    },
    async (request) => payrollController.listMyPayslips(services.payroll, request.auth!),
  );

  app.get(
    "/employee",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "Employee records (employments) linked to the authenticated wallet",
        security: bearerSecurity,
      }),
    },
    async (request) => directoriesController.listMyEmployeeProfiles(services.directories, request.auth!),
  );
}
