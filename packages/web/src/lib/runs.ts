import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDecryptValues } from "@zama-fhe/react-sdk";
import { useEffect } from "react";
import { parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { invoicePayAbi, payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, CUSDC, DEPLOY_BLOCK, FHE_ACL, INVOICES, USDC, VAULT } from "./chain";
import { INVOICE } from "./invoices";
import { RUN, type RunState } from "./payroll";

const vault = { address: VAULT, abi: payrollVaultAbi, chainId: CHAIN_ID } as const;
const invoicePay = { address: INVOICES, abi: invoicePayAbi, chainId: CHAIN_ID } as const;
const SPAN = 9_999n; // public RPCs reject wider log ranges
const PARALLEL = 6;

export type RunListItem = { id: Hex; label: string; people: number; createdAt: number };

export type Deposit = { key: string; amount: Hex };

/** The transaction behind each step a run or an invoice has taken. */
export type RunTxs = Partial<Record<"created" | "checked" | "certified" | "paid" | "cancelled", Hex>>;
const stepOf = { RunCreated: "created", BudgetCheckRequested: "checked", BudgetCertified: "certified", RunExecuted: "paid", RunCancelled: "cancelled", InvoiceCreated: "created", InvoicePaid: "paid", InvoiceCancelled: "cancelled" } as const;

/** Events found so far in this tab, so a refresh only reads new blocks. */
const seen = { next: DEPLOY_BLOCK, runs: new Map<string, RunListItem>(), deposits: new Map<string, Deposit>(), invoices: new Set<Hex>(), invoiceDeposits: new Map<string, Deposit>(), txs: new Map<Hex, RunTxs>() };
const RECHECK = 40n; // a public RPC can report a block before its events, so read the newest ones again

const names = ["RunCreated", "VaultFunded", "BudgetCheckRequested", "BudgetCertified", "RunExecuted", "RunCancelled"] as const;
const invoiceNames = ["InvoiceCreated", "InvoicePaid", "InvoiceCancelled"] as const;
const transfer = parseAbi(["event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)"]);

/** The steps of invoices, and the money sent to pay them. That contract does not report deposits, so the token does. */
async function readInvoices(client: PublicClient, fromBlock: bigint, toBlock: bigint) {
  type Known = Extract<(typeof invoicePayAbi)[number], { type: "event"; name: (typeof invoiceNames)[number] }>;
  const events = invoicePayAbi.filter((entry): entry is Known => entry.type === "event" && (invoiceNames as readonly string[]).includes(entry.name));
  return Promise.all([
    client.getLogs({ address: INVOICES, events, strict: true, fromBlock, toBlock }),
    client.getLogs({ address: CUSDC, event: transfer[0], args: { to: INVOICES }, strict: true, fromBlock, toBlock }),
  ]);
}

/** Reads payroll runs, invoices, their steps and deposits from chain events. The chain is the one source every visitor can read, with or without an account. */
async function readActivity(client: PublicClient) {
  const tip = await client.getBlockNumber({ cacheTime: 0 }); // the block of a transaction that just confirmed must count
  type Known = Extract<(typeof payrollVaultAbi)[number], { type: "event"; name: (typeof names)[number] }>;
  const events = payrollVaultAbi.filter((entry): entry is Known => entry.type === "event" && (names as readonly string[]).includes(entry.name));
  while (seen.next <= tip) {
    const starts: bigint[] = [];
    for (let from = seen.next; from <= tip && starts.length < PARALLEL; from += SPAN) starts.push(from);
    const pages = await Promise.all(
      starts.map((from) => {
        const last = from + SPAN - 1n, to = last > tip ? tip : last;
        return Promise.all([client.getLogs({ address: VAULT, events, strict: true, fromBlock: from, toBlock: to }), readInvoices(client, from, to)]);
      }),
    );
    for (const log of pages.flatMap(([payroll]) => payroll)) {
      const key = `${log.transactionHash}-${log.logIndex}`;
      if (log.eventName in stepOf && "runId" in log.args) seen.txs.set(log.args.runId, { ...seen.txs.get(log.args.runId), [stepOf[log.eventName as keyof typeof stepOf]]: log.transactionHash });
      if (log.eventName === "RunCreated")
        seen.runs.set(key, { id: log.args.runId, label: log.args.label, people: Number(log.args.payslipCount), createdAt: Number(log.args.timestamp) });
      if (log.eventName === "VaultFunded") seen.deposits.set(key, { key, amount: log.args.amountHandle });
    }
    for (const log of pages.flatMap(([, [steps]]) => steps)) {
      const { invoiceId } = log.args;
      if (log.eventName in stepOf) seen.txs.set(invoiceId, { ...seen.txs.get(invoiceId), [stepOf[log.eventName as keyof typeof stepOf]]: log.transactionHash });
      if (log.eventName === "InvoiceCreated") seen.invoices.add(invoiceId);
    }
    for (const log of pages.flatMap(([, [, deposits]]) => deposits)) {
      const key = `${log.transactionHash}-${log.logIndex}`;
      seen.invoiceDeposits.set(key, { key, amount: log.args.amount });
    }
    const end = starts[starts.length - 1]! + SPAN;
    seen.next = end > tip ? tip + 1n : end;
  }
  if (seen.next > DEPLOY_BLOCK + RECHECK) seen.next -= RECHECK;
  return { runs: [...seen.runs.values()].reverse(), deposits: [...seen.deposits.values()], invoices: [...seen.invoices].reverse(), invoiceDeposits: [...seen.invoiceDeposits.values()], txs: new Map(seen.txs) };
}

function useActivity() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  return useQuery({ queryKey: ["activity"], queryFn: () => readActivity(client as PublicClient), enabled: !!client });
}

export function useRuns() {
  const activity = useActivity();
  return { ...activity, data: activity.data?.runs };
}

/** Every invoice on the contract, newest first, as the contract holds it now. */
export function useInvoices() {
  const activity = useActivity();
  const ids = activity.data?.invoices ?? [];
  const query = useReadContracts({ allowFailure: false, contracts: ids.map((id) => ({ ...invoicePay, functionName: "getInvoice" as const, args: [id] as const })), query: { enabled: ids.length > 0 } });
  return {
    invoices: query.data ?? [],
    isPending: activity.isPending || (ids.length > 0 && query.isPending),
    error: activity.error ?? query.error,
    refetch: () => void (activity.error ? activity.refetch() : query.refetch()),
  };
}
export type Invoice = ReturnType<typeof useInvoices>["invoices"][number];

export function useInvoice(id: Hex) {
  const query = useReadContract({ ...invoicePay, functionName: "getInvoice", args: [id] });
  return { ...query, invoice: query.data && query.data.status !== INVOICE.NONE ? query.data : undefined, missing: query.data?.status === INVOICE.NONE };
}

/** The transactions behind every run and invoice. */
export const useTxs = () => useActivity().data?.txs;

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

/** This wallet's payslips in payrolls that were paid, newest first. */
export function useMyPayslips(account?: Address) {
  const runs = useRuns();
  const list = runs.data ?? [];
  const slips = useReadContracts({
    allowFailure: false,
    contracts: list.flatMap((run) => [{ ...vault, functionName: "getRun" as const, args: [run.id] as const }, { ...vault, functionName: "getPayslips" as const, args: [run.id] as const }]),
    query: { enabled: !!account && list.length > 0 },
  });
  const payslips = list.flatMap((run, i) => {
    const state = slips.data?.[i * 2] as { status: number; executedAt: bigint } | undefined;
    const all = (slips.data?.[i * 2 + 1] ?? []) as readonly { employee: Address; gross: Hex; tax: Hex; net: Hex; taxBps: number }[];
    return state?.status === RUN.EXECUTED ? all.filter((slip) => slip.employee.toLowerCase() === account?.toLowerCase()).map((slip) => ({ ...slip, run, paidAt: Number(state.executedAt) })) : [];
  });
  return {
    payslips,
    isLoading: runs.isPending || (list.length > 0 && slips.isLoading),
    error: runs.error ?? slips.error,
    refetch: () => (runs.error ? runs.refetch() : slips.refetch()),
  };
}

/** Whether this wallet owns the contracts that hold the money. This version has one payroll contract and one bill contract, each with one owner, and only the owner can create, check and pay. */
export function useCanPay(account?: Address) {
  const payroll = useReadContract({ ...vault, functionName: "owner" });
  const bills = useReadContract({ ...invoicePay, functionName: "owner" });
  const is = (owner?: string) => !!account && owner?.toLowerCase() === account.toLowerCase();
  return { payroll: is(payroll.data), bills: is(bills.data), isLoading: !!account && (payroll.isLoading || bills.isLoading), error: payroll.error ?? bills.error, refetch: () => { void payroll.refetch(); void bills.refetch(); } };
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

/** Opens amounts of one contract that this wallet may read, while the session is unlocked. */
export function useAmounts(handles: Hex[], contract: Address, account: Address | undefined, unlocked: boolean) {
  const readable = useReadable(handles, account);
  const clear = useDecryptValues(readable.handles.map((encryptedValue) => ({ encryptedValue, contractAddress: contract })), { enabled: unlocked && readable.handles.length > 0, gcTime: 0, retry: 3, retryDelay: 3000 });
  const read = (handle?: Hex) => (unlocked && handle && typeof clear.data?.[handle] === "bigint" ? (clear.data[handle] as bigint) : undefined);
  /** Undefined while any part is locked. */
  const sum = (parts: readonly Hex[]) => (unlocked ? parts.reduce<bigint | undefined>((total, handle) => (total === undefined ? undefined : addOrUndefined(total, read(handle))), 0n) : undefined);
  const failed = [readable, clear].find((query) => query.error);
  return { readable, clear, read, sum, error: failed?.error ?? null, refetch: () => void failed?.refetch() };
}

/** The business's figures over all payrolls: each run's net pay, the tax withheld in paid runs, and the budget cap. */
export function useTotals(account: Address | undefined, unlocked: boolean, runs: readonly { totalNet: Hex; totalTax: Hex; status: number }[]) {
  const cap = useBudgetCapSet();
  const taxes = runs.filter((run) => run.status === RUN.EXECUTED).map((run) => run.totalTax);
  const amounts = useAmounts([...runs.map((run) => run.totalNet), ...taxes, ...(cap.isSet ? [cap.data!] : [])], VAULT, account, unlocked);
  return {
    read: amounts.read,
    tax: amounts.sum(taxes),
    capSet: cap.isSet,
    cap: amounts.read(cap.data),
    error: cap.error ?? amounts.error,
    refetch: () => void (cap.error ? cap.refetch() : amounts.refetch()),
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
  "function confidentialTransfer(address, bytes32, bytes) returns (bytes32)",
]);

export type Pot = "payroll" | "bills";

/**
 * What payroll or bills can still spend. The contracts let nobody read their balance,
 * so this adds up the deposits this wallet made and takes off everything that was paid.
 */
export function useFunds(account: Address | undefined, unlocked: boolean, pot: Pot = "payroll", need: Hex[] = []) {
  const isPayroll = pot === "payroll";
  const activity = useActivity();
  const runs = isPayroll ? activity.data?.runs ?? [] : [];
  const invoices = useInvoices();
  const deposits = (isPayroll ? activity.data?.deposits : activity.data?.invoiceDeposits) ?? [];
  const details = useReadContracts({
    allowFailure: false,
    contracts: runs.map((run) => ({ ...vault, functionName: "getRun" as const, args: [run.id] as const })),
    query: { enabled: runs.length > 0 },
  });
  const wallet = useReadContract({ address: CUSDC, abi: cusdcAbi, chainId: CHAIN_ID, functionName: "confidentialBalanceOf", args: account && [account], query: { enabled: !!account } });
  const usdc = useReadContract({ address: USDC, abi: erc20Abi, chainId: CHAIN_ID, functionName: "balanceOf", args: account && [account], query: { enabled: !!account } });
  const readable = useReadable(deposits.map((d) => d.amount), account);

  const paid = isPayroll ? (details.data ?? []).filter((run) => run.status === RUN.EXECUTED).map((run) => run.totalNet) : invoices.invoices.filter((invoice) => invoice.status === INVOICE.PAID).map((invoice) => invoice.net);
  const walletHandle = wallet.data && BigInt(wallet.data) !== 0n ? wallet.data : undefined;
  const inputs = [
    ...readable.handles.map((encryptedValue) => ({ encryptedValue, contractAddress: CUSDC })),
    ...(walletHandle ? [{ encryptedValue: walletHandle, contractAddress: CUSDC }] : []),
    ...[...paid, ...need].map((encryptedValue) => ({ encryptedValue, contractAddress: isPayroll ? VAULT : INVOICES })),
  ];
  const sources = [activity, details, ...(isPayroll ? [] : [invoices]), wallet, usdc, readable];
  const loaded = !!account && !activity.isPending && !wallet.isPending && (isPayroll || !invoices.isPending) && !usdc.isPending && !details.isLoading && !readable.isLoading && !sources.some((q) => q.error);
  // A new balance can take the network a few seconds to serve.
  const clear = useDecryptValues(inputs, { enabled: unlocked && loaded && inputs.length > 0, gcTime: 0, retry: 3, retryDelay: 3000 });
  const read = (handle: Hex) => (unlocked && typeof clear.data?.[handle] === "bigint" ? (clear.data[handle] as bigint) : undefined);
  const sum = (handles: Hex[]) => handles.reduce<bigint | undefined>((total, h) => (total === undefined ? undefined : addOrUndefined(total, read(h))), unlocked && loaded ? 0n : undefined);

  const added = sum(readable.handles);
  const spent = sum(paid);
  const failed = [...sources, clear].find((q) => q.error);
  return {
    /** How many deposits the pot had, from anyone. One while that is not known, so nobody is asked for money too early. */
    count: activity.data ? deposits.length : 1,
    added,
    spent,
    left: added === undefined || spent === undefined ? undefined : added > spent ? added - spent : 0n,
    needed: need.length ? sum(need) : undefined,
    inWallet: walletHandle ? read(walletHandle) : unlocked && loaded ? 0n : undefined,
    usdc: usdc.data,
    hiddenDeposits: loaded ? deposits.length - readable.handles.length : 0,
    error: failed?.error ?? null,
    refetch: () => void failed?.refetch(),
  };
}

export const addOrUndefined = (a: bigint | undefined, b: bigint | undefined) => (a === undefined || b === undefined ? undefined : a + b);
