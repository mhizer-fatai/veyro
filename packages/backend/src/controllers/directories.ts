import type { AuthContext } from "../auth/guard.js";
import type {
  DirectoriesService,
  CreateEmployeeInput,
  UpdateEmployeeInput,
  CreateVendorInput,
  UpdateVendorInput,
} from "../services/directories.js";

export interface DirectoryListQuery {
  status?: string;
  search?: string;
  limit: number;
  offset: number;
}

export async function listEmployees(service: DirectoriesService, orgId: string, query: DirectoryListQuery) {
  const { items, total } = await service.listEmployees(orgId, query);
  return { items, total, limit: query.limit, offset: query.offset };
}

export async function getEmployee(service: DirectoriesService, orgId: string, employeeId: string) {
  return { employee: await service.getEmployee(orgId, employeeId) };
}

export async function createEmployee(
  service: DirectoriesService,
  auth: AuthContext,
  orgId: string,
  body: CreateEmployeeInput,
) {
  return service.createEmployee(auth, orgId, body);
}

export async function updateEmployee(
  service: DirectoriesService,
  auth: AuthContext,
  orgId: string,
  employeeId: string,
  body: UpdateEmployeeInput,
) {
  return { employee: await service.updateEmployee(auth, orgId, employeeId, body) };
}

export async function releaseEmployeeClaim(
  service: DirectoriesService,
  auth: AuthContext,
  orgId: string,
  employeeId: string,
) {
  return { employee: await service.releaseEmployeeClaim(auth, orgId, employeeId) };
}

export async function issueEmployeeClaimInvite(
  service: DirectoriesService,
  auth: AuthContext,
  orgId: string,
  employeeId: string,
) {
  return service.issueEmployeeClaimInvite(auth, orgId, employeeId);
}

export async function listMyEmployeeProfiles(service: DirectoriesService, auth: AuthContext) {
  return { items: await service.listEmployeeProfilesForUser(auth.userId) };
}

export async function listVendors(service: DirectoriesService, orgId: string, query: DirectoryListQuery) {
  const { items, total } = await service.listVendors(orgId, query);
  return { items, total, limit: query.limit, offset: query.offset };
}

export async function getVendor(service: DirectoriesService, orgId: string, vendorId: string) {
  return { vendor: await service.getVendor(orgId, vendorId) };
}

export async function createVendor(
  service: DirectoriesService,
  auth: AuthContext,
  orgId: string,
  body: CreateVendorInput,
) {
  return { vendor: await service.createVendor(auth, orgId, body) };
}

export async function updateVendor(
  service: DirectoriesService,
  auth: AuthContext,
  orgId: string,
  vendorId: string,
  body: UpdateVendorInput,
) {
  return { vendor: await service.updateVendor(auth, orgId, vendorId, body) };
}
