import type { Db } from "../db/types.js";
import { listAuditLog } from "../repositories/audit.js";
import type { AuditLogFilters, AuditLogRecord } from "../repositories/audit.js";

export function createAuditService(db: Db) {
  return {
    async list(
      orgId: string,
      filters: AuditLogFilters,
    ): Promise<{ items: AuditLogRecord[]; total: number }> {
      return listAuditLog(db, orgId, filters);
    },
  };
}

export type AuditService = ReturnType<typeof createAuditService>;
