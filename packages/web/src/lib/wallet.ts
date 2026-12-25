import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { stringToHex } from "viem";
import { api } from "./api";
import { APP_CONFIG } from "./config";
import type { User } from "./types";

export type WalletKind = "injected" | "local";

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
  isMetaMask?: boolean;
  providers?: Eip1193Provider[];
}

export interface InjectedWallet {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
  provider: Eip1193Provider;
}

export interface SignedInSession {
  token: string;
  user: User;
  expiresIn: number;
}

const LOCAL_WALLET_KEY = "veyro.localWallet.v1";
const WALLET_EVENT = "veyro:wallets-changed";

const discoveredWallets = new Map<string, InjectedWallet>();
let discoveryBound = false;

function readEip6963Detail(event: Event): void {
  const detail = (event as CustomEvent<{ info?: Omit<InjectedWallet, "provider">; provider?: Eip1193Provider }>).detail;
  if (!detail?.info || !detail.provider) return;
  const key = detail.info.rdns || detail.info.uuid;
  if (!key || discoveredWallets.has(key)) return;
  discoveredWallets.set(key, {
    uuid: detail.info.uuid,
    name: detail.info.name,
    icon: detail.info.icon,
    rdns: detail.info.rdns,
    provider: detail.provider,
  });
  window.dispatchEvent(new Event(WALLET_EVENT));
}

/** Starts EIP-6963 discovery once and asks wallets to announce themselves. */
export function startWalletDiscovery(): void {
  if (discoveryBound || typeof window === "undefined") return;
  discoveryBound = true;
  window.addEventListener("eip6963:announceProvider", readEip6963Detail);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}

export function onWalletsChanged(listener: () => void): () => void {
  window.addEventListener(WALLET_EVENT, listener);
  return () => window.removeEventListener(WALLET_EVENT, listener);
}

/**
 * Returns injected wallets discovered via EIP-6963, falling back to a legacy
 * `window.ethereum` provider (MetaMask and similar) when no announcements arrive.
 */
export function getInjectedWallets(): InjectedWallet[] {
  startWalletDiscovery();
  const announced = [...discoveredWallets.values()];
  if (announced.length > 0) return announced;

  const legacy = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
  if (!legacy) return [];
  return [
    {
      uuid: "legacy-injected",
      name: legacy.isMetaMask ? "MetaMask" : "Browser wallet",
      icon: "",
      rdns: "legacy",
      provider: legacy,
    },
  ];
}

function errorCode(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const candidate = err as { code?: unknown; cause?: { code?: unknown } };
  if (typeof candidate.code === "number") return candidate.code;
  if (candidate.cause && typeof candidate.cause.code === "number") return candidate.cause.code;
  return undefined;
}

function normalizeWalletError(err: unknown): Error {
  const code = errorCode(err);
  if (code === 4001) return new Error("Request was cancelled in your wallet.");
  if (code === -32002) return new Error("Your wallet already has a pending request. Open it to continue.");
  if (code === 4900 || code === 4901) return new Error("Your wallet is disconnected. Unlock it and try again.");
  if (err instanceof Error) return err;
  return new Error("Wallet request failed. Please try again.");
}

const BSC_TESTNET_PARAMS = {
  chainId: APP_CONFIG.chainIdHex,
  chainName: APP_CONFIG.networkName,
  nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
  rpcUrls: [APP_CONFIG.rpcUrl],
  blockExplorerUrls: [APP_CONFIG.explorerUrl],
};

async function ensureTestnet(provider: Eip1193Provider): Promise<void> {
  const current = await provider.request({ method: "eth_chainId" });
  if (typeof current === "string" && Number.parseInt(current, 16) === APP_CONFIG.chainId) return;

  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: APP_CONFIG.chainIdHex }],
    });
  } catch (err) {
    if (errorCode(err) === 4902) {
      await provider.request({ method: "wallet_addEthereumChain", params: [BSC_TESTNET_PARAMS] });
    } else {
      throw new Error(
        `Switch your wallet to ${APP_CONFIG.networkName} (chain ${APP_CONFIG.chainId}) to sign in, then try again.`,
      );
    }
  }

  const after = await provider.request({ method: "eth_chainId" });
  if (typeof after !== "string" || Number.parseInt(after, 16) !== APP_CONFIG.chainId) {
    throw new Error(
      `Switch your wallet to ${APP_CONFIG.networkName} (chain ${APP_CONFIG.chainId}) to sign in, then try again.`,
    );
  }
}

async function signInWithSignature(address: string, sign: (message: string) => Promise<string>): Promise<SignedInSession> {
  const nonce = await api.auth.getNonce(address);
  let signature: string;
  try {
    signature = await sign(nonce.message);
  } catch (err) {
    throw normalizeWalletError(err);
  }
  const verified = await api.auth.verify(nonce.message, signature);
  return { token: verified.token, user: verified.user, expiresIn: verified.expiresIn };
}

/** Connects an injected wallet, ensures BSC Testnet, signs the SIWE message, and returns the session. */
export async function signInWithInjectedWallet(wallet: InjectedWallet): Promise<SignedInSession> {
  startWalletDiscovery();
  let accounts: unknown;
  try {
    accounts = await wallet.provider.request({ method: "eth_requestAccounts" });
  } catch (err) {
    throw normalizeWalletError(err);
  }
  const address = Array.isArray(accounts) ? (accounts[0] as string | undefined) : undefined;
  if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error("No wallet account was returned. Unlock your wallet and try again.");
  }
  const normalized = address.toLowerCase();
  await ensureTestnet(wallet.provider);

  return signInWithSignature(normalized, async (message) => {
    const result = await wallet.provider.request({
      method: "personal_sign",
      params: [stringToHex(message), normalized],
    });
    return String(result);
  });
}

function getLocalWalletKey(): string | null {
  try {
    const key = window.localStorage.getItem(LOCAL_WALLET_KEY);
    return key && /^0x[0-9a-fA-F]{64}$/.test(key) ? key : null;
  } catch {
    return null;
  }
}

export function getLocalWalletAddress(): string | null {
  const key = getLocalWalletKey();
  if (!key) return null;
  return privateKeyToAccount(key as `0x${string}`).address.toLowerCase();
}

/**
 * A browser-generated EOA persisted in localStorage. It signs real EIP-191
 * messages (real SIWE) for testnet demos when no extension wallet is installed.
 */
export async function signInWithLocalWallet(options: { rotate?: boolean } = {}): Promise<SignedInSession> {
  let key = options.rotate ? null : getLocalWalletKey();
  if (!key) {
    key = generatePrivateKey();
    window.localStorage.setItem(LOCAL_WALLET_KEY, key);
  }
  const account = privateKeyToAccount(key as `0x${string}`);
  return signInWithSignature(account.address.toLowerCase(), async (message) => {
    const signature = await account.signMessage({ message });
    // Small pause so the "signing" state is visible in the UI for local signatures.
    await new Promise((resolve) => window.setTimeout(resolve, 250));
    return signature;
  });
}

export function forgetLocalWallet(): void {
  try {
    window.localStorage.removeItem(LOCAL_WALLET_KEY);
  } catch {
    // Ignore storage errors (private mode etc.).
  }
}
