import { useQuery } from "@tanstack/react-query";
import { useDecryptPublicValues } from "@zama-fhe/react-sdk";
import { parseAbi, type Address, type ContractFunctionReturnType, type Hex, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { invoicePayAbi, payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID } from "./chain";
import { useSend, type Confirm, type Step } from "./tx";

/** The solvency fields every payroll run and invoice carries on-chain. */
export type SolvencyState = {
  solvencyCheckRequested: boolean;
  solvencyCertified: boolean;
  solvencyPassed: boolean;
  reservationActive: boolean;
  solvent: Hex;
};

type VaultAbi = typeof payrollVaultAbi | typeof invoicePayAbi;

/**
 * Whether a vault enforces solvency certificates. Vaults deployed before the
 * certificate existed ("legacy") have no `solvencyEpoch()` and their run/invoice
 * structs lack the solvency fields, so they need the legacy ABI to read at all
 * and an explicit, warned confirmation before paying without the protection.
 * "unknown" means the probe itself failed (RPC trouble): never guess either way.
 */
export type SolvencySupport = "supported" | "legacy" | "unknown";

const probeAbi = parseAbi(["function solvencyEpoch() view returns (uint64)"]);

/** Classifies a probe outcome. Only a revert proves legacy; other failures stay unknown. */
export function classifySolvencyProbe(outcome: { ok: true } | { ok: false; error: unknown }): SolvencySupport {
  if (outcome.ok) return "supported";
  const parts: string[] = [];
  let current = outcome.error as { name?: string; shortMessage?: string; message?: string; details?: string; cause?: unknown } | undefined;
  for (let depth = 0; current && depth < 6; depth += 1) {
    parts.push(String(current.name ?? ""), String(current.shortMessage ?? ""), String(current.message ?? ""), String(current.details ?? ""));
    current = current.cause as typeof current;
  }
  return /ContractFunctionRevertedError|execution reverted|function .* not found|invalid opcode/i.test(parts.join(" ")) ? "legacy" : "unknown";
}

/** Probes a vault for solvency support. Cached by callers; a vault's bytecode never changes. */
export async function probeSolvencySupport(client: PublicClient, vault: Address): Promise<SolvencySupport> {
  const code = await client.getCode({ address: vault }).catch(() => undefined);
  if (!code || code === "0x") return "unknown";
  try {
    await client.readContract({ address: vault, abi: probeAbi, functionName: "solvencyEpoch" });
    return "supported";
  } catch (error) {
    return classifySolvencyProbe({ ok: false, error });
  }
}

/** Solvency support of the vault on screen, probed once and kept for the tab. */
export function useSolvencySupport(vault?: Address) {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const query = useQuery({
    queryKey: ["solvency-support", vault?.toLowerCase() ?? ""],
    queryFn: () => probeSolvencySupport(client as PublicClient, vault!),
    enabled: !!client && !!vault,
    staleTime: Infinity,
    retry: 2,
  });
  return { support: query.data, isPending: !!vault && query.isPending, error: query.error, refetch: query.refetch };
}

const SOLVENCY_FIELDS = new Set(["solvencyCheckRequested", "solvencyCertified", "solvencyPassed", "reservationActive", "solvencyEpoch", "solvent", "totalGross128"]);

/**
 * The pre-solvency ABI for a vault: same functions, with the solvency fields cut
 * from run/invoice structs so legacy return data decodes instead of overflowing.
 */
export function legacyVaultAbi<T extends readonly unknown[]>(abi: T): T {
  return abi.map((item) => {
    const entry = item as { type?: string; outputs?: { type: string; components?: { name: string }[] }[] };
    if (entry.type !== "function" || !entry.outputs) return item;
    return {
      ...entry,
      outputs: entry.outputs.map((output) =>
        output.components ? { ...output, components: output.components.filter((component) => !SOLVENCY_FIELDS.has(component.name)) } : output,
      ),
    };
  }) as unknown as T;
}

export const legacyPayrollVaultAbi = legacyVaultAbi(payrollVaultAbi);
export const legacyInvoicePayAbi = legacyVaultAbi(invoicePayAbi);

/** The ABI that can read this vault, or undefined while support is still unknown. */
export function vaultAbiFor(support: SolvencySupport | undefined, kind: "payroll" | "bills") {
  if (support === "supported") return kind === "payroll" ? payrollVaultAbi : invoicePayAbi;
  if (support === "legacy") return kind === "payroll" ? legacyPayrollVaultAbi : legacyInvoicePayAbi;
  return undefined;
}

/** Fills the solvency fields a legacy struct does not carry, so screens read one shape. */
export function withSolvencyDefaults<T extends object>(value: T): T & SolvencyState & { solvencyEpoch: bigint } {
  return {
    solvencyCheckRequested: false,
    solvencyCertified: false,
    solvencyPassed: false,
    reservationActive: false,
    solvencyEpoch: 0n,
    solvent: `0x${"0".repeat(64)}` as Hex,
    ...value,
  } as T & SolvencyState & { solvencyEpoch: bigint };
}

/** Reads one run from either vault generation. */
export async function readRunCompat(client: PublicClient, vault: Address, id: Hex) {
  const support = await probeSolvencySupport(client, vault);
  if (support === "unknown") throw new Error("Could not check this vault on the network. Nothing was sent. Try again in a moment.");
  const abi = vaultAbiFor(support, "payroll")!;
  const run = await client.readContract({ address: vault, abi, functionName: "getRun", args: [id] } as never);
  return withSolvencyDefaults(run as ContractFunctionReturnType<typeof payrollVaultAbi, "view", "getRun">);
}

/** Reads one invoice from either vault generation. */
export async function readInvoiceCompat(client: PublicClient, vault: Address, id: Hex) {
  const support = await probeSolvencySupport(client, vault);
  if (support === "unknown") throw new Error("Could not check this vault on the network. Nothing was sent. Try again in a moment.");
  const abi = vaultAbiFor(support, "bills")!;
  const invoice = await client.readContract({ address: vault, abi, functionName: "getInvoice", args: [id] } as never);
  return withSolvencyDefaults(invoice as ContractFunctionReturnType<typeof invoicePayAbi, "view", "getInvoice">);
}

export const LEGACY_VAULT_WARNING =
  "This is an older vault without the on-chain funds proof. If it holds too little, the payment can be marked paid while sending zero. Create new vaults for the protection, or confirm you have checked the funds yourself.";

/**
 * Whether paying may proceed for a vault of this support. New vaults always go
 * through the certificate; legacy vaults only after the explicit warned
 * confirmation; unknown support never pays.
 */
export function legacyPaymentDecision(support: SolvencySupport | undefined, legacyConfirmed: boolean): "certify" | "legacy-confirmed" | "needs-confirmation" | "unknown" {
  if (support === "supported") return "certify";
  if (support === "legacy") return legacyConfirmed ? "legacy-confirmed" : "needs-confirmation";
  return "unknown";
}

/**
 * Certifies one obligation's solvency certificate and reserves its gross amount:
 * request the 1-bit check (unless a pending one can be reused), fetch the public
 * yes/no, then record it on-chain. Throws when the answer is no, so the caller
 * never sends the payment transaction for an underfunded obligation. The
 * contract is the authority — this only drives its staged flow.
 *
 * A legacy vault has no certificate to drive: this returns only when the caller
 * already showed LEGACY_VAULT_WARNING and the owner explicitly confirmed.
 */
export function useSolvencyCertifier() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const write = useSend();
  const { mutateAsync: decryptPublic } = useDecryptPublicValues();

  return async (
    vault: Address,
    abi: VaultAbi,
    id: Hex,
    state: SolvencyState,
    step: Step,
    confirm: Confirm,
    shortMessage: string,
    legacyConfirmed = false,
  ): Promise<void> => {
    const support = await probeSolvencySupport(client as PublicClient, vault);
    const decision = legacyPaymentDecision(support, legacyConfirmed);
    if (decision === "unknown") throw new Error("Could not check whether this vault has the on-chain funds proof. Nothing was sent. Try again in a moment.");
    if (decision === "needs-confirmation") throw new Error(LEGACY_VAULT_WARNING);
    if (decision === "legacy-confirmed") return;
    if (state.reservationActive && state.solvencyPassed) return;
    const call = { address: vault, abi, chainId: CHAIN_ID } as const;
    let handle = state.solvent;
    if (!state.solvencyCheckRequested || state.solvencyCertified) {
      step("Confirm the funds check in your wallet");
      const requestHash = await write({ ...call, functionName: "requestSolvencyCheck", args: [id] } as never);
      await confirm(requestHash);
      handle = (await client!.readContract({ ...call, functionName: "solvent", args: [id] } as never)) as Hex;
    }
    step("Checking the money is there");
    const { clearValues, decryptionProof } = await decryptPublic([handle]);
    const passed = clearValues[handle];
    if (passed === undefined) throw new Error("The network has not returned an answer yet. Try again in a moment.");
    step("Confirm in your wallet");
    const certifyHash = await write({ ...call, functionName: "certifySolvency", args: [id, Boolean(passed), decryptionProof] } as never);
    await confirm(certifyHash);
    if (!passed) throw new Error(shortMessage);
  };
}
