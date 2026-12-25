import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { createOrgGuard } from "../middleware/org-guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { orgAuditorWalletParams, orgDisclosureParams, orgParams } from "../schemas/common.js";
import {
  addAuditorBody,
  auditLogQuery,
  listAuditorGrantsQuery,
  listDisclosuresQuery,
  revokeDisclosureBody,
  updateAuditorBody,
} from "../schemas/workflow.js";
import * as complianceController from "../controllers/compliance.js";
import * as auditController from "../controllers/audit.js";
import type { RouteContext } from "./context.js";

// ---------------------------------------------------------------------------
// Auditors  (/api/v1/orgs/:orgId/auditors)
// ---------------------------------------------------------------------------

export async function auditorRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.compliance;
  const reader = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);
  const ownerOnly = createOrgGuard(db, ["OWNER"]);

  app.get(
    "/",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: ["compliance"],
        summary: "List auditors approved / tracked for this organization",
        security: bearerSecurity,
        params: orgParams,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      return complianceController.listAuditors(service, orgId);
    },
  );

  app.post(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: ["compliance"],
        summary: "Approve an auditor wallet (OWNER; mirrors VeyroComplianceACL.setAuditor)",
        security: bearerSecurity,
        params: orgParams,
        body: addAuditorBody,
      }),
    },
    async (request, reply) => {
      parseInput(orgParams, request.params);
      const body = parseInput(addAuditorBody, request.body);
      const result = await complianceController.addAuditor(service, request.auth!, request.membership!, body);
      reply.code(201);
      return result;
    },
  );

  app.patch(
    "/:wallet",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: ["compliance"],
        summary: "Update or revoke an auditor approval (OWNER)",
        security: bearerSecurity,
        params: orgAuditorWalletParams,
        body: updateAuditorBody,
      }),
    },
    async (request) => {
      const { wallet } = parseInput(orgAuditorWalletParams, request.params);
      const body = parseInput(updateAuditorBody, request.body);
      return complianceController.updateAuditor(service, request.auth!, request.membership!, wallet, body);
    },
  );
}

// ---------------------------------------------------------------------------
// Auditor access + per-entity auditor access grants  (/api/v1/orgs/:orgId/...)
// ---------------------------------------------------------------------------

export async function orgComplianceRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.compliance;
  const reader = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);
  const anyMemberOrAuditor = createOrgGuard(db, null, { allowApprovedAuditor: true });

  app.get(
    "/auditor/access",
    {
      preHandler: [requireAuth, anyMemberOrAuditor],
      schema: routeSchema({
        tags: ["compliance"],
        summary: "Auditor read view: only runs/invoices explicitly granted to the caller's wallet",
        security: bearerSecurity,
        params: orgParams,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      return complianceController.getAuditorAccess(service, orgId, request.auth!.walletAddress);
    },
  );

  app.get(
    "/auditor-grants",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: ["compliance"],
        summary: "List per-run / per-invoice auditor access grants recorded for the organization",
        security: bearerSecurity,
        params: orgParams,
        querystring: listAuditorGrantsQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(listAuditorGrantsQuery, request.query);
      return complianceController.listAuditorAccessGrants(service, orgId, query);
    },
  );
}

// ---------------------------------------------------------------------------
// Selective disclosures  (/api/v1/orgs/:orgId/disclosures)
// ---------------------------------------------------------------------------

export async function disclosureRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.compliance;
  const reader = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);
  const anyMember = createOrgGuard(db, null);

  app.get(
    "/",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: ["disclosures"],
        summary: "List selective disclosure grants for an organization",
        security: bearerSecurity,
        params: orgParams,
        querystring: listDisclosuresQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(listDisclosuresQuery, request.query);
      return complianceController.listOrgDisclosures(service, orgId, query);
    },
  );

  app.post(
    "/:disclosureId/revoke",
    {
      preHandler: [requireAuth, anyMember],
      schema: routeSchema({
        tags: ["disclosures"],
        summary: "Revoke a disclosure grant (grantor wallet only)",
        security: bearerSecurity,
        params: orgDisclosureParams,
      }),
    },
    async (request) => {
      const { disclosureId } = parseInput(orgDisclosureParams, request.params);
      const body = parseInput(revokeDisclosureBody, request.body ?? {});
      return complianceController.revokeDisclosure(service, request.auth!, request.membership!, disclosureId, body);
    },
  );
}

// ---------------------------------------------------------------------------
// Audit log  (/api/v1/orgs/:orgId/audit-log)
// ---------------------------------------------------------------------------

export async function auditLogRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const reader = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);

  app.get(
    "/",
    {
      preHandler: [requireAuth, reader],
      schema: routeSchema({
        tags: ["audit"],
        summary: "Read the append-only organization audit log (metadata only — never amounts)",
        security: bearerSecurity,
        params: orgParams,
        querystring: auditLogQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(auditLogQuery, request.query);
      return auditController.listAuditLog(services.audit, orgId, query);
    },
  );
}
