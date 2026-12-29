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
  /**
   * First block in which the payroll vault / bills vault in view can have events: its creation
   * block plus one (a vault emits nothing in the block that creates it). Public RPCs prune old
   * logs, so a scan that starts here reads only what the vault can actually have written.
   * Undefined when only an address is known (shared link without the block).
   */
  vaultFrom?: bigint;
  invoicesFrom?: bigint;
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

/** The first block a vault can have events in, from its registry creation block. */
const after = (createdBlock?: number | null): bigint | undefined =>
  createdBlock == null ? undefined : BigInt(createdBlock) + 1n;

/** A `vaultFrom` / `billsFrom` value from a shared link, when it is a plain block number. */
function blockParam(value: string | null): bigint | undefined {
  return value && /^\d{1,12}$/.test(value) ? BigInt(value) : undefined;
}

export function VaultsProvider({ children }: { children: ReactNode }) {
  const { company, jobs, side, isLoading } = useAccount();
  const { search } = useLocation();
  const ownPayroll = asAddress(company?.payrollVaultAddress);
  const ownBills = asAddress(company?.invoicePayAddress);
  const job = jobs.find((one) => asAddress(one.payrollVaultAddress));
  const jobPayroll = asAddress(job?.payrollVaultAddress);
  const value = useMemo<Vaults>(() => {
    const params = new URLSearchParams(search);
    const linkedVault = asAddress(params.get("vault"));
    const linkedBills = asAddress(params.get("bills"));
    const shared = side === "employee" ? jobPayroll ?? ownPayroll : ownPayroll ?? jobPayroll;
    const vault = linkedVault ?? shared;
    const invoices = linkedBills ?? ownBills;
    // The creation block is known for the business's own vaults and for the employer's vault;
    // a shared link may carry it (`vaultFrom` / `billsFrom`), e.g. an incoming bill names the
    // buyer's bills vault and its first block.
    const vaultFrom = !vault
      ? undefined
      : sameAddress(vault, ownPayroll)
        ? after(company?.payrollVaultCreatedBlock)
        : sameAddress(vault, jobPayroll)
          ? after(job?.payrollVaultCreatedBlock)
          : blockParam(params.get("vaultFrom"));
    const invoicesFrom = !invoices
      ? undefined
      : sameAddress(invoices, ownBills)
        ? after(company?.invoicePayCreatedBlock)
        : blockParam(params.get("billsFrom"));
    return {
      vault,
      invoices,
      vaultFrom,
      invoicesFrom,
      payroll: !!ownPayroll,
      bills: !!ownBills,
      loading: !!isLoading,
    };
  }, [search, ownPayroll, ownBills, job, jobPayroll, company?.payrollVaultCreatedBlock, company?.invoicePayCreatedBlock, side, isLoading]);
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
