import type { DbExecutor } from "../db/types.js";
import { iso } from "./mappers.js";

export interface ClaimInviteRecord {
  id: string;
  employeeId: string;
  orgId: string;
  expiresAt: string;
  consumedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface ClaimInviteRow {
  id: string;
  employee_id: string;
  org_id: string;
  expires_at: unknown;
  consumed_at: unknown;
  revoked_at: unknown;
  created_at: unknown;
}

const COLUMNS = `id, employee_id, org_id, expires_at, consumed_at, revoked_at, created_at`;

function mapInvite(row: ClaimInviteRow): ClaimInviteRecord {
  return {
    id: row.id,
    employeeId: row.employee_id,
    orgId: row.org_id,
    expiresAt: iso(row.expires_at) ?? "",
    consumedAt: iso(row.consumed_at),
    revokedAt: iso(row.revoked_at),
    createdAt: iso(row.created_at) ?? "",
  };
}

/** Revokes every unused invite for an employee. Used before reissue and on claim/release. */
export async function revokeActiveClaimInvites(db: DbExecutor, employeeId: string): Promise<void> {
  await db.query(
    `UPDATE employee_claim_invites
        SET revoked_at = now()
      WHERE employee_id = $1 AND consumed_at IS NULL AND revoked_at IS NULL`,
    [employeeId],
  );
}

export async function createClaimInvite(
  db: DbExecutor,
  input: { employeeId: string; orgId: string; tokenHash: string; expiresAt: Date; createdBy: string },
): Promise<ClaimInviteRecord> {
  const result = await db.query<ClaimInviteRow>(
    `INSERT INTO employee_claim_invites (employee_id, org_id, token_hash, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${COLUMNS}`,
    [input.employeeId, input.orgId, input.tokenHash, input.expiresAt.toISOString(), input.createdBy],
  );
  return mapInvite(result.rows[0]!);
}

/**
 * Locks and returns a currently usable invite for exactly this employee/token.
 * Expired, consumed, revoked, and wrong-employee tokens all return null so the
 * API does not reveal which part failed.
 */
export async function lockUsableClaimInvite(
  db: DbExecutor,
  employeeId: string,
  tokenHash: string,
): Promise<ClaimInviteRecord | null> {
  const result = await db.query<ClaimInviteRow>(
    `SELECT ${COLUMNS}
       FROM employee_claim_invites
      WHERE employee_id = $1
        AND token_hash = $2
        AND consumed_at IS NULL
        AND revoked_at IS NULL
        AND expires_at > now()
      FOR UPDATE`,
    [employeeId, tokenHash],
  );
  const row = result.rows[0];
  return row ? mapInvite(row) : null;
}

export async function consumeClaimInvite(db: DbExecutor, inviteId: string): Promise<void> {
  await db.query(`UPDATE employee_claim_invites SET consumed_at = now() WHERE id = $1`, [inviteId]);
}
