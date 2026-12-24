import type { DbExecutor } from "../db/types.js";
import { iso } from "./mappers.js";
import type { OrgRole } from "./organizations.js";

export type ApprovalEntity = "PAYROLL_RUN" | "INVOICE";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface ApprovalRecord {
  id: string;
  orgId: string;
  entityType: ApprovalEntity;
  entityId: string;
  step: number;
  requiredRole: OrgRole;
  status: ApprovalStatus;
  approverUserId: string | null;
  note: string | null;
  decidedAt: string | null;
  createdAt: string;
}

interface ApprovalRow {
  id: string;
  org_id: string;
  entity_type: ApprovalEntity;
  entity_id: string;
  step: number;
  required_role: OrgRole;
  status: ApprovalStatus;
  approver_user_id: string | null;
  note: string | null;
  decided_at: unknown;
  created_at: unknown;
}

const APPROVAL_COLUMNS = `id, org_id, entity_type, entity_id, step, required_role, status,
  approver_user_id, note, decided_at, created_at`;

function mapApproval(row: ApprovalRow): ApprovalRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    step: row.step,
    requiredRole: row.required_role,
    status: row.status,
    approverUserId: row.approver_user_id,
    note: row.note,
    decidedAt: iso(row.decided_at),
    createdAt: iso(row.created_at) ?? "",
  };
}

export async function createApproval(
  db: DbExecutor,
  input: { orgId: string; entityType: ApprovalEntity; entityId: string; requiredRole?: OrgRole; step?: number },
): Promise<ApprovalRecord> {
  const result = await db.query<ApprovalRow>(
    `INSERT INTO approvals (org_id, entity_type, entity_id, step, required_role)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${APPROVAL_COLUMNS}`,
    [input.orgId, input.entityType, input.entityId, input.step ?? 1, input.requiredRole ?? "APPROVER"],
  );
  return mapApproval(result.rows[0]!);
}

export async function getApproval(db: DbExecutor, orgId: string, approvalId: string): Promise<ApprovalRecord | null> {
  const result = await db.query<ApprovalRow>(
    `SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE org_id = $1 AND id = $2`,
    [orgId, approvalId],
  );
  const row = result.rows[0];
  return row ? mapApproval(row) : null;
}

export async function findPendingApproval(
  db: DbExecutor,
  entityType: ApprovalEntity,
  entityId: string,
): Promise<ApprovalRecord | null> {
  const result = await db.query<ApprovalRow>(
    `SELECT ${APPROVAL_COLUMNS} FROM approvals
     WHERE entity_type = $1 AND entity_id = $2 AND status = 'PENDING'
     ORDER BY step ASC, created_at ASC LIMIT 1`,
    [entityType, entityId],
  );
  const row = result.rows[0];
  return row ? mapApproval(row) : null;
}

export async function listApprovals(
  db: DbExecutor,
  orgId: string,
  filters: { status?: ApprovalStatus; entityType?: ApprovalEntity; entityId?: string; limit: number; offset: number },
): Promise<{ items: ApprovalRecord[]; total: number }> {
  const where = ["org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
  if (filters.status) {
    where.push(`status = $${index}`);
    values.push(filters.status);
    index += 1;
  }
  if (filters.entityType) {
    where.push(`entity_type = $${index}`);
    values.push(filters.entityType);
    index += 1;
  }
  if (filters.entityId) {
    where.push(`entity_id = $${index}`);
    values.push(filters.entityId);
    index += 1;
  }
  const totalResult = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM approvals WHERE ${where.join(" AND ")}`,
    values,
  );
  const result = await db.query<ApprovalRow>(
    `SELECT ${APPROVAL_COLUMNS} FROM approvals WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC, id DESC LIMIT $${index} OFFSET $${index + 1}`,
    [...values, filters.limit, filters.offset],
  );
  return { total: Number(totalResult.rows[0]?.count ?? "0"), items: result.rows.map(mapApproval) };
}

export async function decideApproval(
  db: DbExecutor,
  orgId: string,
  approvalId: string,
  decision: { status: Exclude<ApprovalStatus, "PENDING">; approverUserId: string; note?: string | null },
): Promise<ApprovalRecord | null> {
  const result = await db.query<ApprovalRow>(
    `UPDATE approvals
     SET status = $3, approver_user_id = $4, note = $5, decided_at = now()
     WHERE org_id = $1 AND id = $2 AND status = 'PENDING'
     RETURNING ${APPROVAL_COLUMNS}`,
    [orgId, approvalId, decision.status, decision.approverUserId, decision.note ?? null],
  );
  const row = result.rows[0];
  return row ? mapApproval(row) : null;
}

/** Rejects any pending approvals for an entity that has been cancelled (system action, no approver). */
export async function closePendingApprovalsForEntity(
  db: DbExecutor,
  entityType: ApprovalEntity,
  entityId: string,
  note: string,
): Promise<number> {
  const result = await db.query(
    `UPDATE approvals SET status = 'REJECTED', note = $3, decided_at = now()
     WHERE entity_type = $1 AND entity_id = $2 AND status = 'PENDING'`,
    [entityType, entityId, note],
  );
  return result.rowCount;
}
