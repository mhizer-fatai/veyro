import type { DbExecutor } from "../db/types.js";
import { iso, toDate } from "./mappers.js";
import type { ApprovalEntity } from "./approvals.js";

// ---------------------------------------------------------------------------
// Auditors (mirror of on-chain VeyroComplianceACL approvals)
// ---------------------------------------------------------------------------

export interface AuditorRecord {
  orgId: string;
  auditorWallet: string;
  displayName: string | null;
  firm: string | null;
  approved: boolean;
  txHashSet: string | null;
  txHashGranted: string | null;
  createdAt: string;
}

interface AuditorRow {
  org_id: string;
  auditor_wallet: string;
  display_name: string | null;
  firm: string | null;
  approved: boolean;
  tx_hash_set: string | null;
  tx_hash_granted: string | null;
  created_at: unknown;
}

function mapAuditor(row: AuditorRow): AuditorRecord {
  return {
    orgId: row.org_id,
    auditorWallet: row.auditor_wallet,
    displayName: row.display_name,
    firm: row.firm,
    approved: row.approved,
    txHashSet: row.tx_hash_set,
    txHashGranted: row.tx_hash_granted,
    createdAt: iso(row.created_at) ?? "",
  };
}

export async function upsertAuditor(
  db: DbExecutor,
  input: {
    orgId: string;
    auditorWallet: string;
    displayName?: string | null;
    firm?: string | null;
    approved?: boolean;
    txHashSet?: string | null;
  },
): Promise<AuditorRecord> {
  const result = await db.query<AuditorRow>(
    `INSERT INTO compliance_auditors (org_id, auditor_wallet, display_name, firm, approved, tx_hash_set)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (org_id, auditor_wallet) DO UPDATE SET
       display_name = COALESCE($3, compliance_auditors.display_name),
       firm = COALESCE($4, compliance_auditors.firm),
       approved = $5,
       tx_hash_set = COALESCE($6, compliance_auditors.tx_hash_set)
     RETURNING org_id, auditor_wallet, display_name, firm, approved, tx_hash_set, tx_hash_granted, created_at`,
    [input.orgId, input.auditorWallet, input.displayName ?? null, input.firm ?? null, input.approved ?? true, input.txHashSet ?? null],
  );
  return mapAuditor(result.rows[0]!);
}

export async function getAuditor(db: DbExecutor, orgId: string, auditorWallet: string): Promise<AuditorRecord | null> {
  const result = await db.query<AuditorRow>(
    `SELECT org_id, auditor_wallet, display_name, firm, approved, tx_hash_set, tx_hash_granted, created_at
     FROM compliance_auditors WHERE org_id = $1 AND auditor_wallet = $2`,
    [orgId, auditorWallet],
  );
  const row = result.rows[0];
  return row ? mapAuditor(row) : null;
}

export async function listAuditors(db: DbExecutor, orgId: string): Promise<AuditorRecord[]> {
  const result = await db.query<AuditorRow>(
    `SELECT org_id, auditor_wallet, display_name, firm, approved, tx_hash_set, tx_hash_granted, created_at
     FROM compliance_auditors WHERE org_id = $1 ORDER BY created_at ASC`,
    [orgId],
  );
  return result.rows.map(mapAuditor);
}

export async function updateAuditor(
  db: DbExecutor,
  orgId: string,
  auditorWallet: string,
  patch: { approved?: boolean; displayName?: string | null; firm?: string | null; txHashSet?: string | null },
): Promise<AuditorRecord | null> {
  const sets: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  if (patch.approved !== undefined) {
    sets.push(`approved = $${index}`);
    values.push(patch.approved);
    index += 1;
  }
  if (patch.displayName !== undefined) {
    sets.push(`display_name = $${index}`);
    values.push(patch.displayName);
    index += 1;
  }
  if (patch.firm !== undefined) {
    sets.push(`firm = $${index}`);
    values.push(patch.firm);
    index += 1;
  }
  if (patch.txHashSet !== undefined) {
    sets.push(`tx_hash_set = $${index}`);
    values.push(patch.txHashSet);
    index += 1;
  }
  if (sets.length === 0) return getAuditor(db, orgId, auditorWallet);
  values.push(orgId, auditorWallet);
  const result = await db.query<AuditorRow>(
    `UPDATE compliance_auditors SET ${sets.join(", ")}
     WHERE org_id = $${index} AND auditor_wallet = $${index + 1}
     RETURNING org_id, auditor_wallet, display_name, firm, approved, tx_hash_set, tx_hash_granted, created_at`,
    values,
  );
  const row = result.rows[0];
  return row ? mapAuditor(row) : null;
}

// ---------------------------------------------------------------------------
// Per-run / per-invoice auditor ACL access grants
// ---------------------------------------------------------------------------

export interface AuditorAccessGrantRecord {
  id: string;
  orgId: string;
  entityType: ApprovalEntity;
  entityId: string;
  auditorWallet: string;
  txHash: string;
  createdAt: string;
}

interface AuditorAccessRow {
  id: string;
  org_id: string;
  entity_type: ApprovalEntity;
  entity_id: string;
  auditor_wallet: string;
  tx_hash: string;
  created_at: unknown;
}

function mapAccessGrant(row: AuditorAccessRow): AuditorAccessGrantRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    auditorWallet: row.auditor_wallet,
    txHash: row.tx_hash,
    createdAt: iso(row.created_at) ?? "",
  };
}

export async function upsertAuditorAccessGrant(
  db: DbExecutor,
  input: { orgId: string; entityType: ApprovalEntity; entityId: string; auditorWallet: string; txHash: string },
): Promise<AuditorAccessGrantRecord> {
  const result = await db.query<AuditorAccessRow>(
    `INSERT INTO auditor_access_grants (org_id, entity_type, entity_id, auditor_wallet, tx_hash)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (entity_type, entity_id, auditor_wallet)
     DO UPDATE SET tx_hash = EXCLUDED.tx_hash
     RETURNING id, org_id, entity_type, entity_id, auditor_wallet, tx_hash, created_at`,
    [input.orgId, input.entityType, input.entityId, input.auditorWallet, input.txHash],
  );
  return mapAccessGrant(result.rows[0]!);
}

export async function getAuditorAccessGrant(
  db: DbExecutor,
  orgId: string,
  entityType: ApprovalEntity,
  entityId: string,
  auditorWallet: string,
): Promise<AuditorAccessGrantRecord | null> {
  const result = await db.query<AuditorAccessRow>(
    `SELECT id, org_id, entity_type, entity_id, auditor_wallet, tx_hash, created_at
     FROM auditor_access_grants
     WHERE org_id = $1 AND entity_type = $2 AND entity_id = $3 AND auditor_wallet = $4`,
    [orgId, entityType, entityId, auditorWallet],
  );
  const row = result.rows[0];
  return row ? mapAccessGrant(row) : null;
}

export async function listAuditorAccessGrants(
  db: DbExecutor,
  orgId: string,
  filters: { auditorWallet?: string; entityType?: ApprovalEntity; entityId?: string } = {},
): Promise<AuditorAccessGrantRecord[]> {
  const where = ["org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
  if (filters.auditorWallet) {
    where.push(`auditor_wallet = $${index}`);
    values.push(filters.auditorWallet);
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
  const result = await db.query<AuditorAccessRow>(
    `SELECT id, org_id, entity_type, entity_id, auditor_wallet, tx_hash, created_at
     FROM auditor_access_grants WHERE ${where.join(" AND ")} ORDER BY created_at DESC`,
    values,
  );
  return result.rows.map(mapAccessGrant);
}

// ---------------------------------------------------------------------------
// Selective disclosure grants (time-boxed payslip / invoice disclosure)
// ---------------------------------------------------------------------------

export type DisclosureEntity = "PAYSLIP" | "INVOICE";

export interface DisclosureRecord {
  id: string;
  orgId: string;
  onchainGrantId: string;
  entityType: DisclosureEntity;
  entityId: string;
  grantorWallet: string;
  viewerWallet: string;
  label: string | null;
  expiresAt: string;
  revokedAt: string | null;
  txHashGranted: string | null;
  txHashRevoked: string | null;
  createdAt: string;
}

interface DisclosureRow {
  id: string;
  org_id: string;
  onchain_grant_id: string;
  entity_type: DisclosureEntity;
  entity_id: string;
  grantor_wallet: string;
  viewer_wallet: string;
  label: string | null;
  expires_at: unknown;
  revoked_at: unknown;
  tx_hash_granted: string | null;
  tx_hash_revoked: string | null;
  created_at: unknown;
}

const DISCLOSURE_COLUMNS = `id, org_id, onchain_grant_id, entity_type, entity_id, grantor_wallet,
  viewer_wallet, label, expires_at, revoked_at, tx_hash_granted, tx_hash_revoked, created_at`;

function mapDisclosure(row: DisclosureRow): DisclosureRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    onchainGrantId: row.onchain_grant_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    grantorWallet: row.grantor_wallet,
    viewerWallet: row.viewer_wallet,
    label: row.label,
    expiresAt: iso(row.expires_at) ?? "",
    revokedAt: iso(row.revoked_at),
    txHashGranted: row.tx_hash_granted,
    txHashRevoked: row.tx_hash_revoked,
    createdAt: iso(row.created_at) ?? "",
  };
}

export async function createDisclosure(
  db: DbExecutor,
  input: {
    orgId: string;
    onchainGrantId: string;
    entityType: DisclosureEntity;
    entityId: string;
    grantorWallet: string;
    viewerWallet: string;
    label?: string | null;
    expiresAt: Date | string;
    txHashGranted?: string | null;
  },
): Promise<DisclosureRecord> {
  const result = await db.query<DisclosureRow>(
    `INSERT INTO disclosure_grants
       (org_id, onchain_grant_id, entity_type, entity_id, grantor_wallet, viewer_wallet, label, expires_at, tx_hash_granted)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING ${DISCLOSURE_COLUMNS}`,
    [
      input.orgId,
      input.onchainGrantId,
      input.entityType,
      input.entityId,
      input.grantorWallet,
      input.viewerWallet,
      input.label ?? null,
      input.expiresAt,
      input.txHashGranted ?? null,
    ],
  );
  return mapDisclosure(result.rows[0]!);
}

export async function getDisclosure(db: DbExecutor, orgId: string, disclosureId: string): Promise<DisclosureRecord | null> {
  const result = await db.query<DisclosureRow>(
    `SELECT ${DISCLOSURE_COLUMNS} FROM disclosure_grants WHERE org_id = $1 AND id = $2`,
    [orgId, disclosureId],
  );
  const row = result.rows[0];
  return row ? mapDisclosure(row) : null;
}

export async function getDisclosureByOnchainId(
  db: DbExecutor,
  onchainGrantId: string,
): Promise<DisclosureRecord | null> {
  const result = await db.query<DisclosureRow>(
    `SELECT ${DISCLOSURE_COLUMNS} FROM disclosure_grants WHERE onchain_grant_id = $1`,
    [onchainGrantId],
  );
  const row = result.rows[0];
  return row ? mapDisclosure(row) : null;
}

export async function listDisclosuresByGrantor(db: DbExecutor, grantorWallet: string): Promise<DisclosureRecord[]> {
  const result = await db.query<DisclosureRow>(
    `SELECT ${DISCLOSURE_COLUMNS} FROM disclosure_grants WHERE grantor_wallet = $1 ORDER BY created_at DESC`,
    [grantorWallet],
  );
  return result.rows.map(mapDisclosure);
}

export async function listActiveDisclosuresForViewer(db: DbExecutor, viewerWallet: string): Promise<DisclosureRecord[]> {
  const result = await db.query<DisclosureRow>(
    `SELECT ${DISCLOSURE_COLUMNS} FROM disclosure_grants
     WHERE viewer_wallet = $1 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY created_at DESC`,
    [viewerWallet],
  );
  return result.rows.map(mapDisclosure);
}

export async function listDisclosuresForOrg(
  db: DbExecutor,
  orgId: string,
  filters: { entityType?: DisclosureEntity; entityId?: string; limit: number; offset: number },
): Promise<{ items: DisclosureRecord[]; total: number }> {
  const where = ["org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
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
    `SELECT count(*)::text AS count FROM disclosure_grants WHERE ${where.join(" AND ")}`,
    values,
  );
  const result = await db.query<DisclosureRow>(
    `SELECT ${DISCLOSURE_COLUMNS} FROM disclosure_grants WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC LIMIT $${index} OFFSET $${index + 1}`,
    [...values, filters.limit, filters.offset],
  );
  return { total: Number(totalResult.rows[0]?.count ?? "0"), items: result.rows.map(mapDisclosure) };
}

/** Lists disclosures for a known set of entity ids (e.g. all payslips of a run). */
export async function listDisclosuresForEntities(
  db: DbExecutor,
  orgId: string,
  entityType: DisclosureEntity,
  entityIds: string[],
  filters: { limit: number; offset: number },
): Promise<{ items: DisclosureRecord[]; total: number }> {
  if (entityIds.length === 0) return { items: [], total: 0 };
  const placeholders = entityIds.map((_, i) => `$${i + 3}`).join(", ");
  const where = `org_id = $1 AND entity_type = $2 AND entity_id IN (${placeholders})`;
  const values: unknown[] = [orgId, entityType, ...entityIds];
  const totalResult = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM disclosure_grants WHERE ${where}`,
    values,
  );
  const result = await db.query<DisclosureRow>(
    `SELECT ${DISCLOSURE_COLUMNS} FROM disclosure_grants WHERE ${where}
     ORDER BY created_at DESC LIMIT $${entityIds.length + 3} OFFSET $${entityIds.length + 4}`,
    [...values, filters.limit, filters.offset],
  );
  return {
    total: Number(totalResult.rows[0]?.count ?? "0"),
    items: result.rows.map(mapDisclosure),
  };
}

/** Marks a disclosure revoked. Returns null when it was not found or already revoked. */
export async function revokeDisclosure(
  db: DbExecutor,
  orgId: string,
  disclosureId: string,
  txHashRevoked?: string | null,
): Promise<DisclosureRecord | null> {
  const result = await db.query<DisclosureRow>(
    `UPDATE disclosure_grants
     SET revoked_at = now(), tx_hash_revoked = COALESCE($3, tx_hash_revoked)
     WHERE org_id = $1 AND id = $2 AND revoked_at IS NULL
     RETURNING ${DISCLOSURE_COLUMNS}`,
    [orgId, disclosureId, txHashRevoked ?? null],
  );
  const row = result.rows[0];
  return row ? mapDisclosure(row) : null;
}

/** Indexer helper: record the grant tx / on-chain grant id discovered from logs. */
export async function updateDisclosureFromChain(
  db: DbExecutor,
  onchainGrantId: string,
  patch: { txHashGranted?: string | null; revokedAt?: Date | null; txHashRevoked?: string | null },
): Promise<void> {
  await db.query(
    `UPDATE disclosure_grants
     SET tx_hash_granted = COALESCE($2, tx_hash_granted),
         revoked_at = COALESCE($3, revoked_at),
         tx_hash_revoked = COALESCE($4, tx_hash_revoked)
     WHERE onchain_grant_id = $1`,
    [onchainGrantId, patch.txHashGranted ?? null, patch.revokedAt ?? null, patch.txHashRevoked ?? null],
  );
}

/** Helper for tests / services: is the grant currently valid (unrevoked and not expired)? */
export function isDisclosureActive(record: DisclosureRecord, now: Date = new Date()): boolean {
  return record.revokedAt === null && toDate(record.expiresAt).getTime() > now.getTime();
}
