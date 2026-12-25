import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDecryptValues } from "@zama-fhe/react-sdk";
import { useEffect } from "react";
import { parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { complianceAbi, payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, COMPLIANCE, CUSDC, DEPLOY_BLOCK, FHE_ACL, USDC, VAULT } from "./chain";
import type { News } from "./dashboard";
import { RUN, shorten, type RunState } from "./payroll";

const vault = { address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;
const SPAN = 9_999n; // public RPCs reject wider log ranges
const PARALLEL = 6;

export type RunListItem = { id: Hex; label: string; people: number; createdAt: number };

export type Deposit = { key: string; amount: Hex };

/** The transaction behind each step a run has taken. */
export type RunTxs = Partial<Record<"created" | "checked" | "certified" | "paid" | "cancelled", Hex>>;
const stepOf = { RunCreated: "created", BudgetCheckRequested: "checked", BudgetCertified: "certified", RunExecuted: "paid", RunCancelled: "cancelled" } as const;

/** Events found so far in this tab, so a refresh only reads new blocks. */
const seen = { next: DEPLOY_BLOCK, runs: new Map<string, RunListItem>(), deposits: new Map<string, Deposit>(), txs: new Map<Hex, RunTxs>(), news: new Map<string, News>() };
const RECHECK = 40n; // a public RPC can report a block before its events, so read the newest ones again

const names = ["RunCreated", "VaultFunded", "BudgetCheckRequested", "BudgetCertified", "RunExecuted", "RunCancelled", "BudgetCapSet", "AuditorUpdated", "AuditorAccessGranted"] as const;

/** Reads payroll runs, their steps and deposits from chain events. The chain is the one source every visitor can read, with or without an account. */
async function readActivity(client: PublicClient) {
  const tip = await client.getBlockNumber({ cacheTime: 0 }); // the block of a transaction that just confirmed must count
  type Known = Extract<(typeof payrollVaultAbi)[number], { type: "event"; name: (typeof names)[number] }>;
  const events = payrollVaultAbi.filter((entry): entry is Known => entry.type === "event" && (names as readonly string[]).includes(entry.name));
  while (seen.next <= tip) {
    const starts: bigint[] = [];
    for (let from = seen.next; from <= tip && starts.length < PARALLEL; from += SPAN) starts.push(from);
    const pages = await Promise.all(
      starts.map((from) => {
        const to = from + SPAN - 1n;
        return client.getLogs({ address: VAULT, events, strict: true, fromBlock: from, toBlock: to > tip ? tip : to });
      }),
    );
    for (const log of pages.flat()) {
      const key = `${log.transactionHash}-${log.logIndex}`;
      if (log.eventName in stepOf && "runId" in log.args) seen.txs.set(log.args.runId, { ...seen.txs.get(log.args.runId), [stepOf[log.eventName as keyof typeof stepOf]]: log.transactionHash });
      if (log.eventName === "RunCreated")
        seen.runs.set(key, { id: log.args.runId, label: log.args.label, people: Number(log.args.payslipCount), createdAt: Number(log.args.timestamp) });
      if (log.eventName === "VaultFunded") seen.deposits.set(key, { key, amount: log.args.amountHandle });
      // Events arrive in order, so a run's name is known before its steps.
      const label = "runId" in log.args ? [...seen.runs.values()].find((run) => run.id === (log.args as { runId: Hex }).runId)?.label ?? "a payroll" : "";
      const news = (text: string, who?: Address) => seen.news.set(key, { key, at: Number(log.args.timestamp) * 1000, who, text });
      if (log.eventName === "RunCreated") news(`created ${label}`, log.args.creator);
      if (log.eventName === "VaultFunded") news("added funds to payroll", log.args.from);
      if (log.eventName === "BudgetCapSet") news("set the budget cap", log.args.setter);
      if (log.eventName === "BudgetCertified") news(`${label} is ${log.args.passed ? "under" : "over"} the budget cap`);
      if (log.eventName === "RunExecuted") news(`Payment sent for ${label}`);
      if (log.eventName === "RunCancelled") news(`${label} was cancelled`);
      if (log.eventName === "AuditorUpdated") news(`${shorten(log.args.auditor)} ${log.args.approved ? "was approved as an auditor" : "is no longer an auditor"}`);
      if (log.eventName === "AuditorAccessGranted") news(`${label} was shared with auditor ${shorten(log.args.auditor)}`);
    }
    const end = starts[starts.length - 1]! + SPAN;
    seen.next = end > tip ? tip + 1n : end;
  }
  if (seen.next > DEPLOY_BLOCK + RECHECK) seen.next -= RECHECK;
  return { runs: [...seen.runs.values()].reverse(), deposits: [...seen.deposits.values()], txs: new Map(seen.txs), news: [...seen.news.values()] };
}

function useActivity() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  return useQuery({ queryKey: ["activity"], queryFn: () => readActivity(client as PublicClient), enabled: !!client });
}

export function useRuns() {
  const activity = useActivity();
  return { ...activity, data: activity.data?.runs };
}

/** What happened on the chain. Anyone can read it there. */
export const useChainNews = () => useActivity().data?.news ?? [];

export function useRunTxs(id: Hex): RunTxs {
  return useActivity().data?.txs.get(id) ?? {};
}

/** Where each run stood when this tab last read it. */
const lastState = new Map<Hex, RunState>();

/** A run's name and state, if this tab read them before. Its page can then open on the right name and picture before the run itself loads. */
export function useKnownRun(id: Hex) {
  const label = useQueryClient().getQueryData<Awaited<ReturnType<typeof readActivity>>>(["activity"])?.runs.find((run) => run.id === id)?.label;
  return { label, state: lastState.get(id) };
}

/** Where each run stands, straight from the contract. */
export function useRunStates(ids: Hex[]) {
  const { data } = useReadContracts({
    allowFailure: false,
    contracts: ids.map((id) => ({ ...vault, functionName: "getRun" as const, args: [id] as const })),
    query: { enabled: ids.length > 0 },
  });
  useEffect(() => data?.forEach((run) => lastState.set(run.id, run)), [data]);
  return data;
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
  return { owner: owner.data, isOwner, canCreate: isOwner || !!operator.data, isAuditor: !!auditor.data, isLoading: !!account && (owner.isLoading || operator.isLoading || auditor.isLoading) };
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

/** The company's figures over all payrolls: each run's net pay, the tax withheld in paid runs, and the budget cap. Only amounts this wallet may read. */
export function useTotals(account: Address | undefined, unlocked: boolean, runs: readonly { totalNet: Hex; totalTax: Hex; status: number }[]) {
  const cap = useBudgetCapSet();
  const taxes = runs.filter((run) => run.status === RUN.EXECUTED).map((run) => run.totalTax);
  const readable = useReadable([...runs.map((run) => run.totalNet), ...taxes, ...(cap.isSet ? [cap.data!] : [])], account);
  const clear = useDecryptValues(readable.handles.map((encryptedValue) => ({ encryptedValue, contractAddress: VAULT })), { enabled: unlocked && readable.handles.length > 0, gcTime: 0, retry: 3, retryDelay: 3000 });
  const read = (handle?: Hex) => (unlocked && handle && typeof clear.data?.[handle] === "bigint" ? (clear.data[handle] as bigint) : undefined);
  const failed = [cap, readable, clear].find((query) => query.error);
  return {
    read,
    tax: unlocked ? taxes.reduce<bigint | undefined>((sum, handle) => (sum === undefined ? undefined : addOrUndefined(sum, read(handle))), 0n) : undefined,
    capSet: cap.isSet,
    cap: read(cap.data),
    error: failed?.error ?? null,
    refetch: () => void failed?.refetch(),
  };
}

export function useBudgetCapSet() {
  const cap = useReadContract({ ...vault, functionName: "getBudgetCap" });
  return { ...cap, isSet: cap.data === undefined ? undefined : BigInt(cap.data) !== 0n };
}

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
  "function mint(address, uint256)",
]);
export const cusdcAbi = parseAbi([
  "function confidentialBalanceOf(address) view returns (bytes32)",
  "function wrap(address, uint256) returns (bytes32)",
  "function confidentialTransferAndCall(address, bytes32, bytes, bytes) returns (bytes32)",
]);

/**
 * What payroll can still spend. The contract lets nobody read its balance,
 * so this adds up the deposits this wallet made and takes off every run that was paid.
 */
export function useFunds(account: Address | undefined, unlocked: boolean, need?: Hex) {
  const activity = useActivity();
  const runs = activity.data?.runs ?? [];
  const deposits = activity.data?.deposits ?? [];
  const details = useReadContracts({
    allowFailure: false,
    contracts: runs.map((run) => ({ ...vault, functionName: "getRun" as const, args: [run.id] as const })),
    query: { enabled: runs.length > 0 },
  });
  const wallet = useReadContract({ address: CUSDC, abi: cusdcAbi, chainId: CHAIN_ID, functionName: "confidentialBalanceOf", args: account && [account], query: { enabled: !!account } });
  const usdc = useReadContract({ address: USDC, abi: erc20Abi, chainId: CHAIN_ID, functionName: "balanceOf", args: account && [account], query: { enabled: !!account } });
  const readable = useReadable(deposits.map((d) => d.amount), account);

  const paid = (details.data ?? []).filter((run) => run.status === RUN.EXECUTED).map((run) => run.totalNet);
  const walletHandle = wallet.data && BigInt(wallet.data) !== 0n ? wallet.data : undefined;
  const inputs = [
    ...readable.handles.map((encryptedValue) => ({ encryptedValue, contractAddress: CUSDC })),
    ...(walletHandle ? [{ encryptedValue: walletHandle, contractAddress: CUSDC }] : []),
    ...[...paid, ...(need ? [need] : [])].map((encryptedValue) => ({ encryptedValue, contractAddress: VAULT })),
  ];
  const sources = [activity, details, wallet, usdc, readable];
  const loaded = !!account && !activity.isPending && !wallet.isPending && !usdc.isPending && !details.isLoading && !readable.isLoading && !sources.some((q) => q.error);
  // A new balance can take the network a few seconds to serve.
  const clear = useDecryptValues(inputs, { enabled: unlocked && loaded && inputs.length > 0, gcTime: 0, retry: 3, retryDelay: 3000 });
  const read = (handle: Hex) => (unlocked && typeof clear.data?.[handle] === "bigint" ? (clear.data[handle] as bigint) : undefined);
  const sum = (handles: Hex[]) => handles.reduce<bigint | undefined>((total, h) => (total === undefined ? undefined : addOrUndefined(total, read(h))), unlocked && loaded ? 0n : undefined);

  const added = sum(readable.handles);
  const spent = sum(paid);
  const failed = [...sources, clear].find((q) => q.error);
  return {
    added,
    spent,
    left: added === undefined || spent === undefined ? undefined : added > spent ? added - spent : 0n,
    needed: need && read(need),
    inWallet: walletHandle ? read(walletHandle) : unlocked && loaded ? 0n : undefined,
    usdc: usdc.data,
    hiddenDeposits: loaded ? deposits.length - readable.handles.length : 0,
    error: failed?.error ?? null,
    refetch: () => void failed?.refetch(),
  };
}

const addOrUndefined = (a: bigint, b: bigint | undefined) => (b === undefined ? undefined : a + b);
