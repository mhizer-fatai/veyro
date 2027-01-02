import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { BaseError, InsufficientFundsError, UserRejectedRequestError, type Hex } from "viem";
import { usePublicClient, useConnection, useSwitchChain, useWriteContract } from "wagmi";
import { CHAIN_ID } from "./chain";
import { SponsoredSendError, useSponsoredGas, type ContractCall } from "./gasless";
import { sponsoredFallback } from "./passkey-wallet";

const NO_FEE = "This wallet needs test BNB for the network fee. You can claim some from the BNB Chain faucet in Settings.";
const NO_SPONSOR = "Veyro could not cover the network fee this time, and this wallet does not hold enough test BNB to pay it directly. Nothing was sent. Claim test BNB from the faucet in Settings, or try again in a moment.";

export function explain(error: unknown): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "You cancelled this in your wallet. Nothing was sent.";
    if (error.walk((e) => e instanceof InsufficientFundsError) || /insufficient funds/i.test(error.message)) return NO_FEE;
    if (/sponsor|paymaster|policy/i.test(`${error.shortMessage} ${error.details ?? ""}`)) return NO_SPONSOR;
    return error.shortMessage;
  }
  if (error instanceof SponsoredSendError) return error.message;
  if (error instanceof Error && error.message === "Encryption failed") return "Could not encrypt the amounts. Nothing was sent. Try again in a moment.";
  const text = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : "";
  if (/NotAllowedError|passkey request|timed out or was not allowed|credential/i.test(`${name} ${text}`)) return "The passkey request was cancelled or timed out. Try again.";
  return /user (rejected|denied|cancel)|rejected the request|SigningRejected/i.test(text) ? "You cancelled this in your wallet. Nothing was sent." : text;
}

export type Step = (text: string) => void;
/** Waits for an earlier transaction of the same action. */
export type Confirm = (hash: Hex) => Promise<void>;

/**
 * Sends a contract call with room in the gas limit. Encrypted calls cost a different amount
 * each time, and a wallet's own estimate can run out part way. A Privy embedded wallet sends
 * the call as a sponsored EIP-7702 user operation, so the person needs no test BNB; every
 * other wallet pays the network fee itself.
 */
export function useSend() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { address } = useConnection();
  const { mutateAsync } = useWriteContract();
  const sponsored = useSponsoredGas();
  return (async (call: Parameters<typeof mutateAsync>[0]) => {
    const gas = await client!.estimateContractGas({ ...call, account: address } as Parameters<NonNullable<typeof client>["estimateContractGas"]>[0]);
    const limit = (gas * 13n) / 10n;
    if (!sponsored) return mutateAsync({ ...call, gas: limit } as typeof call);
    try {
      return await sponsored.send(call as unknown as ContractCall, limit);
    } catch (error) {
      // Self-pay fallback only when the sponsored operation was definitely not
      // submitted and this wallet can cover the fee. An ambiguous failure is
      // surfaced as-is: resending could pay twice.
      if (!(error instanceof SponsoredSendError) || error.phase !== "not-submitted" || !address) throw error;
      if (/cancel|rejected|denied|delegated to a different/i.test(error.message)) throw error;
      const [balance, fees] = await Promise.all([
        client!.getBalance({ address }).catch(() => undefined),
        client!.estimateFeesPerGas().catch(() => undefined),
      ]);
      const feeNeeded = fees ? limit * (fees.maxFeePerGas ?? fees.gasPrice ?? 0n) : undefined;
      if (sponsoredFallback(error.phase, balance, feeNeeded) !== "self-pay") throw new Error(NO_SPONSOR, { cause: error });
      return mutateAsync({ ...call, gas: limit } as typeof call);
    }
  }) as typeof mutateAsync;
}

/** Runs one on-chain action and reports success only after the receipt confirms it. */
export function useAction() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const queries = useQueryClient();
  const { chainId } = useConnection();
  const { mutateAsync: switchChain } = useSwitchChain();
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** `after` runs once the network has confirmed. It cannot undo the transaction, so a problem there is left for the next page to show. */
  const run = async (send: (step: Step, confirm: Confirm) => Promise<Hex>, after?: (step: Step, hash: Hex) => Promise<unknown>): Promise<Hex | null> => {
    setError(null);
    try {
      if (chainId !== CHAIN_ID) {
        setStep("Switch to BNB testnet in your wallet");
        await switchChain({ chainId: CHAIN_ID });
      }
      const confirm: Confirm = async (hash) => {
        setStep("Waiting for the network");
        const receipt = await client!.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error("The network rejected this transaction. Nothing changed.");
      };
      const hash = await send(setStep, confirm);
      await confirm(hash);
      await after?.(setStep, hash).catch(() => {});
      // Reload everything in the background: the action is done once the network confirmed, and
      // no button should stay disabled while the lists refresh (a slow scan can take a while).
      void queries.invalidateQueries();
      return hash;
    } catch (e) {
      setError(explain(e));
      return null;
    } finally {
      setStep(null);
    }
  };
  return { run, step, error, busy: step !== null };
}
