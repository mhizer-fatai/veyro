import { createPublicClient, decodeEventLog, http, type Hex, type PublicClient } from "viem";
import { bscTestnet } from "viem/chains";
import type { Db, DbExecutor } from "../db/types.js";
import { CHAIN_ID, VEYRO_VAULTS } from "../config/deployment.js";
import { chainTransport } from "./rpc.js";
import * as payrollRepo from "../repositories/payroll.js";
import * as invoiceRepo from "../repositories/invoices.js";
import * as orgsRepo from "../repositories/organizations.js";
import * as vaultsRepo from "../repositories/vaults.js";
import type { VaultKind } from "../repositories/vaults.js";
import { getCursor, insertIndexedEvent, setCursor } from "../repositories/indexer.js";
import { INVOICE_EVENTS, PAYROLL_EVENTS, VEYRO_VAULTS_EVENTS } from "./chain-events.js";

// Event ABIs live in services/chain-events.ts (shared with the transaction verifier).
export { INVOICE_EVENTS, PAYROLL_EVENTS, VEYRO_VAULTS_EVENTS } from "./chain-events.js";

export type ContractKind = "payroll" | "invoice" | "vaults";

export interface IndexerContractConfig {
  key: string;
  kind: ContractKind;
  address: string;
  startBlock: number;
  abi: readonly unknown[];
  /** For per-business vaults: the business that owns the vault (events are scoped to it). */
  orgId?: string | null;
}

export interface IndexerLog {
  blockNumber: number;
  txHash: string;
  logIndex: number;
  topics: string[];
  data: string;
  address: string;
}

/** True when the RPC says the requested log range is older than the history it still keeps. */
export function isPrunedHistoryError(error: unknown): boolean {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const one = current as { shortMessage?: string; message?: string; details?: string; cause?: unknown };
    parts.push(String(one.shortMessage ?? ""), String(one.message ?? ""), String(one.details ?? ""));
    current = one.cause;
  }
  return /pruned history|missing trie node|historical state .*not available/i.test(parts.join(" "));
}

/**
 * Reads logs for a block range. Public BSC Testnet RPCs have gaps: some single blocks' history
 * is pruned while their neighbours are readable. When a range hits such a gap it is split in
 * half until the pruned block(s) are isolated and skipped, so indexing continues past them.
 */
export async function getLogsSplittingGaps(
  client: Pick<IndexerClient, "getLogs">,
  address: string,
  fromBlock: number,
  toBlock: number,
): Promise<IndexerLog[]> {
  try {
    return await client.getLogs({ address, fromBlock, toBlock });
  } catch (error) {
    if (!isPrunedHistoryError(error)) throw error;
    if (fromBlock >= toBlock) return [];
    const mid = Math.floor((fromBlock + toBlock) / 2);
    const left = await getLogsSplittingGaps(client, address, fromBlock, mid);
    const right = await getLogsSplittingGaps(client, address, mid + 1, toBlock);
    return [...left, ...right];
  }
}

export interface IndexerClient {
  getBlockNumber(): Promise<number>;
  getLogs(params: { address: string; fromBlock: number; toBlock: number }): Promise<IndexerLog[]>;
}

export interface LoggerLike {
  info(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export interface TickResult {
  contractKey: string;
  fromBlock: number;
  toBlock: number;
  logs: number;
  inserted: number;
}

// ---------------------------------------------------------------------------
// viem client + default contract configuration
// ---------------------------------------------------------------------------

export function createViemIndexerClient(url?: string): IndexerClient {
  const client: PublicClient = createPublicClient({ chain: bscTestnet, transport: url ? http(url) : chainTransport() });
  return {
    async getBlockNumber(): Promise<number> {
      return Number(await client.getBlockNumber());
    },
    async getLogs({ address, fromBlock, toBlock }): Promise<IndexerLog[]> {
      const logs = await client.getLogs({
        address: address as Hex,
        fromBlock: BigInt(fromBlock),
        toBlock: BigInt(toBlock),
      });
      return logs
        .filter((log) => log.blockNumber !== null && log.transactionHash !== null && log.logIndex !== null)
        .map((log) => ({
          blockNumber: Number(log.blockNumber),
          txHash: log.transactionHash!.toLowerCase(),
          logIndex: log.logIndex!,
          topics: log.topics as string[],
          data: log.data,
          address: log.address.toLowerCase(),
        }));
    },
  };
}

/**
 * The indexer starts with VeyroVaults: its BusinessVaultsCreated events register every
 * business's own payroll vault and bills vault, and from then on each registered vault is
 * indexed too (see `createIndexer`). The address and start block are in config/deployment.ts.
 */
export function buildDefaultIndexerContracts(): IndexerContractConfig[] {
  const { address, startBlock } = VEYRO_VAULTS;
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return [];
  return [
    {
      key: "veyroVaults",
      kind: "vaults",
      address,
      startBlock,
      abi: [...VEYRO_VAULTS_EVENTS],
    },
  ];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function lower(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value).toLowerCase();
}

function bool(value: unknown): boolean {
  return value === true || value === "true";
}

function jsonSafe(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = jsonSafe(inner);
    }
    return out;
  }
  return value;
}

export interface ApplyEventContext {
  /** The business the contract belongs to (per-business vaults), when known. */
  orgId?: string | null;
  chainId?: number;
  blockNumber?: number;
}

// ---------------------------------------------------------------------------
// Event → registry side effects (VeyroVaults)
// ---------------------------------------------------------------------------

async function applyVaultsEvent(
  tx: DbExecutor,
  eventName: string,
  payload: Record<string, unknown>,
  txHash: string,
  ctx: ApplyEventContext,
): Promise<void> {
  if (eventName !== "BusinessVaultsCreated") return;
  const owner = lower(payload.owner);
  const payrollVault = lower(payload.payrollVault);
  const invoicePay = lower(payload.invoicePay);
  if (!owner || !payrollVault || !invoicePay) return;

  const chainId = ctx.chainId ?? CHAIN_ID;
  const blockNumber = ctx.blockNumber ?? 0;
  // The business is the one created by the wallet that called VeyroVaults.
  const org = await orgsRepo.findOrganizationByCreatorWallet(tx, owner);
  const orgId = org?.id ?? null;

  await vaultsRepo.registerVault(tx, {
    address: payrollVault,
    chainId,
    kind: "payroll",
    ownerAddress: owner,
    orgId,
    createdBlock: blockNumber,
    createdTx: txHash,
  });
  await vaultsRepo.registerVault(tx, {
    address: invoicePay,
    chainId,
    kind: "invoice",
    ownerAddress: owner,
    orgId,
    createdBlock: blockNumber,
    createdTx: txHash,
  });

  if (!org) return;
  // The chain is the source of truth for the business's vault addresses.
  const patch: orgsRepo.OrganizationPatch = {};
  if (org.payrollVaultAddress?.toLowerCase() !== payrollVault) patch.payrollVaultAddress = payrollVault;
  if (org.invoicePayAddress?.toLowerCase() !== invoicePay) patch.invoicePayAddress = invoicePay;
  if (Object.keys(patch).length > 0) {
    await orgsRepo.updateOrganization(tx, org.id, patch);
  }
}

// ---------------------------------------------------------------------------
// Event → workflow side effects (per-business vaults)
// ---------------------------------------------------------------------------

async function applyPayrollEvent(
  tx: DbExecutor,
  eventName: string,
  payload: Record<string, unknown>,
  txHash: string,
  orgId?: string | null,
): Promise<void> {
  const runId = lower(payload.runId);
  switch (eventName) {
    case "RunCreated": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
      // undefined = fixture without registry scoping; null = vault not linked to any business yet.
      if (orgId !== undefined && orgId !== run.orgId) return;
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, {
        totalGrossHandle: run.totalGrossHandle ?? lower(payload.totalGrossHandle),
        totalTaxHandle: run.totalTaxHandle ?? lower(payload.totalTaxHandle),
        totalNetHandle: run.totalNetHandle ?? lower(payload.totalNetHandle),
        withinBudgetHandle: run.withinBudgetHandle ?? lower(payload.withinBudgetHandle),
        txHashCreated: run.txHashCreated ?? txHash,
      });
      return;
    }
    case "BudgetCheckRequested": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
      // undefined = fixture without registry scoping; null = vault not linked to any business yet.
      if (orgId !== undefined && orgId !== run.orgId) return;
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, {
        withinBudgetHandle: run.withinBudgetHandle ?? lower(payload.withinBudgetHandle),
        txHashBudgetRequested: run.txHashBudgetRequested ?? txHash,
      });
      return;
    }
    case "BudgetCertified": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
      // undefined = fixture without registry scoping; null = vault not linked to any business yet.
      if (orgId !== undefined && orgId !== run.orgId) return;
      const passed = bool(payload.passed);
      const terminal = run.status === "EXECUTED" || run.status === "CANCELLED";
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, {
        budgetPassed: passed,
        txHashBudgetCertified: run.txHashBudgetCertified ?? txHash,
        status: passed && !terminal ? "CERTIFIED" : run.status,
      });
      return;
    }
    case "SolvencyCheckRequested": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
      if (orgId !== undefined && orgId !== run.orgId) return;
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, { txHashSolvencyRequested: txHash });
      return;
    }
    case "SolvencyCertified": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
      if (orgId !== undefined && orgId !== run.orgId) return;
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, {
        solvencyPassed: bool(payload.passed),
        txHashSolvencyCertified: txHash,
      });
      return;
    }
    case "RunExecuted": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
      // undefined = fixture without registry scoping; null = vault not linked to any business yet.
      if (orgId !== undefined && orgId !== run.orgId) return;
      const timestamp = Number(payload.timestamp);
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, {
        status: "EXECUTED",
        executedAt:
          Number.isFinite(timestamp) && timestamp > 0
            ? new Date(timestamp * 1000).toISOString()
            : new Date().toISOString(),
        txHashExecuted: run.txHashExecuted ?? txHash,
        taxEscrowHandle: lower(payload.taxEscrowHandle) ?? run.taxEscrowHandle,
        totalNetHandle: lower(payload.totalNetHandle) ?? run.totalNetHandle,
        totalTaxHandle: lower(payload.totalTaxHandle) ?? run.totalTaxHandle,
      });
      return;
    }
    case "RunCancelled": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
      // undefined = fixture without registry scoping; null = vault not linked to any business yet.
      if (orgId !== undefined && orgId !== run.orgId) return;
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, {
        status: "CANCELLED",
        txHashCancelled: run.txHashCancelled ?? txHash,
      });
      return;
    }
    default:
      return;
  }
}

async function applyInvoiceEvent(
  tx: DbExecutor,
  eventName: string,
  payload: Record<string, unknown>,
  txHash: string,
  orgId?: string | null,
): Promise<void> {
  const invoiceId = lower(payload.invoiceId);
  switch (eventName) {
    case "InvoiceCreated": {
      if (!invoiceId) return;
      const invoice = await invoiceRepo.findInvoiceByOnchainId(tx, invoiceId);
      if (!invoice) return;
      // undefined = fixture without registry scoping; null = vault not linked to any business yet.
      if (orgId !== undefined && orgId !== invoice.orgId) return;
      await invoiceRepo.updateInvoice(tx, invoice.orgId, invoice.id, {
        amountHandle: invoice.amountHandle ?? lower(payload.amountHandle),
        whtHandle: invoice.whtHandle ?? lower(payload.whtHandle),
        netHandle: invoice.netHandle ?? lower(payload.netHandle),
        txHashCreated: invoice.txHashCreated ?? txHash,
      });
      return;
    }
    case "SolvencyCheckRequested": {
      if (!invoiceId) return;
      const invoice = await invoiceRepo.findInvoiceByOnchainId(tx, invoiceId);
      if (!invoice) return;
      if (orgId !== undefined && orgId !== invoice.orgId) return;
      await invoiceRepo.updateInvoice(tx, invoice.orgId, invoice.id, { txHashSolvencyRequested: txHash });
      return;
    }
    case "SolvencyCertified": {
      if (!invoiceId) return;
      const invoice = await invoiceRepo.findInvoiceByOnchainId(tx, invoiceId);
      if (!invoice) return;
      if (orgId !== undefined && orgId !== invoice.orgId) return;
      await invoiceRepo.updateInvoice(tx, invoice.orgId, invoice.id, {
        solvencyPassed: bool(payload.passed),
        txHashSolvencyCertified: txHash,
      });
      return;
    }
    case "InvoicePaid": {
      if (!invoiceId) return;
      const invoice = await invoiceRepo.findInvoiceByOnchainId(tx, invoiceId);
      if (!invoice || invoice.status === "CANCELLED") return;
      // undefined = fixture without registry scoping; null = vault not linked to any business yet.
      if (orgId !== undefined && orgId !== invoice.orgId) return;
      const timestamp = Number(payload.timestamp);
      await invoiceRepo.updateInvoice(tx, invoice.orgId, invoice.id, {
        status: "PAID",
        paidAt:
          Number.isFinite(timestamp) && timestamp > 0
            ? new Date(timestamp * 1000).toISOString()
            : new Date().toISOString(),
        txHashPaid: invoice.txHashPaid ?? txHash,
        netHandle: lower(payload.netHandle) ?? invoice.netHandle,
        whtHandle: lower(payload.whtHandle) ?? invoice.whtHandle,
      });
      return;
    }
    case "InvoiceCancelled": {
      if (!invoiceId) return;
      const invoice = await invoiceRepo.findInvoiceByOnchainId(tx, invoiceId);
      if (!invoice) return;
      // undefined = fixture without registry scoping; null = vault not linked to any business yet.
      if (orgId !== undefined && orgId !== invoice.orgId) return;
      await invoiceRepo.updateInvoice(tx, invoice.orgId, invoice.id, {
        status: "CANCELLED",
        txHashCancelled: invoice.txHashCancelled ?? txHash,
      });
      return;
    }
    default:
      return;
  }
}

/** Applies an indexed event's side effects to workflow tables (exported for tests). */
export async function applyIndexedEvent(
  tx: DbExecutor,
  kind: ContractKind,
  eventName: string,
  payload: Record<string, unknown>,
  txHash: string,
  ctx: ApplyEventContext = {},
): Promise<void> {
  if (kind === "vaults") return applyVaultsEvent(tx, eventName, payload, txHash, ctx);
  if (kind === "payroll") return applyPayrollEvent(tx, eventName, payload, txHash, ctx.orgId);
  return applyInvoiceEvent(tx, eventName, payload, txHash, ctx.orgId);
}

// ---------------------------------------------------------------------------
// Indexer
// ---------------------------------------------------------------------------

export interface CreateIndexerDeps {
  db: Db;
  client: IndexerClient;
  chainId?: number;
  /** Explicit contracts (VeyroVaults in production, fixtures in tests). Registered vaults are added automatically. */
  contracts: IndexerContractConfig[];
  maxBlockRange?: number;
}

function vaultContract(row: vaultsRepo.VaultRegistration): IndexerContractConfig {
  const kind: VaultKind = row.kind;
  return {
    key: `${kind === "payroll" ? "payrollVault" : "invoicePay"}:${row.address}`,
    kind,
    address: row.address,
    startBlock: row.createdBlock,
    abi: [...(kind === "payroll" ? PAYROLL_EVENTS : INVOICE_EVENTS)],
    orgId: row.orgId,
  };
}

export function createIndexer(deps: CreateIndexerDeps) {
  const { db, client, contracts } = deps;
  const chainId = deps.chainId ?? CHAIN_ID;
  // Public BSC Testnet RPCs accept at most 10,000 blocks per eth_getLogs call; larger steps let the
  // indexer catch up quickly after downtime.
  const maxBlockRange = deps.maxBlockRange ?? 9_999;

  async function tick(): Promise<TickResult[]> {
    const results: TickResult[] = [];
    const latest = await client.getBlockNumber();

    // Configured contracts plus every per-business vault registered so far.
    const all = new Map<string, IndexerContractConfig>();
    const seenAddresses = new Set<string>();
    for (const contract of contracts) {
      const key = contract.address.toLowerCase();
      if (seenAddresses.has(key)) continue;
      seenAddresses.add(key);
      all.set(contract.key, contract);
    }
    for (const row of await vaultsRepo.listVaults(db, chainId)) {
      if (seenAddresses.has(row.address)) continue;
      const contract = vaultContract(row);
      all.set(contract.key, contract);
    }

    for (const contract of all.values()) {
      const lastBlock = await getCursor(db, chainId, contract.key);
      const fromBlock = lastBlock === 0 ? contract.startBlock : lastBlock + 1;
      if (latest < fromBlock) continue;
      const toBlock = Math.min(latest, fromBlock + maxBlockRange - 1);
      const logs = await getLogsSplittingGaps(client, contract.address, fromBlock, toBlock);

      let inserted = 0;
      for (const log of logs) {
        let eventName: string;
        let payload: Record<string, unknown>;
        try {
          const decoded = decodeEventLog({
            abi: contract.abi as never,
            data: log.data as Hex,
            topics: log.topics as [Hex, ...Hex[]],
          }) as { eventName?: string; args?: unknown };
          if (!decoded.eventName) continue;
          eventName = decoded.eventName;
          payload = (jsonSafe(decoded.args ?? {}) ?? {}) as Record<string, unknown>;
        } catch {
          // Unknown event signature from this contract — ignore it.
          continue;
        }

        const isNew = await db.transaction(async (tx) => {
          const fresh = await insertIndexedEvent(tx, {
            chainId,
            blockNumber: log.blockNumber,
            txHash: log.txHash,
            logIndex: log.logIndex,
            contractAddress: contract.address,
            eventName,
            payload,
          });
          if (fresh) {
            await applyIndexedEvent(tx, contract.kind, eventName, payload, log.txHash, {
              orgId: contract.orgId,
              chainId,
              blockNumber: log.blockNumber,
            });
          }
          return fresh;
        });
        if (isNew) inserted += 1;
      }

      await setCursor(db, chainId, contract.key, toBlock);
      results.push({ contractKey: contract.key, fromBlock, toBlock, logs: logs.length, inserted });
    }

    return results;
  }

  return { tick };
}

export type Indexer = ReturnType<typeof createIndexer>;

export function startIndexerPolling(
  indexer: Indexer,
  intervalMs: number,
  logger?: LoggerLike,
): { stop(): void; runOnce(): Promise<TickResult[]> } {
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const runOnce = async (): Promise<TickResult[]> => {
    if (running) return [];
    running = true;
    try {
      const results = await indexer.tick();
      const inserted = results.reduce((sum, r) => sum + r.inserted, 0);
      if (inserted > 0) logger?.info({ inserted, results }, "indexer: indexed new events");
      return results;
    } catch (err) {
      logger?.error({ err }, "indexer tick failed");
      return [];
    } finally {
      running = false;
    }
  };

  timer = setInterval(() => {
    void runOnce();
  }, intervalMs);
  timer.unref?.();
  void runOnce();

  return {
    runOnce,
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
