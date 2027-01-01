import type { AuthContext } from "../auth/guard.js";
import type { ClaimsService } from "../services/claims.js";

export async function claimEmployee(service: ClaimsService, auth: AuthContext, body: { username: string; inviteToken?: string }) {
  return service.claimEmployee(auth, body);
}
