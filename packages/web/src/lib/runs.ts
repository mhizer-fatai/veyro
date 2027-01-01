import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDecryptValues } from "@zama-fhe/react-sdk";
import { useEffect } from "react";
import { decodeEventLog, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { invoicePayAbi, payrollVaultAbi } from "../generated/abi";
import { API_BASE } from "./api";
import { CHAIN_ID, CUSDC, FHE_ACL, isPrunedHistory, keyedRpc, USDC, VEYRO_VAULTS_BLOCK } from "./chain";
import { freeAfterPaidObligations } from "./dashboard";
import { lastFigure, rememberAmount, rememberedAmount } from "./decrypted";
import { INVOICE } from "./invoices";
import { RUN, type RunState } from "./payroll";
import { useSolvencySupport, vaultAbiFor, withSolvencyDefaults } from "./solvency";
import { useVaults } from "./vaults";

const SPAN = 9_999n; // public RPCs reject wider log ranges
const PARALLEL = 6;
const RECHECK = 40n; // a public RPC can report a block before its events, so read the newest ones again

/** Official BNB Chain testnet RPCs: they still keep old block receipts after publicnode prunes them. */
const RECEIPTS_RPCS = [
  "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "https://data-seed-prebsc-2-s1.bnbchain.org:8545",
  // Optional keyed RPC (same build-time variable as in chain.ts) as one more place to try.
  ...(((import.meta.env.VITE_ALCHEMY_RPC_URL as string | undefined)?.trim() || "") ? [(import.meta.env.VITE_ALCHEMY_RPC_URL as string).trim()] : []),
];

/** A log reduced to what the readers below use. */
type EventLog = { eventName: string; args: Record<string, any>; transactionHash: Hex; logIndex: number };

/** A log as it appears inside a block receipt. */
type ReceiptLog = { address?: string; topics?: Hex[]; data?: Hex; transactionHash?: Hex; logIndex?: Hex | number };

const blockLogs = new Map<string, ReceiptLog[]>();

/** Every log of one block, from its receipts on the official RPC (one or two requests, cached for this tab). */
async function logsOfBlock(block: bigint): Promise<ReceiptLog[]> {
  const key = block.toString();
  const cached = blockLogs.get(key);
  if (cached) return cached;
  let lastError: unknown = new Error("Block receipts are not available.");
  for (const url of RECEIPTS_RPCS) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBlockReceipts", params: [`0x${block.toString(16)}`] }),
      });
      const body = (await response.json()) as { result?: { logs?: ReceiptLog[] }[] | null; error?: { message?: string } };
      if (body.error || !Array.isArray(body.result)) throw new Error(body.error?.message ?? "Block receipts are not available.");
      const logs = body.result.flatMap((receipt) => receipt.logs ?? []);
      if (blockLogs.size > 200) blockLogs.clear();
      blockLogs.set(key, logs);
      return logs;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * Decodes the logs of one block that the main RPC has pruned (its receipts are still on the
 * official RPC). Keeps only logs emitted by `address`, optionally narrowed by `keep`.
 */
async function logsFromBlockReceipts(block: bigint, address: Address, abi: readonly unknown[], keep?: (log: ReceiptLog) => boolean): Promise<EventLog[]> {
  const logs = await logsOfBlock(block);
  const out: EventLog[] = [];
  for (const log of logs) {
    if (!log.address || log.address.toLowerCase() !== address.toLowerCase()) continue;
    if (keep && !keep(log)) continue;
    try {
      const decoded = decodeEventLog({ abi: abi as never, data: log.data ?? "0x", topics: (log.topics ?? []) as [Hex, ...Hex[]] });
      out.push({ eventName: String(decoded.eventName), args: (decoded.args ?? {}) as Record<string, any>, transactionHash: log.transactionHash!, logIndex: Number(log.logIndex) });
    } catch {
      // Not one of the events we read.
    }
  }
  return out;
}

/** Address as it appears in an indexed event topic (32 bytes, lower case). */
const topicAddress = (address: Address) => `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;

/** Block numbers the backend indexer has seen events for a vault in, remembered for this tab. */
const eventBlocks = new Map<string, Set<bigint>>();

/** Blocks where the backend indexer saw events of this vault; null when it cannot say (then the scan searches itself). */
async function vaultEventBlocks(address: Address): Promise<Set<bigint> | null> {
  const key = address.toLowerCase();
  const cached = eventBlocks.get(key);
  if (cached) return cached;
  try {
    const response = await fetch(`${API_BASE}/api/v1/public/vaults/${address}/blocks`, { signal: AbortSignal.timeout(6_000) });
    if (!response.ok) return null;
    const body = (await response.json()) as { blocks?: unknown };
    if (!Array.isArray(body.blocks)) return null;
    const set = new Set(body.blocks.filter((block): block is number => typeof block === "number" && Number.isInteger(block)).map((block) => BigInt(block)));
    eventBlocks.set(key, set);
    return set;
  } catch {
    return null;
  }
}

/** Logs of one old block whose history the public RPC has pruned: keyed RPC first, then the block's receipts. */
async function logsOfPrunedBlock(
  block: bigint,
  address: Address,
  events: readonly unknown[],
  keyed: (() => Promise<unknown>) | null,
  keep?: (log: ReceiptLog) => boolean,
): Promise<EventLog[]> {
  if (keyed) {
    try {
      return (await keyed()) as EventLog[];
    } catch {
      // receipts next
    }
  }
  return logsFromBlockReceipts(block, address, events, keep);
}

/**
 * Logs for blocks that the backend indexer already knows hold events of this vault, inside
 * [from, to]. Returns null when there are no hints for the range (the caller then searches the
 * slow way). This turns "find the few old event blocks among thousands" into a handful of reads.
 */
async function logsOfHintBlocks(
  from: bigint,
  to: bigint,
  getHints: () => Promise<Set<bigint> | null>,
  address: Address,
  events: readonly unknown[],
  keyed: ((block: bigint) => Promise<unknown>) | null,
): Promise<EventLog[] | null> {
  const known = await getHints();
  const blocks = known ? [...known].filter((block) => block >= from && block <= to) : [];
  if (blocks.length === 0) return null;
  return (await Promise.all(blocks.map((block) => logsOfPrunedBlock(block, address, events, keyed ? () => keyed(block) : null)))).flat();
}

/**
 * Reads logs in [from, to]. A public BSC Testnet RPC drops old logs: a block whose events exist
 * but whose receipts are pruned answers with an error, while its neighbours without matching
 * logs answer fine. A range that hits such a block is split into several pieces at once until
 * the pruned block(s) are isolated; the blocks themselves are then read by the caller.
 */
const SPLIT_PARTS = 8; // a pruned chunk is searched in this many pieces per round trip

async function readRange<T>(
  from: bigint,
  to: bigint,
  load: (from: bigint, to: bigint) => Promise<T>,
): Promise<T[]> {
  try {
    return [await load(from, to)];
  } catch (error) {
    if (!isPrunedHistory(error)) throw error;
    const size = to - from + 1n;
    if (size <= 1n) return [];
    // Several pieces at once (not halves): an old chunk often hides a few event blocks among
    // thousands of readable ones, and each extra round trip costs a full request/response.
    const parts = size < BigInt(SPLIT_PARTS) ? Number(size) : SPLIT_PARTS;
    const step = (size + BigInt(parts) - 1n) / BigInt(parts);
    const ranges: [bigint, bigint][] = [];
    for (let start = from; start <= to; start += step) ranges.push([start, start + step - 1n > to ? to : start + step - 1n]);
    const results = await Promise.all(ranges.map(([a, b]) => readRange(a, b, load)));
    return results.flat();
  }
}

export type RunListItem = { id: Hex; label: string; people: number; createdAt: number };

export type Deposit = { key: string; amount: Hex };

/** The transaction behind each step a run or an invoice has taken. */
export type RunTxs = Partial<Record<"created" | "checked" | "certified" | "solvent" | "paid" | "cancelled", Hex>>;
const stepOf = { RunCreated: "created", BudgetCheckRequested: "checked", BudgetCertified: "certified", SolvencyCertified: "solvent", RunExecuted: "paid", RunCancelled: "cancelled", InvoiceCreated: "created", InvoicePaid: "paid", InvoiceCancelled: "cancelled" } as const;

const payrollNames = ["RunCreated", "VaultFunded", "BudgetCheckRequested", "BudgetCertified", "SolvencyCertified", "RunExecuted", "RunCancelled"] as const;
const invoiceNames = ["InvoiceCreated", "SolvencyCertified", "InvoicePaid", "InvoiceCancelled"] as const;
const transfer = parseAbi(["event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)"]);

/** Events found so far in this tab, per vault, so a refresh only reads new blocks. */
type PayrollSeen = { next: bigint; runs: Map<string, RunListItem>; deposits: Map<string, Deposit>; txs: Map<Hex, RunTxs> };
type InvoiceSeen = { next: bigint; invoices: Set<Hex>; deposits: Map<string, Deposit>; txs: Map<Hex, RunTxs> };
const payrollSeen = new Map<string, PayrollSeen>();
const invoiceSeen = new Map<string, InvoiceSeen>();

// A scan is public chain data, so it is kept in this browser too: opening the app again
// (or reloading it) only reads the blocks added since, instead of scanning all history again.
const storeKey = (kind: "payroll" | "bills", address: Address) => `veyro.activity.v1:${CHAIN_ID}:${kind}:${address.toLowerCase()}`;

function loadScan<T>(kind: "payroll" | "bills", address: Address): T | undefined {
  try {
    const raw = localStorage.getItem(storeKey(kind, address));
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function saveScan(kind: "payroll" | "bills", address: Address, value: unknown): void {
  try {
    localStorage.setItem(storeKey(kind, address), JSON.stringify(value));
  } catch {
    // Private browsing or full storage: the scan still lives in memory for this tab.
  }
}

/** Reads payroll runs, their steps and deposits from one business's payroll vault. The chain is the one source every visitor can read, with or without an account. */
async function readPayroll(client: PublicClient, address: Address, fromBlock: bigint = VEYRO_VAULTS_BLOCK) {
  const tip = await client.getBlockNumber({ cacheTime: 0 }); // the block of a transaction that just confirmed must count
  let state = payrollSeen.get(address);
  if (!state) {
    state = { next: fromBlock, runs: new Map(), deposits: new Map(), txs: new Map() };
    try {
      const saved = loadScan<{ next: string; runs: [string, RunListItem][]; deposits: [string, Deposit][]; txs: [Hex, RunTxs][] }>("payroll", address);
      const savedNext = saved ? BigInt(saved.next) : 0n;
      if (saved && savedNext > 0n && savedNext <= tip + 1n) {
        state = { next: savedNext, runs: new Map(saved.runs), deposits: new Map(saved.deposits), txs: new Map(saved.txs) };
      }
    } catch {
      // A corrupt saved scan is ignored and read again from the chain.
    }
    payrollSeen.set(address, state);
  }
  const seen = state;
  type Known = Extract<(typeof payrollVaultAbi)[number], { type: "event"; name: (typeof payrollNames)[number] }>;
  const events = payrollVaultAbi.filter((entry): entry is Known => entry.type === "event" && (payrollNames as readonly string[]).includes(entry.name));
  // Asked for only when the public RPC turns out to have pruned a range this scan reads.
  let hints: Promise<Set<bigint> | null> | null = null;
  const getHints = () => (hints ??= vaultEventBlocks(address));
  const keyedClient = keyedRpc;
  const keyed = keyedClient ? (block: bigint) => keyedClient.getLogs({ address, events, strict: true, fromBlock: block, toBlock: block }) : null;
  const load = async (from: bigint, to: bigint): Promise<EventLog[]> => {
    try {
      return (await client.getLogs({ address, events, strict: true, fromBlock: from, toBlock: to })) as unknown as EventLog[];
    } catch (error) {
      if (!isPrunedHistory(error)) throw error;
      // The backend indexer already knows which blocks hold this vault's events: read only those.
      const hinted = await logsOfHintBlocks(from, to, getHints, address, events, keyed).catch(() => null);
      if (hinted) return hinted;
      // No hints for this range: isolate the blocks the slow way (single blocks from the keyed RPC or receipts).
      if (from === to) return await logsOfPrunedBlock(from, address, events, keyed ? () => keyed(from) : null).catch(() => { throw error; });
      throw error;
    }
  };
  const readLogged = async (from: bigint, to: bigint) => (await readRange(from, to, load)).flat();
  while (seen.next <= tip) {
    const chunks: [bigint, bigint][] = [];
    for (let from = seen.next; from <= tip && chunks.length < PARALLEL; from += SPAN) {
      const last = from + SPAN - 1n;
      chunks.push([from, last > tip ? tip : last]);
    }
    const pages = await Promise.all(chunks.map(([from, to]) => readLogged(from, to)));
    for (const log of pages.flat()) {
      const key = `${log.transactionHash}-${log.logIndex}`;
      if (log.eventName in stepOf && "runId" in log.args) seen.txs.set(log.args.runId, { ...seen.txs.get(log.args.runId), [stepOf[log.eventName as keyof typeof stepOf]]: log.transactionHash });
      if (log.eventName === "RunCreated") seen.runs.set(key, { id: log.args.runId, label: log.args.label, people: Number(log.args.payslipCount), createdAt: Number(log.args.timestamp) });
      if (log.eventName === "VaultFunded") seen.deposits.set(key, { key, amount: log.args.amountHandle });
    }
    const end = chunks[chunks.length - 1]![0] + SPAN;
    seen.next = end > tip ? tip + 1n : end;
  }
  if (seen.next > fromBlock + RECHECK) seen.next -= RECHECK;
  saveScan("payroll", address, { next: seen.next.toString(), runs: [...seen.runs], deposits: [...seen.deposits], txs: [...seen.txs] });
  return { runs: [...seen.runs.values()].reverse(), deposits: [...seen.deposits.values()], txs: new Map(seen.txs) };
}

/** The steps of bills in one block range. Pruned blocks are read from the indexer's hints or their receipts. */
async function readInvoiceSteps(
  client: PublicClient,
  address: Address,
  fromBlock: bigint,
  toBlock: bigint,
  getHints: () => Promise<Set<bigint> | null>,
): Promise<EventLog[]> {
  type Known = Extract<(typeof invoicePayAbi)[number], { type: "event"; name: (typeof invoiceNames)[number] }>;
  const events = invoicePayAbi.filter((entry): entry is Known => entry.type === "event" && (invoiceNames as readonly string[]).includes(entry.name));
  const keyedClient = keyedRpc;
  const keyed = keyedClient ? (block: bigint) => keyedClient.getLogs({ address: address as Address, events, strict: true, fromBlock: block, toBlock: block }) : null;
  try {
    return (await client.getLogs({ address, events, strict: true, fromBlock, toBlock })) as unknown as EventLog[];
  } catch (error) {
    if (isPrunedHistory(error)) {
      const hinted = await logsOfHintBlocks(fromBlock, toBlock, getHints, address, events, keyed).catch(() => null);
      if (hinted) return hinted;
      if (fromBlock === toBlock) return await logsOfPrunedBlock(fromBlock, address, events, keyed ? () => keyed(fromBlock) : null).catch(() => { throw error; });
    }
    throw error;
  }
}

/** The money sent to a bills vault in one block range. A bills vault reports no deposits of its own, so the token does. */
async function readInvoiceDeposits(client: PublicClient, address: Address, fromBlock: bigint, toBlock: bigint): Promise<EventLog[]> {
  const params = { address: CUSDC, event: transfer[0], args: { to: address }, strict: true, fromBlock, toBlock } as const;
  try {
    return (await client.getLogs(params)) as unknown as EventLog[];
  } catch (error) {
    if (isPrunedHistory(error) && fromBlock === toBlock) {
      // ConfidentialTransfer(from, to, amount): `to` is the second indexed field (topics[2]).
      const keep = (log: ReceiptLog) => (log.topics?.[2] ?? "").toLowerCase() === topicAddress(address);
      const keyedClient = keyedRpc;
      return await logsOfPrunedBlock(fromBlock, CUSDC, transfer, keyedClient ? () => keyedClient.getLogs(params) : null, keep).catch(() => { throw error; });
    }
    throw error;
  }
}

/** Reads bills, their steps and deposits from one business's bills vault. */
async function readInvoices(client: PublicClient, address: Address, fromBlock: bigint = VEYRO_VAULTS_BLOCK) {
  const tip = await client.getBlockNumber({ cacheTime: 0 });
  let state = invoiceSeen.get(address);
  if (!state) {
    state = { next: fromBlock, invoices: new Set(), deposits: new Map(), txs: new Map() };
    try {
      const saved = loadScan<{ next: string; invoices: Hex[]; deposits: [string, Deposit][]; txs: [Hex, RunTxs][] }>("bills", address);
      const savedNext = saved ? BigInt(saved.next) : 0n;
      if (saved && savedNext > 0n && savedNext <= tip + 1n) {
        state = { next: savedNext, invoices: new Set(saved.invoices), deposits: new Map(saved.deposits), txs: new Map(saved.txs) };
      }
    } catch {
      // A corrupt saved scan is ignored and read again from the chain.
    }
    invoiceSeen.set(address, state);
  }
  const seen = state;
  type Loaded = Awaited<ReturnType<typeof loadChunk>>;
  // A bills vault may be funded before any bill exists, so token deposits are read for every chunk.
  // Event-block hints (asked only when the public RPC says a range was pruned) skip the slow search
  // for the vault's own events; token transfers have no such hints.
  let hints: Promise<Set<bigint> | null> | null = null;
  const getHints = () => (hints ??= vaultEventBlocks(address));
  const loadChunk = (from: bigint, to: bigint) =>
    Promise.all([readInvoiceSteps(client, address, from, to, getHints), readInvoiceDeposits(client, address, from, to)]);
  while (seen.next <= tip) {
    const chunks: [bigint, bigint][] = [];
    for (let from = seen.next; from <= tip && chunks.length < PARALLEL; from += SPAN) {
      const last = from + SPAN - 1n;
      chunks.push([from, last > tip ? tip : last]);
    }
    const parts = await Promise.all(chunks.map(([from, to]) => readRange(from, to, loadChunk)));
    for (const [steps, deposits] of parts.flat() as Loaded[]) {
      for (const log of steps) {
        const { invoiceId } = log.args;
        if (log.eventName in stepOf) seen.txs.set(invoiceId, { ...seen.txs.get(invoiceId), [stepOf[log.eventName as keyof typeof stepOf]]: log.transactionHash });
        if (log.eventName === "InvoiceCreated") seen.invoices.add(invoiceId);
      }
      for (const log of deposits) {
        const key = `${log.transactionHash}-${log.logIndex}`;
        seen.deposits.set(key, { key, amount: log.args.amount });
      }
    }
    const end = chunks[chunks.length - 1]![0] + SPAN;
    seen.next = end > tip ? tip + 1n : end;
  }
  if (seen.next > fromBlock + RECHECK) seen.next -= RECHECK;
  saveScan("bills", address, { next: seen.next.toString(), invoices: [...seen.invoices], deposits: [...seen.deposits], txs: [...seen.txs] });
  return { invoices: [...seen.invoices].reverse(), deposits: [...seen.deposits.values()], txs: new Map(seen.txs) };
}

function usePayrollActivity() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { vault, vaultFrom } = useVaults();
  return useQuery({ queryKey: ["activity", "payroll", vault ?? ""], queryFn: () => readPayroll(client as PublicClient, vault!, vaultFrom), enabled: !!client && !!vault });
}

function useInvoiceActivity(enabled = true) {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { invoices, invoicesFrom } = useVaults();
  return useQuery({ queryKey: ["activity", "invoices", invoices ?? ""], queryFn: () => readInvoices(client as PublicClient, invoices!, invoicesFrom), enabled: enabled && !!client && !!invoices });
}

export function useRuns() {
  const activity = usePayrollActivity();
  return { ...activity, data: activity.data?.runs };
}

/** Every bill on this business's bills vault, newest first, as the contract holds it now. */
export function useInvoices(enabled = true) {
  const { invoices: address } = useVaults();
  const activity = useInvoiceActivity(enabled);
  const ids = activity.data?.invoices ?? [];
  const live = enabled && !!address;
  const { support } = useSolvencySupport(address);
  const abi = vaultAbiFor(support, "bills") as typeof invoicePayAbi | undefined;
  const query = useReadContracts({
    allowFailure: false,
    contracts: ids.map((id) => ({ address: address!, abi: abi!, chainId: CHAIN_ID, functionName: "getInvoice" as const, args: [id] as const })),
    query: { enabled: live && ids.length > 0 && !!abi },
  });
  return {
    invoices: (query.data ?? []).map((invoice) => withSolvencyDefaults(invoice)),
    isPending: live && (activity.isPending || (ids.length > 0 && (!abi || query.isPending))),
    error: activity.error ?? query.error,
    refetch: () => void (activity.error ? activity.refetch() : query.refetch()),
  };
}
export type Invoice = ReturnType<typeof useInvoices>["invoices"][number];

export function useInvoice(id: Hex) {
  const { invoices: address } = useVaults();
  const { support } = useSolvencySupport(address);
  const abi = vaultAbiFor(support, "bills") as typeof invoicePayAbi | undefined;
  const query = useReadContract({ address: address!, abi: abi!, chainId: CHAIN_ID, functionName: "getInvoice", args: [id], query: { enabled: !!address && !!abi } });
  const invoice = query.data ? withSolvencyDefaults(query.data) : undefined;
  return { ...query, invoice: invoice && invoice.status !== INVOICE.NONE ? invoice : undefined, missing: !address || invoice?.status === INVOICE.NONE };
}

/** The transactions behind every run and bill on the vaults in view. */
export function useTxs() {
  const payroll = usePayrollActivity().data?.txs;
  const bills = useInvoiceActivity().data?.txs;
  if (!payroll && !bills) return undefined;
  return new Map([...(payroll ?? []), ...(bills ?? [])]);
}

export function useRunTxs(id: Hex): RunTxs {
  const payroll = usePayrollActivity().data?.txs.get(id);
  const bills = useInvoiceActivity().data?.txs.get(id);
  return payroll ?? bills ?? {};
}

/** Where each run stood when this tab last read it. */
const lastState = new Map<Hex, RunState>();

/** A run's name and state, if this tab read them before. Its page can then open on the right name and picture before the run itself loads. */
export function useKnownRun(id: Hex) {
  const label = useQueryClient().getQueryData<Awaited<ReturnType<typeof readPayroll>>>(["activity", "payroll"])?.runs.find((run) => run.id === id)?.label;
  return { label, state: lastState.get(id) };
}

/** Where each run stands, straight from the contract. */
export function useRunStates(ids: Hex[]) {
  const { vault } = useVaults();
  const { support } = useSolvencySupport(vault);
  const abi = vaultAbiFor(support, "payroll") as typeof payrollVaultAbi | undefined;
  const { data: raw } = useReadContracts({
    allowFailure: false,
    contracts: ids.map((id) => ({ address: vault!, abi: abi!, chainId: CHAIN_ID, functionName: "getRun" as const, args: [id] as const })),
    query: { enabled: ids.length > 0 && !!vault && !!abi },
  });
  const data = raw?.map((run) => withSolvencyDefaults(run));
  useEffect(() => data?.forEach((run) => lastState.set(run.id, run)), [data]);
  return data;
}

export function useRun(id: Hex) {
  const { vault } = useVaults();
  const { support } = useSolvencySupport(vault);
  const abi = vaultAbiFor(support, "payroll") as typeof payrollVaultAbi | undefined;
  const query = useReadContracts({
    allowFailure: false,
    contracts: [
      { address: vault!, abi: abi!, chainId: CHAIN_ID, functionName: "getRun", args: [id] },
      { address: vault!, abi: abi!, chainId: CHAIN_ID, functionName: "getPayslips", args: [id] },
    ],
    query: { enabled: !!vault && !!abi },
  });
  const [rawRun, slips] = query.data ?? [];
  const run = rawRun ? withSolvencyDefaults(rawRun) : undefined;
  return { ...query, run: run && run.status !== RUN.NONE ? run : undefined, slips: slips ?? [], missing: !vault || run?.status === RUN.NONE };
}

/** This wallet's payslips in payrolls that were paid, newest first. */
export function useMyPayslips(account?: Address) {
  const { vault } = useVaults();
  const runs = useRuns();
  const list = runs.data ?? [];
  const { support } = useSolvencySupport(vault);
  const abi = vaultAbiFor(support, "payroll") as typeof payrollVaultAbi | undefined;
  const slips = useReadContracts({
    allowFailure: false,
    contracts: list.flatMap((run) => [{ address: vault!, abi: abi!, chainId: CHAIN_ID, functionName: "getRun" as const, args: [run.id] as const }, { address: vault!, abi: abi!, chainId: CHAIN_ID, functionName: "getPayslips" as const, args: [run.id] as const }]),
    query: { enabled: !!account && !!vault && list.length > 0 && !!abi },
  });
  const payslips = list.flatMap((run, i) => {
    const state = slips.data?.[i * 2] as { status: number; executedAt: bigint } | undefined;
    const all = (slips.data?.[i * 2 + 1] ?? []) as readonly { employee: Address; gross: Hex; tax: Hex; net: Hex; taxBps: number }[];
    return state?.status === RUN.EXECUTED ? all.filter((slip) => slip.employee.toLowerCase() === account?.toLowerCase()).map((slip) => ({ ...slip, run, paidAt: Number(state.executedAt) })) : [];
  });
  return {
    payslips,
    isLoading: !!vault && (runs.isPending || (list.length > 0 && slips.isLoading)),
    error: runs.error ?? slips.error,
    refetch: () => (runs.error ? runs.refetch() : slips.refetch()),
  };
}

/** The wallet that owns the payroll vault in view. Only it can create, check and pay. */
export function useVaultOwner() {
  const { vault } = useVaults();
  return useReadContract({ address: vault!, abi: payrollVaultAbi, chainId: CHAIN_ID, functionName: "owner", query: { enabled: !!vault } });
}

/** The wallet that owns the bills vault in view. Only it can create, pay and cancel. */
export function useInvoiceOwner() {
  const { invoices } = useVaults();
  return useReadContract({ address: invoices!, abi: invoicePayAbi, chainId: CHAIN_ID, functionName: "owner", query: { enabled: !!invoices } });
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

/** A contract address, or the contract that holds each handle (a supplier's bills live on each buyer's vault). */
export type ContractOf = Address | ((handle: Hex) => Address | undefined) | undefined;

/** Opens amounts of one contract that this wallet may read, while the session is unlocked. */
export function useAmounts(handles: Hex[], contract: ContractOf, account: Address | undefined, unlocked: boolean) {
  const readable = useReadable(handles, account);
  const inputs = readable.handles.flatMap((encryptedValue) => {
    const contractAddress = typeof contract === "function" ? contract(encryptedValue) : contract;
    return contractAddress ? [{ encryptedValue, contractAddress }] : [];
  });
  const clear = useDecryptValues(inputs, { enabled: unlocked && inputs.length > 0, gcTime: 0, retry: 3, retryDelay: 3000 });
  // Keep what was just decrypted in memory, so another page of this unlocked session shows it at once.
  useEffect(() => {
    if (!unlocked || !clear.data) return;
    for (const { encryptedValue, contractAddress } of inputs) {
      const value = clear.data[encryptedValue];
      if (typeof value === "bigint") rememberAmount(contractAddress, encryptedValue, value);
    }
  }, [unlocked, clear.data]);
  const read = (handle?: Hex) => {
    if (!unlocked || !handle) return undefined;
    const fresh = clear.data?.[handle];
    if (typeof fresh === "bigint") return fresh;
    // Not decrypted again (yet) in this visit: show what it decrypted to earlier in this session.
    return rememberedAmount(typeof contract === "function" ? contract(handle) : contract, handle);
  };
  /** Undefined while any part is locked. */
  const sum = (parts: readonly Hex[]) => (unlocked ? parts.reduce<bigint | undefined>((total, handle) => (total === undefined ? undefined : addOrUndefined(total, read(handle))), 0n) : undefined);
  const failed = [readable, clear].find((query) => query.error);
  return { readable, clear, read, sum, error: failed?.error ?? null, refetch: () => void failed?.refetch() };
}

/** The business's figures over all payrolls: gross/net pay, tax withheld in paid runs, and the budget cap. */
export function useTotals(
  account: Address | undefined,
  unlocked: boolean,
  runs: readonly { totalGross: Hex; totalNet: Hex; totalTax: Hex; status: number }[],
) {
  const { vault } = useVaults();
  const cap = useBudgetCapSet();
  const taxes = runs.filter((run) => run.status === RUN.EXECUTED).map((run) => run.totalTax);
  const amounts = useAmounts(
    [...runs.flatMap((run) => [run.totalGross, run.totalNet]), ...taxes, ...(cap.isSet ? [cap.data!] : [])],
    vault,
    account,
    unlocked,
  );
  // A new paid run adds a tax handle and a new cap has a new handle: keep the previous figure
  // on screen while those are decrypted, then let the new one replace it.
  const live = unlocked && !!account && !!vault;
  const slot = `totals:${vault ?? ""}:${account ?? ""}`;
  const tax = amounts.sum(taxes);
  const capValue = amounts.read(cap.data);
  return {
    read: amounts.read,
    tax: live ? lastFigure(`${slot}:tax`, tax) : tax,
    capSet: cap.isSet,
    cap: live && cap.isSet ? lastFigure(`${slot}:cap`, capValue) : capValue,
    error: cap.error ?? amounts.error,
    refetch: () => void (cap.error ? cap.refetch() : amounts.refetch()),
  };
}

export function useBudgetCapSet() {
  const { vault } = useVaults();
  const cap = useReadContract({ address: vault!, abi: payrollVaultAbi, chainId: CHAIN_ID, functionName: "getBudgetCap", query: { enabled: !!vault } });
  return { ...cap, isSet: !vault ? undefined : cap.data === undefined ? undefined : BigInt(cap.data) !== 0n };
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

/** While an unlocked screen shows balances, the app re-checks them in the background this often. */
const LIVE_REFRESH_MS = 15_000;
/** The queries that carry balances: log scans (deposits, paid runs/bills) and contract reads. */
const LIVE_KEYS = new Set(["activity", "readContract", "readContracts"]);

/**
 * What payroll or bills can still spend. The contracts let nobody read their balance,
 * so this adds up the deposits this wallet made and takes off the gross of every
 * paid obligation: net left the vault and withheld tax remains reserved inside it.
 * Callers must likewise pass gross handles in `need`.
 */
export function useFunds(account: Address | undefined, unlocked: boolean, pot: Pot = "payroll", need: Hex[] = []) {
  const isPayroll = pot === "payroll";
  const { vault, invoices: invoicePay } = useVaults();
  const contract = isPayroll ? vault : invoicePay;
  const activity = usePayrollActivity();
  // The bills vault's history is only read when this screen shows the bills account, so the
  // payroll tab does not wait for the (larger) bills scan.
  const invoiceActivity = useInvoiceActivity(!isPayroll);
  const invoices = useInvoices(!isPayroll);
  const runs = isPayroll ? activity.data?.runs ?? [] : [];
  const deposits = (isPayroll ? activity.data?.deposits : invoiceActivity.data?.deposits) ?? [];
  const { support: payrollSupport } = useSolvencySupport(vault);
  const payrollAbi = vaultAbiFor(payrollSupport, "payroll") as typeof payrollVaultAbi | undefined;
  const details = useReadContracts({
    allowFailure: false,
    contracts: runs.map((run) => ({ address: vault!, abi: payrollAbi!, chainId: CHAIN_ID, functionName: "getRun" as const, args: [run.id] as const })),
    query: { enabled: runs.length > 0 && !!vault && !!payrollAbi },
  });
  const wallet = useReadContract({ address: CUSDC, abi: cusdcAbi, chainId: CHAIN_ID, functionName: "confidentialBalanceOf", args: account && [account], query: { enabled: !!account } });
  const usdc = useReadContract({ address: USDC, abi: erc20Abi, chainId: CHAIN_ID, functionName: "balanceOf", args: account && [account], query: { enabled: !!account } });
  const readable = useReadable(deposits.map((d) => d.amount), account);

  const paidRuns = (details.data ?? []).filter((run) => run.status === RUN.EXECUTED);
  const paidInvoices = invoices.invoices.filter((invoice) => invoice.status === INVOICE.PAID);
  const paidGross = isPayroll ? paidRuns.map((run) => run.totalGross) : paidInvoices.map((invoice) => invoice.amount);
  const paidTax = isPayroll ? paidRuns.map((run) => run.totalTax) : paidInvoices.map((invoice) => invoice.wht);
  const paid = [...paidGross, ...paidTax];
  const walletHandle = wallet.data && BigInt(wallet.data) !== 0n ? wallet.data : undefined;
  const inputs = contract
    ? [
        ...readable.handles.map((encryptedValue) => ({ encryptedValue, contractAddress: CUSDC })),
        ...(walletHandle ? [{ encryptedValue: walletHandle, contractAddress: CUSDC }] : []),
        ...[...paid, ...need].map((encryptedValue) => ({ encryptedValue, contractAddress: contract })),
      ]
    : [];
  const sources = [activity, ...(isPayroll ? [] : [invoiceActivity, invoices]), details, wallet, usdc, readable];
  const loaded = !!account && !!contract && !activity.isPending && !wallet.isPending && (isPayroll || (!invoiceActivity.isPending && !invoices.isPending)) && !usdc.isPending && !details.isLoading && !readable.isLoading && !sources.some((q) => q.error);
  // A new balance can take the network a few seconds to serve.
  const clear = useDecryptValues(inputs, { enabled: unlocked && loaded && inputs.length > 0, gcTime: 0, retry: 3, retryDelay: 3000 });
  // Keep what was just decrypted in memory, so a page opened again while unlocked shows it at once.
  useEffect(() => {
    if (!unlocked || !clear.data) return;
    for (const { encryptedValue, contractAddress } of inputs) {
      const value = clear.data[encryptedValue];
      if (typeof value === "bigint") rememberAmount(contractAddress, encryptedValue, value);
    }
  }, [unlocked, clear.data]);

  // Quietly re-read balances and deposits while the session is open on this screen, so a change
  // made elsewhere (a payment, a deposit) shows up on its own. Only queries in view are refetched,
  // and decryption runs again only when a handle actually changed.
  const queries = useQueryClient();
  const live = unlocked && !!account && !!contract;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      void queries.invalidateQueries({ predicate: (query) => LIVE_KEYS.has(String(query.queryKey[0])) });
    }, LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [live, queries]);

  const read = (handle: Hex) => {
    if (!unlocked) return undefined;
    const fresh = clear.data?.[handle];
    if (typeof fresh === "bigint") return fresh;
    // Deposits and the wallet balance live on the token; paid and needed amounts live on the vault.
    return rememberedAmount(paid.includes(handle) || need.includes(handle) ? contract : CUSDC, handle);
  };
  const sum = (handles: Hex[]) => handles.reduce<bigint | undefined>((total, h) => (total === undefined ? undefined : addOrUndefined(total, read(h))), unlocked && loaded ? 0n : undefined);

  const slot = `funds:${account ?? ""}:${contract ?? ""}`;
  const addedNow = sum(readable.handles);
  const spentNow = sum(paidGross);
  const reservedTaxNow = sum(paidTax);
  // While the encrypted balance is being re-read (a deposit or conversion just confirmed), its
  // handle changes before the new value is decrypted: report "unknown" (not a stale 0.00 the form
  // would compare against) until the fresh figure is there.
  const walletNow = walletHandle ? read(walletHandle) : unlocked && loaded && !wallet.isFetching ? 0n : undefined;
  // What the figures on screen show: the fresh value when there is one, otherwise the last one
  // decrypted in this session. A change made elsewhere therefore replaces the number in place.
  const added = live ? lastFigure(`${slot}:added`, addedNow) : addedNow;
  const spent = live ? lastFigure(`${slot}:spent`, spentNow) : spentNow;
  const reservedTax = live ? lastFigure(`${slot}:reserved-tax`, reservedTaxNow) : reservedTaxNow;
  const inWalletSeen = live ? lastFigure(`${slot}:wallet`, walletNow) : walletNow;
  const failed = [...sources, clear].find((q) => q.error);
  return {
    /** How many deposits the pot had, from anyone. One while that is not known, so nobody is asked for money too early. */
    count: (isPayroll ? activity.data : invoiceActivity.data) ? deposits.length : 1,
    added,
    /** Gross of paid obligations (net paid out + tax reserved). */
    spent,
    /** Withheld tax from paid obligations, still inside the vault but not free to spend. */
    reservedTax,
    /** Net actually paid to people/suppliers. */
    paidNet: spent === undefined || reservedTax === undefined || reservedTax > spent ? undefined : spent - reservedTax,
    left: freeAfterPaidObligations(added, spent),
    /** True while the deposits or payments behind `left` are still being decrypted, so the fresh figure is not in yet. */
    refreshing: live && (addedNow === undefined || spentNow === undefined || reservedTaxNow === undefined),
    needed: need.length ? sum(need) : undefined,
    /** The wallet's cUSDC when it is known now; a strict value the send form checks against. */
    inWallet: walletNow,
    /** What to print as the wallet balance: the fresh value, or the last one while it is refreshed. */
    inWalletSeen,
    usdc: usdc.data,
    hiddenDeposits: loaded ? deposits.length - readable.handles.length : 0,
    error: failed?.error ?? null,
    refetch: () => void failed?.refetch(),
  };
}

export const addOrUndefined = (a: bigint | undefined, b: bigint | undefined) => (a === undefined || b === undefined ? undefined : a + b);
