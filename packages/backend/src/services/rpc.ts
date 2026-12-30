import { fallback, http, type Transport } from "viem";
import { RPC_URL } from "../config/deployment.js";
import { env } from "../config/env.js";

/**
 * Transport for server-side chain reads: the public BSC Testnet RPC first, then the RPC in
 * `BSC_TESTNET_RPC_URL` (for example an Alchemy URL) when the public one fails — rate limited,
 * challenged, timing out, or missing old receipts/logs. Without that variable only the public
 * RPC is used.
 */
/** The fallback RPC URL from the environment (e.g. Alchemy), or null when none is configured. */
export function fallbackRpcUrl(): string | null {
  const backup = env.BSC_TESTNET_RPC_URL.trim();
  return backup && backup !== RPC_URL ? backup : null;
}

export function chainTransport(primary: string = RPC_URL): Transport {
  const backup = env.BSC_TESTNET_RPC_URL.trim();
  const urls = backup && backup !== primary ? [primary, backup] : [primary];
  return fallback(
    urls.map((url) => http(url, { timeout: 15_000 })),
    { retryCount: 1, retryDelay: 300 },
  );
}
