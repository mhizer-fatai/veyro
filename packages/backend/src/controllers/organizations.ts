import type { AuthContext } from "../auth/guard.js";
import type {
  MembershipContext,
  OrganizationsService,
  CreateOrganizationInput,
  UpdateOrganizationInput,
} from "../services/organizations.js";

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
