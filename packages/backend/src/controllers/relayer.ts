import type { AuthContext } from "../auth/guard.js";
import type { RelayerService } from "../services/relayer.js";

export async function getRelayerStatus(service: RelayerService, auth: AuthContext) {
  return service.getStatus(auth);
}

export async function requestGas(
  service: RelayerService,
  auth: AuthContext,
  meta: { ipHash?: string | null; reason?: string },
) {
  return service.requestDrip(auth, meta);
}
