/** Which kind of wallet the person last asked for. Passkey is primary; external is the fallback. */
export type WalletKind = "passkey" | "external";

export type WalletLike = { address: string; walletClientType?: string };

export const isEmbeddedWallet = (wallet: WalletLike) => wallet.walletClientType === "privy" || wallet.walletClientType === "privy-v2";

/**
 * The wallet wagmi should treat as active. An explicit choice wins, so connecting an
 * external wallet never silently switches the account to a passkey wallet (or back).
 * With no choice yet, the passkey wallet is preferred, then any connected wallet.
 */
export function chooseActiveWallet<T extends WalletLike>(wallets: readonly T[], preference: WalletKind | null): T | undefined {
  if (preference === "external") return wallets.find((wallet) => !isEmbeddedWallet(wallet));
  if (preference === "passkey") return wallets.find(isEmbeddedWallet);
  return wallets.find(isEmbeddedWallet) ?? wallets[0];
}

export function activeWalletKind(wallets: readonly WalletLike[], address?: string): WalletKind | undefined {
  const active = address ? wallets.find((wallet) => wallet.address.toLowerCase() === address.toLowerCase()) : undefined;
  return active ? (isEmbeddedWallet(active) ? "passkey" : "external") : undefined;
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
