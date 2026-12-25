import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { bearerSecurity, routeSchema } from "../http/schema.js";
import * as payrollController from "../controllers/payroll.js";
import * as invoiceController from "../controllers/invoices.js";
import * as complianceController from "../controllers/compliance.js";
import type { RouteContext } from "./context.js";

const TAGS = ["me"];

/** Wallet-scoped views: any authenticated SIWE user can see what belongs to their own address. */
export async function meRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { services } = opts.ctx;

  app.get(
    "/payslips",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "Payslips addressed to the authenticated wallet (handles only)",
        security: bearerSecurity,
      }),
    },
    async (request) => payrollController.listMyPayslips(services.payroll, request.auth!),
  );

  app.get(
    "/invoices",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "Invoices where the authenticated wallet is the vendor",
        security: bearerSecurity,
      }),
    },
    async (request) => invoiceController.listMyInvoices(services.invoices, request.auth!),
  );

  app.get(
    "/disclosures",
    {
      preHandler: [requireAuth],
      schema: routeSchema({
        tags: TAGS,
        summary: "Disclosure grants made by (granted) and shared with (shared, active) the authenticated wallet",
        security: bearerSecurity,
      }),
    },
    async (request) => complianceController.listMyDisclosures(services.compliance, request.auth!),
  );
}
