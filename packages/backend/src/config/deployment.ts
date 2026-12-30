/**
 * Everything about this deployment that is not a secret lives here, in code.
 * Environment variables are kept for secrets only (see config/env.ts).
 *
 * Change these constants when the deployment changes (new contracts, new website address).
 */

/** BNB Smart Chain Testnet. */
export const CHAIN_ID = 97;

/** Public RPC used when no dedicated (keyed) `BSC_TESTNET_RPC_URL` is set in the environment. */
export const RPC_URL = "https://bsc-testnet-rpc.publicnode.com";

/** Live contracts — same values as packages/contracts/deployments/97.json. */
export const VEYRO_VAULTS = {
  /** Issues each business's payroll vault + bills vault. */
  address: "0x663e397e532691b742774613340adf370fd0890c",
  /** Block VeyroVaults was deployed in: the indexer starts reading its logs here. */
  startBlock: 150966126,
} as const;

export const TOKENS = {
  /** cUSDCMock — Zama-registry-verified ERC-7984 token. */
  confidential: "0xbD875FBC6048461f703691793049Da082CeF9e78",
  /** Zama Wrappers Registry (where the token is verified). */
  wrapperRegistry: "0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43",
  /** USDCMock — the underlying test USDC. */
  underlying: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC",
} as const;

/**
 * The website allowed to call this API from a browser (CORS) and to sign in (SIWE).
 * Change this one line if the site lives at another address.
 */
export const WEB_ORIGIN = "https://veyro-payroll.netlify.app";

/** Render web services get RENDER_EXTERNAL_URL. Without it the backend runs on a local machine. */
export const HOSTED = Boolean(process.env.RENDER_EXTERNAL_URL) || process.env.NODE_ENV === "production";

/**
 * True when a browser page at `origin` may call the API and sign in.
 * Hosted: only the public website above. Locally (development and tests): the Vite dev server on
 * localhost, 127.0.0.1 or the machine's LAN address, any port. A request without an Origin header
 * (curl, server-to-server) is not a browser request and passes.
 */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const normalized = origin.replace(/\/$/, "");
  if (normalized === WEB_ORIGIN) return true; // the public site, in every mode
  if (HOSTED) return false;
  try {
    const url = new URL(normalized);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return (
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]" ||
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

/** The page origin a SIWE sign-in message is written for (the browser's own when allowed). */
export function webOriginFor(origin: string | undefined): string {
  try {
    return new URL(origin && isAllowedOrigin(origin) ? origin : WEB_ORIGIN).origin;
  } catch {
    return WEB_ORIGIN;
  }
}

/** Gas Station: small testnet tBNB drips so a new wallet can pay fees. Enabled when RELAYER_PRIVATE_KEY is set. */
export const RELAYER = {
  dripWei: 20_000_000_000_000_000n, // 0.02 tBNB per request
  minBalanceWei: 5_000_000_000_000_000n, // drip only while the wallet holds at least 0.005 tBNB
  dailyBudgetWei: 200_000_000_000_000_000n, // at most 0.2 tBNB per day
  cooldownSeconds: 86_400, // one drip per wallet per day
} as const;

/** Sign-in session length and nonce lifetime. */
export const AUTH = {
  jwtTtlSeconds: 28_800, // 8 hours
  nonceTtlSeconds: 300,
} as const;

/** How often the indexer looks for new blocks. */
export const INDEXER_POLL_MS = 4_000;
