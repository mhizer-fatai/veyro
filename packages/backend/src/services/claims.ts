import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import {
  ClaimAlreadyClaimedError,
  ClaimNotFoundError,
  ClaimWrongTypeError,
  ConflictError,
  NotFoundError,
} from "../errors.js";
import * as dirs from "../repositories/directories.js";
import type { EmployeeRecord } from "../repositories/directories.js";
import * as orgs from "../repositories/organizations.js";
import * as usernames from "../repositories/usernames.js";
import { insertAuditLog } from "../repositories/audit.js";

export interface ClaimResult {
  employee: EmployeeRecord;
  organization: { id: string; name: string; username: string };
}

/**
 * Employee username claims. A business reserves an employee @username; the
 * first wallet that proves the username via SIWE binds to that employee record.
 */
export function createClaimsService(db: Db) {
  return {
    async claimEmployee(actor: AuthContext, input: { username: string }): Promise<ClaimResult> {
      return db.transaction(async (tx) => {
        const record = await usernames.lockUsername(tx, input.username);
        if (!record) throw new ClaimNotFoundError(input.username);
        if (record.accountType !== "EMPLOYEE") throw new ClaimWrongTypeError(input.username, record.accountType);
        if (record.claimedBy && record.claimedBy !== actor.userId) throw new ClaimAlreadyClaimedError(input.username);

        const employee = await dirs.getEmployeeByUsername(tx, input.username);
        if (!employee) throw new ClaimNotFoundError(input.username);
        if (employee.userId && employee.userId !== actor.userId) throw new ClaimAlreadyClaimedError(input.username);

        const org = await orgs.getOrganizationById(tx, employee.orgId);
        if (!org) throw new NotFoundError("Organization not found");
        const organization = { id: org.id, name: org.name, username: org.username };

        // Idempotent: the same wallet claiming the same username again just succeeds.
        if (
          employee.userId === actor.userId &&
          employee.walletAddress === actor.walletAddress &&
          record.claimedBy === actor.userId
        ) {
          return { employee, organization };
        }

        if (employee.status !== "ACTIVE") {
          throw new ConflictError("This employee record is not active. Ask the business owner to reactivate it.");
        }

        const updated = await dirs.bindEmployeeClaim(tx, employee.id, actor.userId, actor.walletAddress);
        if (!updated) throw new NotFoundError("Employee not found");
        await usernames.markUsernameClaimed(tx, input.username, actor.userId);
        await insertAuditLog(tx, {
          orgId: org.id,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "EMPLOYEE_CLAIMED",
          entityType: "EMPLOYEE",
          entityId: employee.id,
          metadata: { username: input.username },
        });
        return { employee: updated, organization };
      });
    },
  };
}

export type ClaimsService = ReturnType<typeof createClaimsService>;
