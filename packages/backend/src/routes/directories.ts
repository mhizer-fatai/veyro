import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/guard.js";
import { createOrgGuard } from "../middleware/org-guard.js";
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
  const canRead = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);
  const canWrite = createOrgGuard(db, ["OWNER", "OPS_ADMIN"]);

  app.get(
    "/",
    {
      preHandler: [requireAuth, canRead],
      schema: routeSchema({
        tags: TAGS,
        summary: "List employees (OWNER / APPROVER / OPS_ADMIN)",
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
      preHandler: [requireAuth, canWrite],
      schema: routeSchema({
        tags: TAGS,
        summary: "Add an employee to the payroll directory (OWNER / OPS_ADMIN)",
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
      preHandler: [requireAuth, canRead],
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
      preHandler: [requireAuth, canWrite],
      schema: routeSchema({
        tags: TAGS,
        summary: "Update an employee (OWNER / OPS_ADMIN)",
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
}

// ---------------------------------------------------------------------------
// Vendors  (/api/v1/orgs/:orgId/vendors)
// ---------------------------------------------------------------------------

export async function vendorRoutes(app: FastifyInstance, opts: { ctx: RouteContext }): Promise<void> {
  const { db, services } = opts.ctx;
  const service = services.directories;
  const canRead = createOrgGuard(db, ["OWNER", "APPROVER", "OPS_ADMIN"]);
  const canWrite = createOrgGuard(db, ["OWNER", "OPS_ADMIN"]);

  app.get(
    "/",
    {
      preHandler: [requireAuth, canRead],
      schema: routeSchema({
        tags: TAGS,
        summary: "List vendors (OWNER / APPROVER / OPS_ADMIN)",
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
      preHandler: [requireAuth, canWrite],
      schema: routeSchema({
        tags: TAGS,
        summary: "Add a vendor to the accounts-payable directory (OWNER / OPS_ADMIN)",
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
      preHandler: [requireAuth, canRead],
      schema: routeSchema({
        tags: TAGS,
        summary: "Get a vendor",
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
      preHandler: [requireAuth, canWrite],
      schema: routeSchema({
        tags: TAGS,
        summary: "Update a vendor (OWNER / OPS_ADMIN)",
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
