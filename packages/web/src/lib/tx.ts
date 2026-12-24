import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { BaseError, UserRejectedRequestError, type Hex } from "viem";
import { usePublicClient, useConnection, useSwitchChain } from "wagmi";
import { CHAIN_ID } from "./chain";

export function explain(error: unknown): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "You cancelled this in your wallet. Nothing was sent.";
    return error.shortMessage;
  }
  const text = error instanceof Error ? error.message : String(error);
  return /reject|denied/i.test(text) ? "You cancelled this in your wallet. Nothing was sent." : text;
}

export type Step = (text: string) => void;

/** Runs one on-chain action and reports success only after the receipt confirms it. */
export function useAction() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const queries = useQueryClient();
  const { chainId } = useConnection();
  const { mutateAsync: switchChain } = useSwitchChain();
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (send: (step: Step) => Promise<Hex>): Promise<Hex | null> => {
    setError(null);
    try {
      if (chainId !== CHAIN_ID) {
        setStep("Switch to BNB testnet in your wallet");
        await switchChain({ chainId: CHAIN_ID });
      }
      const hash = await send(setStep);
      setStep("Waiting for the network");
      const receipt = await client!.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The network rejected this transaction. Nothing changed.");
      await queries.invalidateQueries();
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
