import type { Db } from "../db/types.js";
import type { AuthContext } from "../auth/guard.js";
import {
  ClaimAlreadyClaimedError,
  ClaimInviteInvalidError,
  ClaimNotFoundError,
  ClaimWrongTypeError,
  ConflictError,
  NotFoundError,
} from "../errors.js";
import * as dirs from "../repositories/directories.js";

import * as orgs from "../repositories/organizations.js";
import * as usernames from "../repositories/usernames.js";
import { insertAuditLog } from "../repositories/audit.js";
import * as claimInvites from "../repositories/claim-invites.js";
import { hashClaimInviteToken } from "./claim-invites.js";

export interface ClaimResult {
  // Minimized claim response: no full name, email, tax ID, department, or tax rate.
  employee: {
    id: string;
    orgId: string;
    username: string;
    walletAddress: string | null;
    claimStatus: "PENDING_CLAIM" | "CLAIMED";
    status: string;
    claimedAt: string | null;
  };
  organization: { id: string; name: string; username: string };
}

function claimEmployeeView(employee: {
  id: string;
  orgId: string;
  username: string;
  walletAddress: string | null;
  claimStatus: "PENDING_CLAIM" | "CLAIMED";
  status: string;
  claimedAt: string | null;
}): ClaimResult["employee"] {
  return {
    id: employee.id,
    orgId: employee.orgId,
    username: employee.username,
    walletAddress: employee.walletAddress,
    claimStatus: employee.claimStatus,
    status: employee.status,
    claimedAt: employee.claimedAt,
  };
}

/**
 * Employee username claims. A business reserves an employee @username and
 * issues a high-entropy, expiring, single-use invite. Knowing/guessing the
 * username is not enough: the claiming wallet must present that invite.
 */
export function createClaimsService(db: Db) {
  return {
    async claimEmployee(actor: AuthContext, input: { username: string; inviteToken?: string }): Promise<ClaimResult> {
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
          return { employee: claimEmployeeView(employee), organization };
        }

        if (employee.status !== "ACTIVE") {
          throw new ConflictError("This employee record is not active. Ask the business owner to reactivate it.");
        }

        if (!input.inviteToken) throw new ClaimInviteInvalidError();
        const invite = await claimInvites.lockUsableClaimInvite(
          tx,
          employee.id,
          hashClaimInviteToken(input.inviteToken),
        );
        if (!invite) throw new ClaimInviteInvalidError();

        const updated = await dirs.bindEmployeeClaim(tx, employee.id, actor.userId, actor.walletAddress);
        if (!updated) throw new NotFoundError("Employee not found");
        await usernames.markUsernameClaimed(tx, input.username, actor.userId);
        await claimInvites.consumeClaimInvite(tx, invite.id);
        await claimInvites.revokeActiveClaimInvites(tx, employee.id);
        await insertAuditLog(tx, {
          orgId: org.id,
          actorUserId: actor.userId,
          actorWallet: actor.walletAddress,
          action: "EMPLOYEE_CLAIMED",
          entityType: "EMPLOYEE",
          entityId: employee.id,
          metadata: {},
        });
        return { employee: claimEmployeeView(updated), organization };
      });
    },
  };
}

export type ClaimsService = ReturnType<typeof createClaimsService>;
