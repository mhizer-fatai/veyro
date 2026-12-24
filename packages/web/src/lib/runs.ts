import { useQuery } from "@tanstack/react-query";
import { getAbiItem, type Address, type Hex, type PublicClient } from "viem";
import { usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { complianceAbi, payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, COMPLIANCE, DEPLOY_BLOCK, FHE_ACL, VAULT } from "./chain";
import { RUN } from "./payroll";

const vault = { address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;
const SPAN = 9_999n; // public RPCs reject wider log ranges
const PARALLEL = 6;

export type RunListItem = { id: Hex; label: string; people: number; createdAt: number };

/** Runs found so far in this tab, so a refresh only reads new blocks. */
const seen = { next: DEPLOY_BLOCK, runs: [] as RunListItem[] };

/** Reads runs from chain events. Swap this for the backend's run list once that endpoint exists. */
async function readRuns(client: PublicClient): Promise<RunListItem[]> {
  const tip = await client.getBlockNumber();
  const event = getAbiItem({ abi: payrollVaultAbi, name: "RunCreated" });
  while (seen.next <= tip) {
    const starts: bigint[] = [];
    for (let from = seen.next; from <= tip && starts.length < PARALLEL; from += SPAN) starts.push(from);
    const pages = await Promise.all(
      starts.map((from) => {
        const to = from + SPAN - 1n;
        return client.getLogs({ address: VAULT, event, strict: true, fromBlock: from, toBlock: to > tip ? tip : to });
      }),
    );
    for (const { args } of pages.flat())
      seen.runs.unshift({ id: args.runId, label: args.label, people: Number(args.payslipCount), createdAt: Number(args.timestamp) });
    const end = starts[starts.length - 1]! + SPAN;
    seen.next = end > tip ? tip + 1n : end;
  }
  return [...seen.runs];
}

export function useRuns() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  return useQuery({ queryKey: ["runs"], queryFn: () => readRuns(client as PublicClient), enabled: !!client });
}

export function useRun(id: Hex) {
  const query = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...vault, functionName: "getRun", args: [id] },
      { ...vault, functionName: "getPayslips", args: [id] },
    ],
  });
  const [run, slips] = query.data ?? [];
  return { ...query, run: run && run.status !== RUN.NONE ? run : undefined, slips: slips ?? [], missing: run?.status === RUN.NONE };
}

/** Runs that paid this wallet. */
export function useMyRuns(account?: Address) {
  const runs = useRuns();
  const list = runs.data ?? [];
  const slips = useReadContracts({
    allowFailure: false,
    contracts: list.map((run) => ({ ...vault, functionName: "getPayslips" as const, args: [run.id] as const })),
    query: { enabled: !!account && list.length > 0 },
  });
  const mine = list.filter((_, i) => slips.data?.[i]?.some((s) => s.employee.toLowerCase() === account?.toLowerCase()));
  return {
    runs: mine,
    isLoading: runs.isPending || (list.length > 0 && slips.isLoading),
    error: runs.error ?? slips.error,
    refetch: () => (runs.error ? runs.refetch() : slips.refetch()),
  };
}

export function useCompanyRole(account?: Address) {
  const owner = useReadContract({ ...vault, functionName: "owner" });
  const operator = useReadContract({ ...vault, functionName: "isOperator", args: account && [account], query: { enabled: !!account } });
  const auditor = useReadContract({
    address: COMPLIANCE, abi: complianceAbi, chainId: CHAIN_ID, functionName: "isAuditor",
    args: account && [VAULT, account], query: { enabled: !!account },
  });
  const isOwner = !!account && owner.data?.toLowerCase() === account.toLowerCase();
  return { isOwner, canCreate: isOwner || !!operator.data, isAuditor: !!auditor.data, isLoading: !!account && (owner.isLoading || operator.isLoading || auditor.isLoading) };
}

const aclAbi = [
  { type: "function", name: "persistAllowed", stateMutability: "view", inputs: [{ name: "handle", type: "bytes32" }, { name: "account", type: "address" }], outputs: [{ type: "bool" }] },
] as const;

/** Asks the chain's access list which encrypted amounts this wallet may read. */
export function useReadable(handles: Hex[], account?: Address) {
  const query = useReadContracts({
    allowFailure: false,
    contracts: handles.map((handle) => ({ address: FHE_ACL, abi: aclAbi, chainId: CHAIN_ID, functionName: "persistAllowed" as const, args: [handle, account!] as const })),
    query: { enabled: !!account && handles.length > 0 },
  });
  return { ...query, handles: handles.filter((_, i) => query.data?.[i]) };
}

export type Auditor = { address: Address; approved: boolean; canRead: Set<Hex> };

/** Every auditor the company approved, with the runs each one can read according to the chain. */
export function useAuditors() {
  const runs = useRuns();
  const ids = (runs.data ?? []).map((run) => run.id);
  const registry = { address: COMPLIANCE, abi: complianceAbi, chainId: CHAIN_ID } as const;
  const list = useReadContract({ ...registry, functionName: "getAuditors", args: [VAULT] });
  const wallets = [...new Set(list.data)]; // the contract repeats a wallet that was removed and added back
  const approved = useReadContracts({
    allowFailure: false,
    contracts: wallets.map((wallet) => ({ ...registry, functionName: "isAuditor" as const, args: [VAULT, wallet] as const })),
    query: { enabled: wallets.length > 0 },
  });
  const details = useReadContracts({
    allowFailure: false,
    contracts: ids.map((id) => ({ ...vault, functionName: "getRun" as const, args: [id] as const })),
    query: { enabled: wallets.length > 0 && ids.length > 0 },
  });
  const pairs = wallets.flatMap((wallet) => (details.data ?? []).map((run) => ({ wallet, run })));
  const access = useReadContracts({
    allowFailure: false,
    contracts: pairs.map(({ wallet, run }) => ({ address: FHE_ACL, abi: aclAbi, chainId: CHAIN_ID, functionName: "persistAllowed" as const, args: [run.totalNet, wallet] as const })),
    query: { enabled: pairs.length > 0 },
  });
  const auditors: Auditor[] = wallets
    .map((address, i) => ({
      address,
      approved: !!approved.data?.[i],
      canRead: new Set(pairs.flatMap(({ wallet, run }, n) => (wallet === address && access.data?.[n] ? [run.id] : []))),
    }))
    .filter((auditor) => auditor.approved || auditor.canRead.size > 0);
  const failed = [runs, list, approved, details, access].find((query) => query.error);
  return {
    auditors,
    runs: runs.data ?? [],
    isLoading: runs.isPending || list.isPending || approved.isLoading || details.isLoading || access.isLoading,
    error: failed?.error ?? null,
    refetch: () => void failed?.refetch(),
  };
}

export function useBudgetCapSet() {
  const cap = useReadContract({ ...vault, functionName: "getBudgetCap" });
  return { ...cap, isSet: cap.data === undefined ? undefined : BigInt(cap.data) !== 0n };
}
