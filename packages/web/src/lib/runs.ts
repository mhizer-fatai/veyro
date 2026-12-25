import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDecryptValues } from "@zama-fhe/react-sdk";
import { useEffect } from "react";
import { parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { complianceAbi, invoicePayAbi, payrollVaultAbi } from "../generated/abi";
import { CHAIN_ID, COMPLIANCE, CUSDC, DEPLOY_BLOCK, FHE_ACL, INVOICES, USDC, VAULT } from "./chain";
import type { News } from "./dashboard";
import { INVOICE } from "./invoices";
import { RUN, shorten, type RunState, type Tone } from "./payroll";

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
const seen = { next: DEPLOY_BLOCK, runs: new Map<string, RunListItem>(), deposits: new Map<string, Deposit>(), invoices: new Set<Hex>(), invoiceDeposits: new Map<string, Deposit>(), shares: new Map<string, { id: Hex; viewer: Address }>(), txs: new Map<Hex, RunTxs>(), news: new Map<string, News>() };
const RECHECK = 40n; // a public RPC can report a block before its events, so read the newest ones again

const names = ["RunCreated", "VaultFunded", "BudgetCheckRequested", "BudgetCertified", "RunExecuted", "RunCancelled", "BudgetCapSet", "AuditorUpdated", "AuditorAccessGranted"] as const;
const invoiceNames = ["InvoiceCreated", "InvoicePaid", "InvoiceCancelled", "AuditorAccessGranted", "DisclosureGranted"] as const;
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
      // Events arrive in order, so a run's name is known before its steps.
      const label = "runId" in log.args ? [...seen.runs.values()].find((run) => run.id === (log.args as { runId: Hex }).runId)?.label ?? "a payroll" : "";
      const news = (text: string, who?: Address, tone?: Tone) => seen.news.set(key, { key, at: Number(log.args.timestamp) * 1000, who, text, tone });
      if (log.eventName === "RunCreated") news(`created ${label}`, log.args.creator);
      if (log.eventName === "VaultFunded") news("added funds to payroll", log.args.from);
      if (log.eventName === "BudgetCapSet") news("set the budget cap", log.args.setter);
      if (log.eventName === "BudgetCertified") news(`${label} is ${log.args.passed ? "under" : "over"} the budget cap`, undefined, log.args.passed ? "blue" : "red");
      if (log.eventName === "RunExecuted") news(`Payment sent for ${label}`, undefined, "green");
      if (log.eventName === "RunCancelled") news(`${label} was cancelled`);
      if (log.eventName === "AuditorUpdated") news(`${shorten(log.args.auditor)} ${log.args.approved ? "was approved as an auditor" : "is no longer an auditor"}`);
      if (log.eventName === "AuditorAccessGranted") news(`${label} was shared with auditor ${shorten(log.args.auditor)}`);
    }
    for (const log of pages.flatMap(([, [steps]]) => steps)) {
      const key = `${log.transactionHash}-${log.logIndex}`, { invoiceId, timestamp } = log.args;
      if (log.eventName in stepOf) seen.txs.set(invoiceId, { ...seen.txs.get(invoiceId), [stepOf[log.eventName as keyof typeof stepOf]]: log.transactionHash });
      if (log.eventName === "InvoiceCreated") seen.invoices.add(invoiceId);
      if (log.eventName === "DisclosureGranted") seen.shares.set(key, { id: invoiceId, viewer: log.args.viewer });
      const news = (text: string, tone?: Tone) => seen.news.set(key, { key, at: Number(timestamp) * 1000, text, tone, invoice: invoiceId });
      if (log.eventName === "InvoiceCreated") news("% was created");
      if (log.eventName === "InvoicePaid") news("Payment sent for %", "green");
      if (log.eventName === "InvoiceCancelled") news("% was cancelled");
      if (log.eventName === "AuditorAccessGranted") news(`% was shared with auditor ${shorten(log.args.auditor)}`);
    }
    for (const log of pages.flatMap(([, [, deposits]]) => deposits)) {
      const key = `${log.transactionHash}-${log.logIndex}`;
      seen.invoiceDeposits.set(key, { key, amount: log.args.amount });
    }
    const end = starts[starts.length - 1]! + SPAN;
    seen.next = end > tip ? tip + 1n : end;
  }
  if (seen.next > DEPLOY_BLOCK + RECHECK) seen.next -= RECHECK;
  return { runs: [...seen.runs.values()].reverse(), deposits: [...seen.deposits.values()], invoices: [...seen.invoices].reverse(), invoiceDeposits: [...seen.invoiceDeposits.values()], shares: [...seen.shares.values()], txs: new Map(seen.txs), news: [...seen.news.values()] };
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

/** The wallets a vendor shared this invoice with. */
export const useShares = (id: Hex) => [...new Set((useActivity().data?.shares ?? []).filter((share) => share.id === id).map((share) => share.viewer))];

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

/** The invoice contract has its own owner, and its own list of who may add invoices. */
export function useInvoiceRole(account?: Address) {
  const owner = useReadContract({ ...invoicePay, functionName: "owner" });
  const operator = useReadContract({ ...invoicePay, functionName: "isOperator", args: account && [account], query: { enabled: !!account } });
  return { isOwner: !!account && owner.data?.toLowerCase() === account.toLowerCase(), canCreate: !!operator.data, isLoading: !!account && (owner.isLoading || operator.isLoading) };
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

export type Auditor = { address: Address; approved: boolean; forInvoices: boolean; canRead: Set<Hex> };

/** Every auditor the company approved, with the runs and invoices each one can read according to the chain. Payroll and invoices keep separate lists, shown here as one. */
export function useAuditors() {
  const runs = useRuns();
  const invoices = useInvoices();
  const ids = (runs.data ?? []).map((run) => run.id);
  const registry = { address: COMPLIANCE, abi: complianceAbi, chainId: CHAIN_ID } as const;
  const list = useReadContracts({ allowFailure: false, contracts: [VAULT, INVOICES].map((contract) => ({ ...registry, functionName: "getAuditors" as const, args: [contract] as const })) });
  const wallets = [...new Set(list.data?.flat())]; // the contract repeats a wallet that was removed and added back
  const approved = useReadContracts({
    allowFailure: false,
    contracts: wallets.flatMap((wallet) => [VAULT, INVOICES].map((contract) => ({ ...registry, functionName: "isAuditor" as const, args: [contract, wallet] as const }))),
    query: { enabled: wallets.length > 0 },
  });
  const details = useReadContracts({
    allowFailure: false,
    contracts: ids.map((id) => ({ ...vault, functionName: "getRun" as const, args: [id] as const })),
    query: { enabled: wallets.length > 0 && ids.length > 0 },
  });
  const items = [...(details.data ?? []).map((run) => ({ id: run.id, net: run.totalNet })), ...invoices.invoices.map(({ id, net }) => ({ id, net }))];
  const pairs = wallets.flatMap((wallet) => items.map((item) => ({ wallet, ...item })));
  const access = useReadContracts({
    allowFailure: false,
    contracts: pairs.map(({ wallet, net }) => ({ address: FHE_ACL, abi: aclAbi, chainId: CHAIN_ID, functionName: "persistAllowed" as const, args: [net, wallet] as const })),
    query: { enabled: pairs.length > 0 },
  });
  const auditors: Auditor[] = wallets
    .map((address, i) => ({
      address,
      approved: !!approved.data?.[i * 2] || !!approved.data?.[i * 2 + 1],
      forInvoices: !!approved.data?.[i * 2 + 1],
      canRead: new Set(pairs.flatMap(({ wallet, id }, n) => (wallet === address && access.data?.[n] ? [id] : []))),
    }))
    .filter((auditor) => auditor.approved || auditor.canRead.size > 0);
  const failed = [runs, invoices, list, approved, details, access].find((query) => query.error);
  return {
    auditors,
    runs: runs.data ?? [],
    invoices: invoices.invoices,
    isLoading: runs.isPending || invoices.isPending || list.isPending || approved.isLoading || details.isLoading || access.isLoading,
    error: failed?.error ?? null,
    refetch: () => void failed?.refetch(),
  };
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

/** The company's figures over all payrolls: each run's net pay, the tax withheld in paid runs, and the budget cap. */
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

export type Pot = "payroll" | "invoices";

/**
 * What payroll or invoices can still spend. The contracts let nobody read their balance,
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
