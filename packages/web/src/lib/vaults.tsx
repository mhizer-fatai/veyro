import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useLocation } from "react-router";
import { getAddress, isAddress, type Address } from "viem";
import { useAccount } from "./account";

/**
 * The contracts for what is on screen.
 * - A business works on the payroll vault and the bills vault it owns.
 * - An employee works on the payroll vault of the business that pays them.
 * - Anyone opening a shared link works on the vaults named in that link:
 *   `?vault=0x…` for a payroll, `?bills=0x…` for a bill.
 */
export type Vaults = {
  vault?: Address;
  invoices?: Address;
  /** The signed-in business has its own payroll vault / bills vault. */
  payroll: boolean;
  bills: boolean;
  loading: boolean;
};

const VaultsContext = createContext<Vaults>({ payroll: false, bills: false, loading: false });

export const sameAddress = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** A usable, checksummed, non-zero address or nothing. */
export function asAddress(value: string | null | undefined): Address | undefined {
  if (!value || !isAddress(value)) return undefined;
  const address = getAddress(value);
  return /^0x0{40}$/.test(address) ? undefined : address;
}

export function VaultsProvider({ children }: { children: ReactNode }) {
  const { company, jobs, side, isLoading } = useAccount();
  const { search } = useLocation();
  const ownPayroll = asAddress(company?.payrollVaultAddress);
  const ownBills = asAddress(company?.invoicePayAddress);
  const jobPayroll = jobs.map((job) => asAddress(job.payrollVaultAddress)).find(Boolean);
  const value = useMemo<Vaults>(() => {
    const params = new URLSearchParams(search);
    const shared = side === "employee" ? jobPayroll ?? ownPayroll : ownPayroll ?? jobPayroll;
    return {
      vault: asAddress(params.get("vault")) ?? shared,
      invoices: asAddress(params.get("bills")) ?? ownBills,
      payroll: !!ownPayroll,
      bills: !!ownBills,
      loading: !!isLoading,
    };
  }, [search, ownPayroll, ownBills, jobPayroll, side, isLoading]);
  return <VaultsContext.Provider value={value}>{children}</VaultsContext.Provider>;
}

export function useVaults(): Vaults {
  return useContext(VaultsContext);
}

/**
 * For the navigation and page guards: a business can run payroll or pay bills once its own
 * vaults exist. Every wallet that creates a business can create its vaults; there is no shared owner.
 */
export function useCanPay(_account?: string) {
  const { payroll, bills, loading } = useVaults();
  return { payroll, bills, isLoading: loading, error: null as Error | null, refetch: () => {} };
}

/** Query-string tail that names the vault(s) a shared run or bill link must carry. */
export function vaultQuery(vault?: Address, invoices?: Address): string {
  return `${vault ? `&vault=${vault}` : ""}${invoices ? `&bills=${invoices}` : ""}`;
}
