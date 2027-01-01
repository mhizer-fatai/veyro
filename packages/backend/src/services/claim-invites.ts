import { createHash, randomBytes } from "node:crypto";
import type { DbExecutor } from "../db/types.js";
import * as invites from "../repositories/claim-invites.js";

/** Invite links are bearer credentials, so keep their lifetime short. */
export const CLAIM_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface IssuedClaimInvite {
  /** Shown to the employer once; never stored or logged by the backend. */
  token: string;
  expiresAt: string;
}

export function hashClaimInviteToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Issues a fresh 256-bit invite and revokes all earlier unused invites for the
 * employee. Only the SHA-256 hash reaches the database.
 */
export async function issueClaimInvite(
  db: DbExecutor,
  input: { employeeId: string; orgId: string; createdBy: string },
): Promise<IssuedClaimInvite> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + CLAIM_INVITE_TTL_MS);
  await invites.revokeActiveClaimInvites(db, input.employeeId);
  const invite = await invites.createClaimInvite(db, {
    ...input,
    tokenHash: hashClaimInviteToken(token),
    expiresAt,
  });
  return { token, expiresAt: invite.expiresAt };
}
