import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { requireOrgOwner } from "../middleware/org-guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { orgInvoiceParams, orgParams } from "../schemas/common.js";
import {
  batchPayInvoicesBody,
  certifySolvencyBody,
  solvencyCheckBody,
  cancelBody,
  createInvoiceBody,
  listInvoicesQuery,
  payInvoiceBody,
} from "../schemas/workflow.js";
import * as controller from "../controllers/invoices.js";
import type { RouteContext } from "./context.js";

const TAGS = ["invoices"];

export async function invoiceRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const invoices = services.invoices;
  const ownerOnly = requireOrgOwner(db);

  app.post(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Create a confidential bill draft for a business partner (handles + optional E2EE attachment blob)",
        security: bearerSecurity,
        params: orgParams,
        body: createInvoiceBody,
      }),
    },
    async (request, reply) => {
      parseInput(orgParams, request.params);
      const body = parseInput(createInvoiceBody, request.body);
      const result = await controller.createInvoice(invoices, request.auth!, request.membership!, body);
      reply.code(201);
      return result;
    },
  );

  app.get(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "List bills for the business",
        security: bearerSecurity,
        params: orgParams,
        querystring: listInvoicesQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(listInvoicesQuery, request.query);
      return controller.listInvoices(invoices, orgId, query);
    },
  );

  // Static path registered before the parametric /:invoiceId routes.
  app.post(
    "/batch-pay",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record a settleInvoiceBatch transaction (all bills must be confirmed first)",
        security: bearerSecurity,
        params: orgParams,
        body: batchPayInvoicesBody,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const body = parseInput(batchPayInvoicesBody, request.body);
      return controller.payInvoicesBatch(invoices, request.auth!, orgId, body);
    },
  );

  app.get(
    "/:invoiceId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get a bill (includes the E2EE attachment blob when present)",
        security: bearerSecurity,
        params: orgInvoiceParams,
      }),
    },
    async (request) => {
      const { orgId, invoiceId } = parseInput(orgInvoiceParams, request.params);
      return controller.getInvoice(invoices, orgId, invoiceId);
    },
  );

  app.post(
    "/:invoiceId/confirm",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Owner Review & confirm: DRAFT → APPROVED (Ready to pay)",
        security: bearerSecurity,
        params: orgInvoiceParams,
      }),
    },
    async (request) => {
      const { invoiceId } = parseInput(orgInvoiceParams, request.params);
      return controller.confirmInvoice(invoices, request.auth!, request.membership!, invoiceId);
    },
  );

  app.post(
    "/:invoiceId/solvency-check",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the requestSolvencyCheck transaction on a confirmed bill",
        security: bearerSecurity,
        params: orgInvoiceParams,
        body: solvencyCheckBody,
      }),
    },
    async (request) => {
      const { orgId, invoiceId } = parseInput(orgInvoiceParams, request.params);
      const body = parseInput(solvencyCheckBody, request.body);
      return controller.recordSolvencyCheck(invoices, request.auth!, orgId, invoiceId, body);
    },
  );

  app.post(
    "/:invoiceId/certify-solvency",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the 1-bit certifySolvency outcome (passed=true reserves the gross amount)",
        security: bearerSecurity,
        params: orgInvoiceParams,
        body: certifySolvencyBody,
      }),
    },
    async (request) => {
      const { orgId, invoiceId } = parseInput(orgInvoiceParams, request.params);
      const body = parseInput(certifySolvencyBody, request.body);
      return controller.recordCertifySolvency(invoices, request.auth!, orgId, invoiceId, body);
    },
  );

  app.post(
    "/:invoiceId/pay",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record payInvoice for a confirmed bill",
        security: bearerSecurity,
        params: orgInvoiceParams,
        body: payInvoiceBody,
      }),
    },
    async (request) => {
      const { orgId, invoiceId } = parseInput(orgInvoiceParams, request.params);
      const body = parseInput(payInvoiceBody, request.body);
      return controller.payInvoice(invoices, request.auth!, orgId, invoiceId, body);
    },
  );

  app.post(
    "/:invoiceId/cancel",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Cancel an unpaid bill",
        security: bearerSecurity,
        params: orgInvoiceParams,
      }),
    },
    async (request) => {
      const { invoiceId } = parseInput(orgInvoiceParams, request.params);
      const body = parseInput(cancelBody, request.body ?? {});
      return controller.cancelInvoice(invoices, request.auth!, request.membership!, invoiceId, body);
    },
  );
}
