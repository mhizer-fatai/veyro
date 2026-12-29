import { useClearCredentials, useGrantPermit } from "@zama-fhe/react-sdk";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { Address } from "viem";
import { useConnection } from "wagmi";
import { CUSDC } from "./chain";
import { forgetDecrypted } from "./decrypted";
import { useVaults } from "./vaults";

const MINUTES = 15;

type Session = {
  unlocked: boolean;
  endsAt: number;
  /** One permit signature for the contracts on screen, plus any extra contracts this page reads (e.g. a buyer's bills vault). */
  unlock: (extra?: Address[] | unknown) => Promise<void>;
  lock: () => void;
  isUnlocking: boolean;
  error: Error | null;
};
const SessionContext = createContext<Session | null>(null);

/** One signature opens every amount this wallet may read. It closes by itself after 15 minutes. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const { address } = useConnection();
  const { vault, invoices } = useVaults();
  const [open, setOpen] = useState<{ endsAt: number; address: string } | null>(null);
  const grant = useGrantPermit();
  const { mutate: clear } = useClearCredentials();

  const lock = useCallback(() => {
    setOpen(null);
    forgetDecrypted();
    clear();
  }, [clear]);

  useEffect(() => {
    if (!open) return;
    if (open.address !== address) return lock();
    const check = () => Date.now() >= open.endsAt && lock();
    const timer = setInterval(check, 1000);
    document.addEventListener("visibilitychange", check); // timers pause in background tabs
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [open, address, lock]);

  const unlock = async (extra?: Address[] | unknown) => {
    if (!address) return;
    // Only the contracts this screen reads: the business's own vaults (or the one a link names),
    // the token, and any buyer's bills vault an incoming bill lives on. One permit covers them all.
    const add = Array.isArray(extra) ? (extra as Address[]) : [];
    const scope = [...new Map([vault, invoices, CUSDC, ...add].filter((one): one is Address => !!one).map((one) => [one.toLowerCase(), one])).values()];
    try {
      await grant.mutateAsync(scope);
      setOpen({ endsAt: Date.now() + MINUTES * 60_000, address });
    } catch {
      // shown through grant.error
    }
  };

  return (
    <SessionContext.Provider value={{ unlocked: !!open && open.address === address, endsAt: open?.endsAt ?? 0, unlock, lock, isUnlocking: grant.isPending, error: grant.error }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession needs SessionProvider");
  return session;
}
