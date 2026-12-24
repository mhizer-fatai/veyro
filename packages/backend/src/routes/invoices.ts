import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { createOrgGuard } from "../middleware/org-guard.js";
import { bearerSecurity, paginationSchema, parseInput, routeSchema } from "../http/schema.js";
import { orgInvoiceParams, orgParams } from "../schemas/common.js";
import {
  auditorGrantBody,
  batchPayInvoicesBody,
  cancelBody,
  createInvoiceBody,
  disclosureBody,
  listInvoicesQuery,
  payInvoiceBody,
} from "../schemas/workflow.js";
import * as controller from "../controllers/invoices.js";
import * as complianceController from "../controllers/compliance.js";
import type { RouteContext } from "./context.js";

const TAGS = ["invoices"];

export async function invoiceRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const invoices = services.invoices;
  const compliance = services.compliance;

  const anyMember = createOrgGuard(db, null);
  const reader = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);
  const maker = createOrgGuard(db, ["OWNER", "OPS_ADMIN"]);
  const operator = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);

  app.post(
    "/",
    {
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Create a confidential invoice draft (handles + optional E2EE attachment blob)",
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
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: TAGS,
        summary: "List invoices for an organization",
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
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record a settleInvoiceBatch transaction (all invoices must be APPROVED)",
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
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get an invoice (includes the E2EE attachment blob when present)",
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
    "/:invoiceId/submit",
    {
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Submit a DRAFT invoice for approval",
        security: bearerSecurity,
        params: orgInvoiceParams,
      }),
    },
    async (request) => {
      const { invoiceId } = parseInput(orgInvoiceParams, request.params);
      return controller.submitInvoice(invoices, request.auth!, request.membership!, invoiceId);
    },
  );

  app.post(
    "/:invoiceId/pay",
    {
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record payInvoice for an APPROVED invoice",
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
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Cancel an unpaid invoice; pending approvals are rejected",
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

  app.post(
    "/:invoiceId/auditor-grants",
    {
      preHandler: [requireAuth, operator],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the on-chain auditor access grant for this invoice",
        security: bearerSecurity,
        params: orgInvoiceParams,
        body: auditorGrantBody,
      }),
    },
    async (request, reply) => {
      const { invoiceId } = parseInput(orgInvoiceParams, request.params);
      const body = parseInput(auditorGrantBody, request.body);
      const result = await complianceController.grantAuditorAccess(
        compliance,
        request.auth!,
        request.membership!,
        "INVOICE",
        invoiceId,
        body,
      );
      reply.code(201);
      return result;
    },
  );

  app.post(
    "/:invoiceId/disclosures",
    {
      preHandler: [requireAuth, anyMember],
      schema: routeSchema({
        tags: TAGS,
        summary: "Grant a time-boxed selective disclosure for this invoice (vendor only, after PAID)",
        security: bearerSecurity,
        params: orgInvoiceParams,
        body: disclosureBody,
      }),
    },
    async (request, reply) => {
      const { invoiceId } = parseInput(orgInvoiceParams, request.params);
      const body = parseInput(disclosureBody, request.body);
      const result = await complianceController.createInvoiceDisclosure(
        compliance,
        request.auth!,
        request.membership!,
        invoiceId,
        body,
      );
      reply.code(201);
      return result;
    },
  );

  app.get(
    "/:invoiceId/disclosures",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: TAGS,
        summary: "List selective disclosure grants for an invoice",
        security: bearerSecurity,
        params: orgInvoiceParams,
        querystring: paginationSchema,
      }),
    },
    async (request) => {
      const { orgId, invoiceId } = parseInput(orgInvoiceParams, request.params);
      const query = parseInput(paginationSchema, request.query);
      return complianceController.listOrgDisclosures(compliance, orgId, {
        entityType: "INVOICE",
        entityId: invoiceId,
        ...query,
      });
    },
  );
}
