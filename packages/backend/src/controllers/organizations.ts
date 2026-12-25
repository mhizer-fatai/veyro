import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext, OrganizationsService, CreateOrganizationInput, UpdateOrganizationInput } from "../services/organizations.js";
import type { OrgRole } from "../repositories/organizations.js";

export async function createOrganization(service: OrganizationsService, auth: AuthContext, body: CreateOrganizationInput) {
  return { organization: await service.createOrganization(auth, body) };
}

export async function listOrganizations(service: OrganizationsService, auth: AuthContext) {
  return { organizations: await service.listOrganizations(auth) };
}

export async function getOrganization(service: OrganizationsService, orgId: string) {
  return { organization: await service.getOrganization(orgId) };
}

export async function updateOrganization(
  service: OrganizationsService,
  auth: AuthContext,
  membership: MembershipContext,
  body: UpdateOrganizationInput,
) {
  return { organization: await service.updateOrganization(auth, membership, body) };
}

export async function listMembers(service: OrganizationsService, orgId: string) {
  return { members: await service.listMembers(orgId) };
}

export async function addMember(
  service: OrganizationsService,
  auth: AuthContext,
  membership: MembershipContext,
  body: { walletAddress: string; role: OrgRole },
) {
  return { member: await service.addMember(auth, membership, body) };
}

export async function updateMember(
  service: OrganizationsService,
  auth: AuthContext,
  membership: MembershipContext,
  userId: string,
  body: { role?: OrgRole; status?: "ACTIVE" | "INVITED" | "REVOKED" },
) {
  return { member: await service.updateMember(auth, membership, userId, body) };
}

export async function revokeMember(
  service: OrganizationsService,
  auth: AuthContext,
  membership: MembershipContext,
  userId: string,
) {
  return { member: await service.revokeMember(auth, membership, userId) };
}
