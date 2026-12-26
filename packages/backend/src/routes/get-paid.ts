import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { requireOrgOwner } from "../middleware/org-guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { orgInvoiceParams, orgParams } from "../schemas/common.js";
import { listIncomingInvoicesQuery } from "../schemas/workflow.js";
import * as controller from "../controllers/invoices.js";
import type { RouteContext } from "./context.js";

const TAGS = ["get-paid"];

/** Get paid — bills other businesses have sent to this business (payee side). */
export async function getPaidRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const invoices = services.invoices;
  const ownerOnly = requireOrgOwner(db);

  app.get(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "List incoming bills addressed to this business, with awaiting/paid counts",
        security: bearerSecurity,
        params: orgParams,
        querystring: listIncomingInvoicesQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(listIncomingInvoicesQuery, request.query);
      return controller.listIncomingInvoices(invoices, orgId, query);
    },
  );

  app.get(
    "/:invoiceId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get one incoming bill by id (read-only payee view)",
        security: bearerSecurity,
        params: orgInvoiceParams,
      }),
    },
    async (request) => {
      const { orgId, invoiceId } = parseInput(orgInvoiceParams, request.params);
      return controller.getIncomingInvoice(invoices, orgId, invoiceId);
    },
  );
}
