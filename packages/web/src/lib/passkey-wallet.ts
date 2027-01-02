export type WalletLike = { address: string; walletClientType?: string };

export const isEmbeddedWallet = (wallet: WalletLike) => wallet.walletClientType === "privy" || wallet.walletClientType === "privy-v2";

/** The only wallet Veyro uses: the Privy embedded wallet created for a passkey sign-in. */
export function passkeyWallet<T extends WalletLike>(wallets: readonly T[]): T | undefined {
  return wallets.find(isEmbeddedWallet);
}

export function isPasskeyAddress(wallets: readonly WalletLike[], address?: string): boolean {
  const wallet = passkeyWallet(wallets);
  return !!wallet && !!address && wallet.address.toLowerCase() === address.toLowerCase();
}

/**
 * What a restored Privy session means under passkey-only sign-in. A session whose
 * only linked wallet is an external/browser wallet must be signed out with a
 * message, never silently switched to a newly created embedded address.
 */
export function passkeySessionState(linkedWallets: readonly WalletLike[]): "embedded" | "external-only" | "needs-wallet" {
  if (linkedWallets.some(isEmbeddedWallet)) return "embedded";
  if (linkedWallets.length > 0) return "external-only";
  return "needs-wallet";
}

/** The EIP-7702 delegation target in account code (`0xef0100` + address), or null when not delegated. */
export function delegationTarget(code: string | undefined): string | null {
  if (!code) return null;
  const match = /^0xef0100([0-9a-fA-F]{40})$/.exec(code.trim());
  return match?.[1] ? `0x${match[1].toLowerCase()}` : null;
}

export type SponsoredFailurePhase = "not-submitted" | "ambiguous" | "reverted";

/**
 * Whether a failed sponsored send may fall back to paying the fee directly.
 * Only a failure before the user operation was submitted is safe: after that,
 * resending could pay twice. The wallet must also actually hold enough test BNB.
 */
export function sponsoredFallback(phase: SponsoredFailurePhase, balance: bigint | undefined, feeNeeded: bigint | undefined): "self-pay" | "needs-funds" | "do-not-resend" {
  if (phase !== "not-submitted") return "do-not-resend";
  if (balance === undefined || feeNeeded === undefined || balance < feeNeeded) return "needs-funds";
  return "self-pay";
}
