import type { Address, Hex } from "viem";

/**
 * Figures this tab has already decrypted. They live in memory only — never in storage — so a
 * reload or a closed tab always asks for the one unlock signature again.
 *
 * While the session is unlocked, a page that shows amounts is painted with the last known figure
 * straight away, instead of lock marks or "Decrypting", while the app re-reads the handles and
 * the Zama SDK decrypts again in the background. When a change gives the balance a new handle
 * (a deposit, a payment), the previous figure stays on screen until the new one is ready and
 * then replaces it on its own. Everything is forgotten the moment the session locks.
 */
const amounts = new Map<string, bigint>();
const figures = new Map<string, bigint>();

const amountKey = (contract: Address, handle: Hex) => `${contract.toLowerCase()}:${handle.toLowerCase()}`;

/** Remembers what a handle decrypted to. A handle always decrypts to the same number. */
export function rememberAmount(contract: Address, handle: Hex, value: bigint): void {
  amounts.set(amountKey(contract, handle), value);
}

/** What a handle decrypted to earlier in this unlocked session, while it is decrypted again. */
export function rememberedAmount(contract: Address | undefined, handle: Hex | undefined): bigint | undefined {
  return contract && handle ? amounts.get(amountKey(contract, handle)) : undefined;
}

/**
 * The figure a named place on screen shows (for example one wallet's balance in the payroll
 * account). A fresh value is stored and returned; while there is none yet, the last one is
 * returned so the number never disappears during a refresh.
 */
export function lastFigure(slot: string, fresh: bigint | undefined): bigint | undefined {
  if (fresh !== undefined) figures.set(slot, fresh);
  return fresh ?? figures.get(slot);
}

/** Forgets every decrypted figure (called when the session locks or the wallet changes). */
export function forgetDecrypted(): void {
  amounts.clear();
  figures.clear();
}
