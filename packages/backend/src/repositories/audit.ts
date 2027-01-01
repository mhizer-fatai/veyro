import type { DbExecutor } from "../db/types.js";
import { iso } from "./mappers.js";

// ---------------------------------------------------------------------------
// Audit log (append-only; metadata MUST NOT contain monetary amounts or PII)
// ---------------------------------------------------------------------------

const SENSITIVE_METADATA_KEYS = new Set([
  "username",
  "businessusername",
  "name",
  "fullname",
  "legalname",
  "email",
  "contactemail",
  "taxid",
  "department",
  "invoicenumber",
  "ponumber",
  "label",
  "invitetoken",
  "referencesalt",
  "password",
  "token",
  "secret",
]);

/**
 * Defense-in-depth for audit metadata: call sites should pass IDs/counts/status
 * only, and this sanitizer drops known PII/secret keys recursively before storage.
 */
export function sanitizeAuditMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitizeAuditMetadata(item));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_METADATA_KEYS.has(key.toLowerCase())) continue;
    out[key] = sanitizeAuditMetadata(item);
  }
  return out;
}

export interface AuditEntry {
  orgId?: string | null;
  actorUserId?: string | null;
  actorWallet?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function insertAuditLog(db: DbExecutor, entry: AuditEntry): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (org_id, actor_user_id, actor_wallet, action, entity_type, entity_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      entry.orgId ?? null,
      entry.actorUserId ?? null,
      entry.actorWallet ?? null,
      entry.action,
      entry.entityType ?? null,
      entry.entityId ?? null,
      JSON.stringify(sanitizeAuditMetadata(entry.metadata ?? {})),
    ],
  );
}

export interface AuditLogRecord {
  id: string;
  orgId: string | null;
  actorUserId: string | null;
  actorWallet: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AuditLogFilters {
  action?: string;
  entityType?: string;
  entityId?: string;
  limit: number;
  offset: number;
}

export async function listAuditLog(
  db: DbExecutor,
  orgId: string,
  filters: AuditLogFilters,
): Promise<{ items: AuditLogRecord[]; total: number }> {
  const where: string[] = ["org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
  if (filters.action) {
    where.push(`action = $${index}`);
    values.push(filters.action);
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

  const countResult = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM audit_log WHERE ${where.join(" AND ")}`,
    values,
  );
  const result = await db.query<{
    id: string;
    org_id: string | null;
    actor_user_id: string | null;
    actor_wallet: string | null;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    metadata: Record<string, unknown>;
    created_at: unknown;
  }>(
    `SELECT id::text AS id, org_id, actor_user_id, actor_wallet, action, entity_type, entity_id, metadata, created_at
     FROM audit_log
     WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC, id DESC
     LIMIT $${index} OFFSET $${index + 1}`,
    [...values, filters.limit, filters.offset],
  );

  return {
    total: Number(countResult.rows[0]?.count ?? "0"),
    items: result.rows.map((row) => ({
      id: row.id,
      orgId: row.org_id,
      actorUserId: row.actor_user_id,
      actorWallet: row.actor_wallet,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      metadata: row.metadata ?? {},
      createdAt: iso(row.created_at) ?? "",
    })),
  };
}
