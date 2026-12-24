import type { AuditLogFilters, AuditLogRecord } from "../repositories/audit.js";
import type { AuditService } from "../services/audit.js";

export async function listAuditLog(
  service: AuditService,
  orgId: string,
  query: AuditLogFilters,
): Promise<{ items: AuditLogRecord[]; total: number; limit: number; offset: number }> {
  const { items, total } = await service.list(orgId, query);
  return { items, total, limit: query.limit, offset: query.offset };
}
