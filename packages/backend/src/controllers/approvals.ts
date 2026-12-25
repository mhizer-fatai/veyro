import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "../services/organizations.js";
import type { ApprovalsService } from "../services/approvals.js";
import type { ApprovalEntity, ApprovalStatus } from "../repositories/approvals.js";

export async function listApprovals(
  service: ApprovalsService,
  orgId: string,
  query: { status?: ApprovalStatus; entityType?: ApprovalEntity; entityId?: string; limit: number; offset: number },
) {
  const { items, total } = await service.listApprovals(orgId, query);
  return { items, total, limit: query.limit, offset: query.offset };
}

export async function decideApproval(
  service: ApprovalsService,
  auth: AuthContext,
  membership: MembershipContext,
  approvalId: string,
  body: { decision: "APPROVE" | "REJECT"; note?: string },
) {
  return service.decideApproval(auth, membership, approvalId, body);
}
