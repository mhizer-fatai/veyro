import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { requireOrgOwner } from "../middleware/org-guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { orgParams, orgRunPayslipParams, orgRunParams } from "../schemas/common.js";
import {
  budgetCheckBody,
  cancelBody,
  certifyBudgetBody,
  certifySolvencyBody,
  solvencyCheckBody,
  createPayrollRunBody,
  executePayrollBody,
  listPayrollRunsQuery,
} from "../schemas/workflow.js";
import * as controller from "../controllers/payroll.js";
import type { RouteContext } from "./context.js";

const TAGS = ["payroll"];

export async function payrollRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const payroll = services.payroll;
  const ownerOnly = requireOrgOwner(db);

  // ------------------------------ Create / read ------------------------------

  app.post(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Create a confidential payroll run draft (encrypted handles only, claimed employees only)",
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
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "List payroll runs for the business",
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
      preHandler: [requireAuth, ownerOnly],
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

  // ---------------------- Single-owner review & confirm ----------------------

  app.post(
    "/:runId/confirm",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Owner Review & confirm: DRAFT → PENDING_BUDGET_CHECK (no second approver)",
        security: bearerSecurity,
        params: orgRunParams,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      return controller.confirmPayrollRun(payroll, request.auth!, orgId, runId);
    },
  );

  app.post(
    "/:runId/budget-check",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the requestBudgetCheck transaction on a confirmed run",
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
      preHandler: [requireAuth, ownerOnly],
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
    "/:runId/solvency-check",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the requestSolvencyCheck transaction on a CERTIFIED run",
        security: bearerSecurity,
        params: orgRunParams,
        body: solvencyCheckBody,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      const body = parseInput(solvencyCheckBody, request.body);
      return controller.recordSolvencyCheck(payroll, request.auth!, orgId, runId, body);
    },
  );

  app.post(
    "/:runId/certify-solvency",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record the 1-bit certifySolvency outcome (passed=true reserves the gross total)",
        security: bearerSecurity,
        params: orgRunParams,
        body: certifySolvencyBody,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      const body = parseInput(certifySolvencyBody, request.body);
      return controller.recordCertifySolvency(payroll, request.auth!, orgId, runId, body);
    },
  );

  app.post(
    "/:runId/execute",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Record executePayrollRun for a CERTIFIED run with passing budget and solvency proofs",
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
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Cancel a run before it is executed",
        security: bearerSecurity,
        params: orgRunParams,
      }),
    },
    async (request) => {
      const { orgId, runId } = parseInput(orgRunParams, request.params);
      const body = parseInput(cancelBody, request.body ?? {});
      return controller.cancelPayrollRun(payroll, request.auth!, orgId, runId, body);
    },
  );

  // ---------------------------------- Payslips ----------------------------------

  app.get(
    "/:runId/payslips/:position",
    {
      preHandler: [requireAuth, ownerOnly],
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
}
