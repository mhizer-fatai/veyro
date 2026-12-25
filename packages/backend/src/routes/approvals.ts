import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { createOrgGuard } from "../middleware/org-guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { orgApprovalParams, orgParams } from "../schemas/common.js";
import { approvalDecisionBody, listApprovalsQuery } from "../schemas/workflow.js";
import * as controller from "../controllers/approvals.js";
import type { RouteContext } from "./context.js";

const TAGS = ["approvals"];

export async function approvalRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.approvals;
  const reader = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);
  const checker = createOrgGuard(db, ["OWNER", "APPROVER"]);

  app.get(
    "/",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: TAGS,
        summary: "List Maker-Checker approvals for an organization",
        security: bearerSecurity,
        params: orgParams,
        querystring: listApprovalsQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(listApprovalsQuery, request.query);
      return controller.listApprovals(service, orgId, query);
    },
  );

  app.post(
    "/:approvalId/decision",
    {
      preHandler: [requireAuth, checker],
      schema: routeSchema({
        tags: TAGS,
        summary: "Approve or reject a pending request (OWNER / APPROVER; maker cannot decide own request)",
        security: bearerSecurity,
        params: orgApprovalParams,
        body: approvalDecisionBody,
      }),
    },
    async (request) => {
      const { approvalId } = parseInput(orgApprovalParams, request.params);
      const body = parseInput(approvalDecisionBody, request.body);
      return controller.decideApproval(service, request.auth!, request.membership!, approvalId, body);
    },
  );
}
