import { bscTestnet as fheChain } from "@zama-fhe/sdk/chains";
import { memoryStorage } from "@zama-fhe/sdk";
import { web } from "@zama-fhe/sdk/web";
import { createConfig as createPrivyWagmiConfig } from "@privy-io/wagmi";
import { createConfig as createZamaConfig } from "@zama-fhe/react-sdk/wagmi";
import { createPublicClient, fallback, type Address } from "viem";
import { bscTestnet } from "viem/chains";
import { createConfig, http, injected } from "wagmi";
import deployment from "../../../contracts/deployments/97.json";
import { PRIVY_LOGIN } from "./privy";

const publicRpcUrl = import.meta.env.VITE_BSC_RPC_URL || "https://bsc-testnet-rpc.publicnode.com";
// Optional Alchemy (or other keyed) RPC. Build-time variable: it is visible in the browser bundle,
// so restrict the key to the site's domain in the provider.
const alchemyUrl = (import.meta.env.VITE_ALCHEMY_RPC_URL as string | undefined)?.trim() || "";
// History scans stay on the public RPC: its 10,000-block log ranges are what the scan is built
// around (and hints cover pruned logs). Alchemy's free tier rejects log ranges over 10 blocks.
const rpcUrl = publicRpcUrl;
// The Zama SDK (permits and decryption) reads chain state through this endpoint. A keyed RPC is
// steadier there than the throttled public one, which otherwise fails the permit with a plain
// "HTTP request failed."
const fheRpcUrl = alchemyUrl || publicRpcUrl;
// Tried after the primary for ordinary reads: the keyed RPC, then official BNB Chain RPCs (they do
// not serve eth_getLogs, but they cover ordinary reads).
const EXTRA_RPCS = [...(alchemyUrl ? [alchemyUrl] : []), "https://data-seed-prebsc-1-s1.bnbchain.org:8545", "https://data-seed-prebsc-2-s1.bnbchain.org:8545"];

/** True when an RPC says the requested log range is older than the history it still keeps. */
export function isPrunedHistory(error: unknown): boolean {
  const parts: string[] = [String(error)];
  let current = error as { shortMessage?: string; message?: string; details?: string; cause?: unknown } | undefined;
  for (let depth = 0; current && depth < 5; depth += 1) {
    parts.push(String(current.shortMessage ?? ""), String(current.message ?? ""), String(current.details ?? ""));
    current = current.cause as typeof current;
  }
  return /pruned history|missing trie node|historical state .*not available/i.test(parts.join(" "));
}

export const CHAIN_ID = bscTestnet.id;
export { CUSDC, USDC, VEYRO_VAULTS } from "./links";
/** Every business vault is created after VeyroVaults itself, so its logs start here. */
export const VEYRO_VAULTS_BLOCK = BigInt(deployment.blocks.veyroVaults);
export const FHE_ACL = fheChain.aclContractAddress as Address;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const CALL_SPACING_MS = 25; // any two RPC calls of this tab are at least this far apart
const SCAN_SPACING_MS = 90; // log-range reads (a history scan) are spaced further apart
let nextCallAt = 0;
let nextScanAt = 0;

/** True for a JSON-RPC body that only reads logs (the requests a history scan fires). */
function isLogScan(body: BodyInit | null | undefined): boolean {
  if (typeof body !== "string") return false;
  try {
    const parsed = JSON.parse(body) as { method?: string } | { method?: string }[];
    const calls = Array.isArray(parsed) ? parsed : [parsed];
    return calls.length > 0 && calls.every((call) => call.method === "eth_getLogs");
  } catch {
    return false;
  }
}

/**
 * Every RPC call of this tab goes through one queue. Public BSC Testnet RPCs throttle dense
 * bursts (a first visit scans a vault's history and fires many log reads at once), so log reads
 * are spaced out, and a throttled or failed call is waited out and retried instead of failing
 * the screen. The wait is invisible next to an error the user would have to retry by hand.
 */
const pacedFetch: typeof fetch = async (input, init) => {
  for (let attempt = 0; ; attempt += 1) {
    const now = Date.now();
    const scan = isLogScan(init?.body);
    const at = Math.max(now, nextCallAt, scan ? nextScanAt : 0);
    nextCallAt = at + CALL_SPACING_MS;
    if (scan) nextScanAt = at + SCAN_SPACING_MS;
    if (at > now) await sleep(at - now);
    let response: Response;
    try {
      response = await fetch(input, init);
    } catch (error) {
      if (attempt >= 4 || init?.signal?.aborted) throw error;
      await sleep(400 * 2 ** attempt);
      continue;
    }
    if (response.status !== 429 && response.status < 500) return response;
    if (attempt >= 5) return response;
    const retryAfter = Number(response.headers.get("retry-after"));
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 700 * 2 ** attempt);
  }
};

// Requests that arrive together share one HTTP call (JSON-RPC batch): the public RPC counts HTTP
// requests towards its rate limit, and a log scan fires many small reads at once. Public RPCs
// also reject a JSON-RPC batch that carries too many heavy eth_getLogs calls at once (publicnode
// answers 429), so keep batches small.
const httpOptions = { timeout: 20_000, fetchFn: pacedFetch, batch: { wait: 16, batchSize: 6 } } as const;

/**
 * The optional keyed RPC (VITE_ALCHEMY_RPC_URL) as its own client. The public RPC drops old logs
 * after a day; when it reports pruned history for a range, that range is asked here first, which
 * is far faster than splitting it into single blocks (see logsWithKeyedFallback in runs.ts).
 */
export const keyedRpc = alchemyUrl ? createPublicClient({ chain: bscTestnet, transport: http(alchemyUrl, httpOptions) }) : null;

// A pruned range is a fact about the chain, not a broken node: keep its error instead of asking
// the next RPC (which would only hide it behind its own rate-limit message).
const chainTransports = () => ({
  [bscTestnet.id]: fallback(
    [http(rpcUrl, { ...httpOptions, retryCount: 2, retryDelay: 400 }), ...EXTRA_RPCS.map((url) => http(url, { ...httpOptions, retryCount: 1 }))],
    { shouldThrow: isPrunedHistory },
  ),
});

// With a Privy app ID, Privy drives wagmi's connections (passkey or wallet login; a passkey
// creates an embedded wallet whose fees are sponsored). Without one, the app connects browser
// wallets directly as before.
export const wagmiConfig = PRIVY_LOGIN
  ? createPrivyWagmiConfig({ chains: [bscTestnet], transports: chainTransports() })
  : createConfig({ chains: [bscTestnet], connectors: [injected()], transports: chainTransports() });

export const zamaConfig = createZamaConfig({
  chains: [{ ...fheChain, network: fheRpcUrl }],
  wagmiConfig,
  relayers: { [fheChain.id]: web() },
  // Keys and decrypted amounts stay in this tab's memory. Nothing is written to disk.
  storage: memoryStorage,
  permitStorage: memoryStorage,
  permitTTL: 1,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
