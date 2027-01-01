import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { requireOrgOwner } from "../middleware/org-guard.js";
import { bearerSecurity, parseInput, routeSchema } from "../http/schema.js";
import { orgEmployeeParams, orgParams, orgVendorParams } from "../schemas/common.js";
import {
  createEmployeeBody,
  createVendorBody,
  listDirectoryQuery,
  updateEmployeeBody,
  updateVendorBody,
} from "../schemas/directories.js";
import * as controller from "../controllers/directories.js";
import type { RouteContext } from "./context.js";

const TAGS = ["directories"];

// ---------------------------------------------------------------------------
// Employees  (/api/v1/orgs/:orgId/employees)
// ---------------------------------------------------------------------------

export async function employeeRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.directories;
  const ownerOnly = requireOrgOwner(db);

  app.get(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "List employees (owner only)",
        security: bearerSecurity,
        params: orgParams,
        querystring: listDirectoryQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(listDirectoryQuery, request.query);
      return controller.listEmployees(service, orgId, query);
    },
  );

  app.post(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Add an employee by @username and issue a single-use claim invite (owner only)",
        security: bearerSecurity,
        params: orgParams,
        body: createEmployeeBody,
      }),
    },
    async (request, reply) => {
      const { orgId } = parseInput(orgParams, request.params);
      const body = parseInput(createEmployeeBody, request.body);
      const result = await controller.createEmployee(service, request.auth!, orgId, body);
      reply.code(201);
      return result;
    },
  );

  app.get(
    "/:employeeId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get an employee",
        security: bearerSecurity,
        params: orgEmployeeParams,
      }),
    },
    async (request) => {
      const { orgId, employeeId } = parseInput(orgEmployeeParams, request.params);
      return controller.getEmployee(service, orgId, employeeId);
    },
  );

  app.patch(
    "/:employeeId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Update an employee (username editable only while PENDING_CLAIM)",
        security: bearerSecurity,
        params: orgEmployeeParams,
        body: updateEmployeeBody,
      }),
    },
    async (request) => {
      const { orgId, employeeId } = parseInput(orgEmployeeParams, request.params);
      const body = parseInput(updateEmployeeBody, request.body);
      return controller.updateEmployee(service, request.auth!, orgId, employeeId, body);
    },
  );

  app.post(
    "/:employeeId/claim-invite",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Issue/reissue a single-use employee claim invite; earlier unused invites are revoked",
        security: bearerSecurity,
        params: orgEmployeeParams,
      }),
    },
    async (request) => {
      const { orgId, employeeId } = parseInput(orgEmployeeParams, request.params);
      return controller.issueEmployeeClaimInvite(service, request.auth!, orgId, employeeId);
    },
  );

  app.post(
    "/:employeeId/release-claim",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Release an employee's claimed username (unlinks their wallet → PENDING_CLAIM)",
        security: bearerSecurity,
        params: orgEmployeeParams,
      }),
    },
    async (request) => {
      const { orgId, employeeId } = parseInput(orgEmployeeParams, request.params);
      return controller.releaseEmployeeClaim(service, request.auth!, orgId, employeeId);
    },
  );
}

// ---------------------------------------------------------------------------
// Suppliers  (/api/v1/orgs/:orgId/vendors)
// ---------------------------------------------------------------------------

export async function vendorRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.directories;
  const ownerOnly = requireOrgOwner(db);

  app.get(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "List business partners (owner only)",
        security: bearerSecurity,
        params: orgParams,
        querystring: listDirectoryQuery,
      }),
    },
    async (request) => {
      const { orgId } = parseInput(orgParams, request.params);
      const query = parseInput(listDirectoryQuery, request.query);
      return controller.listVendors(service, orgId, query);
    },
  );

  app.post(
    "/",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Add another Veyro business as a business partner by its business username (owner only)",
        security: bearerSecurity,
        params: orgParams,
        body: createVendorBody,
      }),
    },
    async (request, reply) => {
      const { orgId } = parseInput(orgParams, request.params);
      const body = parseInput(createVendorBody, request.body);
      const result = await controller.createVendor(service, request.auth!, orgId, body);
      reply.code(201);
      return result;
    },
  );

  app.get(
    "/:vendorId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get a business partner",
        security: bearerSecurity,
        params: orgVendorParams,
      }),
    },
    async (request) => {
      const { orgId, vendorId } = parseInput(orgVendorParams, request.params);
      return controller.getVendor(service, orgId, vendorId);
    },
  );

  app.patch(
    "/:vendorId",
    {
      preHandler: [requireAuth, ownerOnly],
      schema: routeSchema({
        tags: TAGS,
        summary: "Update business partner terms (WHT rate, payment terms, contact email, status)",
        security: bearerSecurity,
        params: orgVendorParams,
        body: updateVendorBody,
      }),
    },
    async (request) => {
      const { orgId, vendorId } = parseInput(orgVendorParams, request.params);
      const body = parseInput(updateVendorBody, request.body);
      return controller.updateVendor(service, request.auth!, orgId, vendorId, body);
    },
  );
}
