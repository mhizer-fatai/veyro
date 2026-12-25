import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { createOrgGuard } from "../middleware/org-guard.js";
import { bearerSecurity, paginationSchema, parseInput, routeSchema } from "../http/schema.js";
import { orgParams, orgRunPayslipParams, orgRunParams } from "../schemas/common.js";
import {
  auditorGrantBody,
  budgetCheckBody,
  cancelBody,
  certifyBudgetBody,
  createPayrollRunBody,
  disclosureBody,
  executePayrollBody,
  listPayrollRunsQuery,
} from "../schemas/workflow.js";
import * as controller from "../controllers/payroll.js";
import * as complianceController from "../controllers/compliance.js";
import type { RouteContext } from "./context.js";

const TAGS = ["payroll"];

export async function payrollRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const payroll = services.payroll;
  const compliance = services.compliance;

  const anyMember = createOrgGuard(db, null);
  const reader = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);
  const maker = createOrgGuard(db, ["OWNER", "OPS_ADMIN"]);
  const operator = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);

  // ------------------------------ Create / read ------------------------------

  app.post(
    "/",
    {
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Create a confidential payroll run draft (handles only — never plaintext amounts)",
        security: bearerSecurity,
        params: orgParams,
        body: createPayrollRunBody,
      }),
    },
    async (request, reply) => {
      parseInput(orgParams, request.params);
      const body = parseInput(createPayrollRunBody, request.body);
      const result = await controller.createPayrollRun(payroll, request.auth!, request.membership!, body);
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
        summary: "List payroll runs for an organization",
        security: bearerSecurity,
        params: orgParams,
        querystring: listPayrollRunsQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(listPayrollRunsQuery, request.query);
      return controller.listPayrollRuns(payroll, orgId, query);
    },
  );

  app.get(
    "/:runId",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get a payroll run with its payslips (ciphertext handles only)",
        security: bearerSecurity,
        params: orgRunParams,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      return controller.getPayrollRun(payroll, orgId, runId);
    },
  );

  // ------------------------------ Maker-checker ------------------------------

  app.post(
    "/:runId/submit",
    {
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Submit a DRAFT run for approval (creates a PENDING approval)",
        security: bearerSecurity,
        params: orgRunParams,
      }),
    },
    async (request) => {
      const { runId } = parseInput(orgRunParams, request.params);
      return controller.submitPayrollRun(payroll, request.auth!, request.membership!, runId);
    },
  );

  app.post(
    "/:runId/budget-check",
    {
      preHandler: [requireAuth, operator],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the requestBudgetCheck transaction after approval",
        security: bearerSecurity,
        params: orgRunParams,
        body: budgetCheckBody,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      const body = parseInput(budgetCheckBody, request.body);
      return controller.recordBudgetCheck(payroll, request.auth!, orgId, runId, body);
    },
  );

  app.post(
    "/:runId/certify",
    {
      preHandler: [requireAuth, operator],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the 1-bit certifyBudget outcome (passed=true → CERTIFIED)",
        security: bearerSecurity,
        params: orgRunParams,
        body: certifyBudgetBody,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      const body = parseInput(certifyBudgetBody, request.body);
      return controller.recordCertifyBudget(payroll, request.auth!, orgId, runId, body);
    },
  );

  app.post(
    "/:runId/execute",
    {
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record executePayrollRun for a CERTIFIED run with a passing budget proof",
        security: bearerSecurity,
        params: orgRunParams,
        body: executePayrollBody,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      const body = parseInput(executePayrollBody, request.body);
      return controller.recordExecutePayroll(payroll, request.auth!, orgId, runId, body);
    },
  );

  app.post(
    "/:runId/cancel",
    {
      preHandler: [requireAuth, maker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Cancel a run (not allowed once EXECUTED); pending approvals are rejected",
        security: bearerSecurity,
        params: orgRunParams,
      }),
    },
    async (request) => {
      const { runId } = parseInput(orgRunParams, request.params);
      const body = parseInput(cancelBody, request.body ?? {});
      return controller.cancelPayrollRun(payroll, request.auth!, request.membership!, runId, body);
    },
  );

  // ------------------------------ Payslips & compliance ------------------------------

  app.get(
    "/:runId/payslips/:position",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get a single payslip by batch position (handles only)",
        security: bearerSecurity,
        params: orgRunPayslipParams,
      }),
    },
    async (request) => {
      const { orgId, runId, position } = parseInput(orgRunPayslipParams, request.params);
      return controller.getPayrollPayslip(payroll, orgId, runId, position);
    },
  );

  app.post(
    "/:runId/auditor-grants",
    {
      preHandler: [requireAuth, operator],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the on-chain auditor access grant for this run (auditor must be approved)",
        security: bearerSecurity,
        params: orgRunParams,
        body: auditorGrantBody,
      }),
    },
    async (request, reply) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      const body = parseInput(auditorGrantBody, request.body);
      const result = await complianceController.grantAuditorAccess(
        compliance,
        request.auth!,
        request.membership!,
        "PAYROLL_RUN",
        runId,
        body,
      );
      reply.code(201);
      return result;
    },
  );

  app.post(
    "/:runId/payslips/:position/disclosures",
    {
      preHandler: [requireAuth, anyMember],
      schema: routeSchema({
        tags: TAGS,
        summary: "Grant a time-boxed selective disclosure for your own payslip (after EXECUTED)",
        security: bearerSecurity,
        params: orgRunPayslipParams,
        body: disclosureBody,
      }),
    },
    async (request, reply) => {
      const { orgId, runId, position } = parseInput(orgRunPayslipParams, request.params);
      const body = parseInput(disclosureBody, request.body);
      const result = await complianceController.createPayslipDisclosure(
        compliance,
        request.auth!,
        request.membership!,
        runId,
        position,
        body,
      );
      // Keep orgId referenced for clarity: membership.orgId === orgId (verified by guard).
      void orgId;
      reply.code(201);
      return result;
    },
  );

  app.get(
    "/:runId/disclosures",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: TAGS,
        summary: "List selective disclosure grants for the payslips of a run",
        security: bearerSecurity,
        params: orgRunParams,
        querystring: paginationSchema,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      const query = parseInput(paginationSchema, request.query);
      return complianceController.listRunDisclosures(compliance, orgId, runId, query);
    },
  );
}
