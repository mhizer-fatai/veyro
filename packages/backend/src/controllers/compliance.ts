import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "../services/organizations.js";
import type { ComplianceService, DisclosureInput } from "../services/compliance.js";
import type { ApprovalEntity } from "../repositories/approvals.js";
import type { DisclosureEntity } from "../repositories/compliance.js";

export async function listAuditors(service: ComplianceService, orgId: string) {
  return { auditors: await service.listAuditors(orgId) };
}

export async function addAuditor(
  service: ComplianceService,
  auth: AuthContext,
  membership: MembershipContext,
  body: { auditorWallet: string; displayName?: string; firm?: string; txHashSet?: string },
) {
  return { auditor: await service.addAuditor(auth, membership, body) };
}

export async function updateAuditor(
  service: ComplianceService,
  auth: AuthContext,
  membership: MembershipContext,
  auditorWallet: string,
  body: { approved?: boolean; displayName?: string; firm?: string; txHashSet?: string },
) {
  return { auditor: await service.updateAuditor(auth, membership, auditorWallet, body) };
}

export async function listAuditorAccessGrants(
  service: ComplianceService,
  orgId: string,
  filters: { auditorWallet?: string; entityType?: ApprovalEntity; entityId?: string },
) {
  return { grants: await service.listAuditorAccessGrants(orgId, filters) };
}

export async function grantAuditorAccess(
  service: ComplianceService,
  auth: AuthContext,
  membership: MembershipContext,
  entityType: ApprovalEntity,
  entityId: string,
  body: { auditorWallet: string; txHash: string },
) {
  return { grant: await service.grantAuditorAccess(auth, membership, entityType, entityId, body) };
}

export async function getAuditorAccess(service: ComplianceService, orgId: string, auditorWallet: string) {
  return service.getAuditorAccess(orgId, auditorWallet);
}

export async function createPayslipDisclosure(
  service: ComplianceService,
  auth: AuthContext,
  membership: MembershipContext,
  runId: string,
  position: number,
  body: DisclosureInput,
) {
  return { disclosure: await service.createPayslipDisclosure(auth, membership, runId, position, body) };
}

export async function createInvoiceDisclosure(
  service: ComplianceService,
  auth: AuthContext,
  membership: MembershipContext,
  invoiceId: string,
  body: DisclosureInput,
) {
  return { disclosure: await service.createInvoiceDisclosure(auth, membership, invoiceId, body) };
}

export async function revokeDisclosure(
  service: ComplianceService,
  auth: AuthContext,
  membership: MembershipContext,
  disclosureId: string,
  body: { txHashRevoked?: string },
) {
  return { disclosure: await service.revokeDisclosure(auth, membership, disclosureId, body) };
}

export async function listOrgDisclosures(
  service: ComplianceService,
  orgId: string,
  query: { entityType?: DisclosureEntity; entityId?: string; limit: number; offset: number },
) {
  const { items, total } = await service.listOrgDisclosures(orgId, query);
  return { items, total, limit: query.limit, offset: query.offset };
}

export async function listRunDisclosures(
  service: ComplianceService,
  orgId: string,
  runId: string,
  query: { limit: number; offset: number },
) {
  const { items, total } = await service.listRunDisclosures(orgId, runId, query);
  return { items, total, limit: query.limit, offset: query.offset };
}

export async function listMyDisclosures(service: ComplianceService, auth: AuthContext) {
  const [granted, shared] = await Promise.all([
    service.listGrantedDisclosures(auth.walletAddress),
    service.listSharedDisclosures(auth.walletAddress),
  ]);
  return { granted, shared };
}
