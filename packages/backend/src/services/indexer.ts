import {
  createPublicClient,
  decodeEventLog,
  http,
  parseAbi,
  type Hex,
  type PublicClient,
} from "viem";
import { bscTestnet } from "viem/chains";
import type { Db, DbExecutor } from "../db/types.js";
import { env } from "../config/env.js";
import * as payrollRepo from "../repositories/payroll.js";
import * as invoiceRepo from "../repositories/invoices.js";
import * as complianceRepo from "../repositories/compliance.js";
import * as orgsRepo from "../repositories/organizations.js";
import { getCursor, insertIndexedEvent, setCursor } from "../repositories/indexer.js";

// ---------------------------------------------------------------------------
// Event ABIs (mirror packages/contracts/src/*.sol — keep in sync with ABIs)
// ---------------------------------------------------------------------------

export const PAYROLL_EVENTS = parseAbi([
  "event OperatorUpdated(address indexed operator, bool allowed)",
  "event BudgetCapSet(address indexed setter, bytes32 budgetCapHandle, uint64 timestamp)",
  "event VaultFunded(address indexed from, bytes32 amountHandle, uint64 timestamp)",
  "event RunCreated(bytes32 indexed runId, address indexed creator, uint256 indexed payslipCount, string label, bytes32 totalGrossHandle, bytes32 totalTaxHandle, bytes32 totalNetHandle, bytes32 withinBudgetHandle, uint64 timestamp)",
  "event BudgetCheckRequested(bytes32 indexed runId, bytes32 withinBudgetHandle, uint64 timestamp)",
  "event BudgetCertified(bytes32 indexed runId, bool passed, uint64 timestamp)",
  "event RunExecuted(bytes32 indexed runId, uint256 indexed payslipCount, bytes32 totalNetHandle, bytes32 totalTaxHandle, bytes32 taxEscrowHandle, uint64 timestamp)",
  "event RunCancelled(bytes32 indexed runId, uint64 timestamp)",
  "event AuditorUpdated(address indexed auditor, bool approved, uint64 timestamp)",
  "event AuditorAccessGranted(bytes32 indexed runId, address indexed auditor, uint64 timestamp)",
  "event DisclosureGranted(bytes32 indexed grantId, bytes32 indexed runId, address indexed grantor, uint256 payslipIndex, address viewer, uint64 expiresAt, uint64 timestamp)",
  "event DisclosureRevoked(bytes32 indexed grantId, uint64 timestamp)",
]);

export const INVOICE_EVENTS = parseAbi([
  "event OperatorUpdated(address indexed operator, bool allowed)",
  "event AuditorUpdated(address indexed auditor, bool approved, uint64 timestamp)",
  "event InvoiceCreated(bytes32 indexed invoiceId, bytes32 indexed referenceHash, address indexed vendor, uint16 whtBps, bytes32 amountHandle, bytes32 whtHandle, bytes32 netHandle, uint64 timestamp)",
  "event InvoicePaid(bytes32 indexed invoiceId, address indexed vendor, bytes32 netHandle, bytes32 whtHandle, bytes32 taxEscrowHandle, uint64 timestamp)",
  "event InvoiceCancelled(bytes32 indexed invoiceId, uint64 timestamp)",
  "event BatchSettled(uint256 indexed count, uint64 timestamp)",
  "event AuditorAccessGranted(bytes32 indexed invoiceId, address indexed auditor, uint64 timestamp)",
  "event DisclosureGranted(bytes32 indexed grantId, bytes32 indexed invoiceId, address indexed grantor, address viewer, uint64 expiresAt, uint64 timestamp)",
  "event DisclosureRevoked(bytes32 indexed grantId, uint64 timestamp)",
]);

export const COMPLIANCE_EVENTS = parseAbi([
  "event AuditorUpdated(address indexed entity, address indexed auditor, bool approved, uint64 timestamp)",
]);

export type ContractKind = "payroll" | "invoice" | "compliance";

export interface IndexerContractConfig {
  key: string;
  kind: ContractKind;
  address: string;
  startBlock: number;
  abi: readonly unknown[];
}

export interface IndexerLog {
  blockNumber: number;
  txHash: string;
  logIndex: number;
  topics: string[];
  data: string;
  address: string;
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

export function createViemIndexerClient(rpcUrl: string = env.BSC_TESTNET_RPC_URL): IndexerClient {
  const client: PublicClient = createPublicClient({ chain: bscTestnet, transport: http(rpcUrl) });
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
 * Builds the contract list for BSC Testnet (97) from env + deployment manifest defaults.
 * When INDEXER_START_BLOCK is 0 the known deployment blocks from deployments/97.json are used.
 */
export function buildDefaultIndexerContracts(): IndexerContractConfig[] {
  const override = env.INDEXER_START_BLOCK > 0 ? env.INDEXER_START_BLOCK : null;
  const contracts: IndexerContractConfig[] = [
    {
      key: "payrollVault",
      kind: "payroll",
      address: env.PAYROLL_VAULT_ADDRESS,
      startBlock: override ?? 150225596,
      abi: [...PAYROLL_EVENTS],
    },
    {
      key: "invoicePay",
      kind: "invoice",
      address: env.INVOICE_PAY_ADDRESS,
      startBlock: override ?? 150225605,
      abi: [...INVOICE_EVENTS],
    },
    {
      key: "complianceACL",
      kind: "compliance",
      address: env.COMPLIANCE_ACL_ADDRESS,
      startBlock: override ?? 150225585,
      abi: [...COMPLIANCE_EVENTS],
    },
  ];
  return contracts.filter((c) => /^0x[0-9a-fA-F]{40}$/.test(c.address));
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

// ---------------------------------------------------------------------------
// Event → workflow side effects
// ---------------------------------------------------------------------------

async function applyPayrollEvent(
  tx: DbExecutor,
  eventName: string,
  payload: Record<string, unknown>,
  txHash: string,
): Promise<void> {
  const runId = lower(payload.runId);
  switch (eventName) {
    case "RunCreated": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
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
      const passed = bool(payload.passed);
      const terminal = run.status === "EXECUTED" || run.status === "CANCELLED";
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, {
        budgetPassed: passed,
        txHashBudgetCertified: run.txHashBudgetCertified ?? txHash,
        status: passed && !terminal ? "CERTIFIED" : run.status,
      });
      return;
    }
    case "RunExecuted": {
      if (!runId) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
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
      await payrollRepo.updatePayrollRun(tx, run.orgId, run.id, {
        status: "CANCELLED",
        txHashCancelled: run.txHashCancelled ?? txHash,
      });
      return;
    }
    case "AuditorAccessGranted": {
      if (!runId) return;
      const auditor = lower(payload.auditor);
      if (!auditor) return;
      const run = await payrollRepo.findPayrollRunByOnchainId(tx, runId);
      if (!run) return;
      await complianceRepo.upsertAuditorAccessGrant(tx, {
        orgId: run.orgId,
        entityType: "PAYROLL_RUN",
        entityId: run.id,
        auditorWallet: auditor,
        txHash,
      });
      return;
    }
    case "DisclosureGranted": {
      const grantId = lower(payload.grantId);
      if (!grantId) return;
      await complianceRepo.updateDisclosureFromChain(tx, grantId, { txHashGranted: txHash });
      return;
    }
    case "DisclosureRevoked": {
      const grantId = lower(payload.grantId);
      if (!grantId) return;
      await complianceRepo.updateDisclosureFromChain(tx, grantId, {
        revokedAt: new Date(),
        txHashRevoked: txHash,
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
): Promise<void> {
  const invoiceId = lower(payload.invoiceId);
  switch (eventName) {
    case "InvoiceCreated": {
      if (!invoiceId) return;
      const invoice = await invoiceRepo.findInvoiceByOnchainId(tx, invoiceId);
      if (!invoice) return;
      await invoiceRepo.updateInvoice(tx, invoice.orgId, invoice.id, {
        amountHandle: invoice.amountHandle ?? lower(payload.amountHandle),
        whtHandle: invoice.whtHandle ?? lower(payload.whtHandle),
        netHandle: invoice.netHandle ?? lower(payload.netHandle),
        txHashCreated: invoice.txHashCreated ?? txHash,
      });
      return;
    }
    case "InvoicePaid": {
      if (!invoiceId) return;
      const invoice = await invoiceRepo.findInvoiceByOnchainId(tx, invoiceId);
      if (!invoice || invoice.status === "CANCELLED") return;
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
      await invoiceRepo.updateInvoice(tx, invoice.orgId, invoice.id, {
        status: "CANCELLED",
        txHashCancelled: invoice.txHashCancelled ?? txHash,
      });
      return;
    }
    case "AuditorAccessGranted": {
      if (!invoiceId) return;
      const auditor = lower(payload.auditor);
      if (!auditor) return;
      const invoice = await invoiceRepo.findInvoiceByOnchainId(tx, invoiceId);
      if (!invoice) return;
      await complianceRepo.upsertAuditorAccessGrant(tx, {
        orgId: invoice.orgId,
        entityType: "INVOICE",
        entityId: invoice.id,
        auditorWallet: auditor,
        txHash,
      });
      return;
    }
    case "DisclosureGranted": {
      const grantId = lower(payload.grantId);
      if (!grantId) return;
      await complianceRepo.updateDisclosureFromChain(tx, grantId, { txHashGranted: txHash });
      return;
    }
    case "DisclosureRevoked": {
      const grantId = lower(payload.grantId);
      if (!grantId) return;
      await complianceRepo.updateDisclosureFromChain(tx, grantId, {
        revokedAt: new Date(),
        txHashRevoked: txHash,
      });
      return;
    }
    default:
      return;
  }
}

async function applyComplianceEvent(
  tx: DbExecutor,
  eventName: string,
  payload: Record<string, unknown>,
  txHash: string,
): Promise<void> {
  if (eventName !== "AuditorUpdated") return;
  const entity = lower(payload.entity);
  const auditor = lower(payload.auditor);
  if (!entity || !auditor) return;
  const org = await orgsRepo.findOrganizationByContractAddress(tx, entity);
  if (!org) return;
  await complianceRepo.upsertAuditor(tx, {
    orgId: org.id,
    auditorWallet: auditor,
    approved: bool(payload.approved),
    txHashSet: txHash,
  });
}

/** Applies an indexed event's side effects to workflow tables (exported for tests). */
export async function applyIndexedEvent(
  tx: DbExecutor,
  kind: ContractKind,
  eventName: string,
  payload: Record<string, unknown>,
  txHash: string,
): Promise<void> {
  if (kind === "payroll") return applyPayrollEvent(tx, eventName, payload, txHash);
  if (kind === "invoice") return applyInvoiceEvent(tx, eventName, payload, txHash);
  return applyComplianceEvent(tx, eventName, payload, txHash);
}

// ---------------------------------------------------------------------------
// Indexer
// ---------------------------------------------------------------------------

export interface CreateIndexerDeps {
  db: Db;
  client: IndexerClient;
  chainId?: number;
  contracts: IndexerContractConfig[];
  maxBlockRange?: number;
}

export function createIndexer(deps: CreateIndexerDeps) {
  const { db, client, contracts } = deps;
  const chainId = deps.chainId ?? env.CHAIN_ID;
  const maxBlockRange = deps.maxBlockRange ?? 2000;

  async function tick(): Promise<TickResult[]> {
    const results: TickResult[] = [];
    const latest = await client.getBlockNumber();

    for (const contract of contracts) {
      const lastBlock = await getCursor(db, chainId, contract.key);
      const fromBlock = lastBlock === 0 ? contract.startBlock : lastBlock + 1;
      if (latest < fromBlock) continue;
      const toBlock = Math.min(latest, fromBlock + maxBlockRange - 1);
      const logs = await client.getLogs({ address: contract.address, fromBlock, toBlock });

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
            await applyIndexedEvent(tx, contract.kind, eventName, payload, log.txHash);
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
