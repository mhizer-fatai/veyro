import {
  BaseError,
  TransactionReceiptNotFoundError,
  createPublicClient,
  decodeEventLog,
  http,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { bscTestnet } from "viem/chains";
import { chainTransport, fallbackRpcUrl } from "./rpc.js";
import { BadRequestError, UpstreamError } from "../errors.js";
import type { VaultKind } from "../repositories/vaults.js";
import { INVOICE_EVENTS, PAYROLL_EVENTS } from "./chain-events.js";

// ---------------------------------------------------------------------------
// What verification returns — the values read from the chain, never from the client
// ---------------------------------------------------------------------------

export interface PayrollRunCreatedEvent {
  totalGrossHandle?: string;
  totalTaxHandle?: string;
  totalNetHandle?: string;
  withinBudgetHandle?: string;
}

export interface PayrollRunExecutedEvent {
  totalNetHandle?: string;
  totalTaxHandle?: string;
  taxEscrowHandle?: string;
  /** Unix seconds from the event. */
  timestamp?: number;
}

export interface InvoiceCreatedEvent {
  amountHandle?: string;
  whtHandle?: string;
  netHandle?: string;
}

export interface InvoicePaidEvent {
  netHandle?: string;
  whtHandle?: string;
  taxEscrowHandle?: string;
  /** Unix seconds from the event. */
  timestamp?: number;
}

/**
 * Checks that a transaction hash really did what the client says it did on a business's
 * vault. The production implementation reads the receipt and decodes the vault's own logs;
 * a hash that is unknown, failed, addressed to another contract or missing the expected
 * event with the expected on-chain id is rejected with a 400.
 */
export interface ChainVerifier {
  verifyPayrollRunCreated(txHash: string, vault: string, runId: string): Promise<PayrollRunCreatedEvent>;
  verifyBudgetCheckRequested(txHash: string, vault: string, runId: string): Promise<{ withinBudgetHandle?: string }>;
  verifyBudgetCertified(txHash: string, vault: string, runId: string, passed: boolean): Promise<void>;
  verifySolvencyCheckRequested(txHash: string, vault: string, kind: VaultKind, id: string): Promise<void>;
  verifySolvencyCertified(txHash: string, vault: string, kind: VaultKind, id: string, passed: boolean): Promise<void>;
  verifyRunExecuted(txHash: string, vault: string, runId: string): Promise<PayrollRunExecutedEvent>;
  verifyRunCancelled(txHash: string, vault: string, runId: string): Promise<void>;
  verifyInvoiceCreated(txHash: string, vault: string, invoiceId: string): Promise<InvoiceCreatedEvent>;
  verifyInvoicePaid(txHash: string, vault: string, invoiceId: string): Promise<InvoicePaidEvent>;
  verifyInvoiceCancelled(txHash: string, vault: string, invoiceId: string): Promise<void>;
}

/** Accepts every hash without looking at the chain. Only for tests and local `CHAIN_VERIFY=false`. */
export function createPermissiveChainVerifier(): ChainVerifier {
  return {
    async verifyPayrollRunCreated() {
      return {};
    },
    async verifyBudgetCheckRequested() {
      return {};
    },
    async verifyBudgetCertified() {},
    async verifySolvencyCheckRequested() {},
    async verifySolvencyCertified() {},
    async verifyRunExecuted() {
      return {};
    },
    async verifyRunCancelled() {},
    async verifyInvoiceCreated() {
      return {};
    },
    async verifyInvoicePaid() {
      return {};
    },
    async verifyInvoiceCancelled() {},
  };
}

// ---------------------------------------------------------------------------
// viem implementation — receipt + decoded logs from the business's vault
// ---------------------------------------------------------------------------

interface DecodedLog {
  eventName: string;
  args: Record<string, unknown>;
}

export function createViemChainVerifier(options: { rpcUrl?: string } = {}): ChainVerifier {
  const client = createPublicClient({
    chain: bscTestnet,
    transport: options.rpcUrl ? http(options.rpcUrl, { timeout: 15_000, retryCount: 1 }) : chainTransport(),
  });
  // The public RPC answers null (no error) for receipts it has pruned, which a fallback transport
  // never sees. When a fallback RPC is configured, receipts missing there are asked for again.
  const backupUrl = options.rpcUrl ? null : fallbackRpcUrl();
  const backup = backupUrl ? createPublicClient({ chain: bscTestnet, transport: http(backupUrl, { timeout: 15_000, retryCount: 1 }) }) : null;
  const MAX_CACHE = 50;
  const receipts = new Map<string, TransactionReceipt>();
  const notFound = (err: unknown) =>
    err instanceof TransactionReceiptNotFoundError || (err instanceof BaseError && err.walk((e) => e instanceof TransactionReceiptNotFoundError) !== null);

  async function receipt(txHash: string): Promise<TransactionReceipt> {
    const key = txHash.toLowerCase();
    const cached = receipts.get(key);
    if (cached) return cached;
    let value: TransactionReceipt | null = null;
    try {
      value = await client.getTransactionReceipt({ hash: key as Hex });
    } catch (err) {
      if (!notFound(err)) throw new UpstreamError("Could not verify the transaction on BNB Smart Chain Testnet. Try again in a moment.");
    }
    if (!value && backup) {
      try {
        value = await backup.getTransactionReceipt({ hash: key as Hex });
      } catch (err) {
        if (!notFound(err)) throw new UpstreamError("Could not verify the transaction on BNB Smart Chain Testnet. Try again in a moment.");
      }
    }
    if (!value) throw new BadRequestError(`Transaction ${txHash} was not found on BNB Smart Chain Testnet`);
    if (receipts.size >= MAX_CACHE) {
      const oldest = receipts.keys().next().value;
      if (oldest) receipts.delete(oldest);
    }
    receipts.set(key, value);
    return value;
  }

  /** Decodes the logs emitted by `vault` in this successful transaction. */
  async function vaultLogs(txHash: string, vault: string, kind: VaultKind): Promise<DecodedLog[]> {
    const r = await receipt(txHash);
    if (r.status !== "success") {
      throw new BadRequestError(`Transaction ${txHash} failed on-chain; nothing changed`);
    }
    const abi = kind === "payroll" ? PAYROLL_EVENTS : INVOICE_EVENTS;
    const target = vault.toLowerCase();
    const out: DecodedLog[] = [];
    for (const log of r.logs) {
      if (!log.address || log.address.toLowerCase() !== target) continue;
      try {
        const decoded = decodeEventLog({
          abi: abi as never,
          data: log.data,
          topics: log.topics as [Hex, ...Hex[]],
        }) as { eventName?: string; args?: unknown };
        if (decoded.eventName) out.push({ eventName: decoded.eventName, args: (decoded.args ?? {}) as Record<string, unknown> });
      } catch {
        // Not one of the vault's events — ignore.
      }
    }
    return out;
  }

  function find(
    logs: DecodedLog[],
    eventName: string,
    idKey: "runId" | "invoiceId",
    id: string,
    txHash: string,
    what: string,
  ): DecodedLog {
    const match = logs.find(
      (log) => log.eventName === eventName && String(log.args[idKey] ?? "").toLowerCase() === id.toLowerCase(),
    );
    if (!match) {
      throw new BadRequestError(`Transaction ${txHash} did not emit ${what} for this record from the business's vault`);
    }
    return match;
  }

  const asHandle = (value: unknown): string | undefined =>
    typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value) ? value.toLowerCase() : undefined;
  const asTimestamp = (value: unknown): number | undefined => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  return {
    async verifyPayrollRunCreated(txHash, vault, runId) {
      const log = find(await vaultLogs(txHash, vault, "payroll"), "RunCreated", "runId", runId, txHash, "RunCreated");
      return {
        totalGrossHandle: asHandle(log.args.totalGrossHandle),
        totalTaxHandle: asHandle(log.args.totalTaxHandle),
        totalNetHandle: asHandle(log.args.totalNetHandle),
        withinBudgetHandle: asHandle(log.args.withinBudgetHandle),
      };
    },

    async verifyBudgetCheckRequested(txHash, vault, runId) {
      const log = find(
        await vaultLogs(txHash, vault, "payroll"),
        "BudgetCheckRequested",
        "runId",
        runId,
        txHash,
        "BudgetCheckRequested",
      );
      return { withinBudgetHandle: asHandle(log.args.withinBudgetHandle) };
    },

    async verifyBudgetCertified(txHash, vault, runId, passed) {
      const log = find(
        await vaultLogs(txHash, vault, "payroll"),
        "BudgetCertified",
        "runId",
        runId,
        txHash,
        "BudgetCertified",
      );
      const actual = log.args.passed === true || log.args.passed === "true";
      if (actual !== passed) {
        throw new BadRequestError(
          `Transaction ${txHash} certified passed=${actual} on-chain, which does not match the submitted answer`,
        );
      }
    },

    async verifySolvencyCheckRequested(txHash, vault, kind, id) {
      find(await vaultLogs(txHash, vault, kind), "SolvencyCheckRequested", kind === "payroll" ? "runId" : "invoiceId", id, txHash, "SolvencyCheckRequested");
    },

    async verifySolvencyCertified(txHash, vault, kind, id, passed) {
      const log = find(await vaultLogs(txHash, vault, kind), "SolvencyCertified", kind === "payroll" ? "runId" : "invoiceId", id, txHash, "SolvencyCertified");
      const actual = log.args.passed === true || log.args.passed === "true";
      if (actual !== passed) {
        throw new BadRequestError(
          `Transaction ${txHash} certified solvency passed=${actual} on-chain, which does not match the submitted answer`,
        );
      }
    },

    async verifyRunExecuted(txHash, vault, runId) {
      const log = find(await vaultLogs(txHash, vault, "payroll"), "RunExecuted", "runId", runId, txHash, "RunExecuted");
      return {
        totalNetHandle: asHandle(log.args.totalNetHandle),
        totalTaxHandle: asHandle(log.args.totalTaxHandle),
        taxEscrowHandle: asHandle(log.args.taxEscrowHandle),
        timestamp: asTimestamp(log.args.timestamp),
      };
    },

    async verifyRunCancelled(txHash, vault, runId) {
      find(await vaultLogs(txHash, vault, "payroll"), "RunCancelled", "runId", runId, txHash, "RunCancelled");
    },

    async verifyInvoiceCreated(txHash, vault, invoiceId) {
      const log = find(
        await vaultLogs(txHash, vault, "invoice"),
        "InvoiceCreated",
        "invoiceId",
        invoiceId,
        txHash,
        "InvoiceCreated",
      );
      return {
        amountHandle: asHandle(log.args.amountHandle),
        whtHandle: asHandle(log.args.whtHandle),
        netHandle: asHandle(log.args.netHandle),
      };
    },

    async verifyInvoicePaid(txHash, vault, invoiceId) {
      const log = find(await vaultLogs(txHash, vault, "invoice"), "InvoicePaid", "invoiceId", invoiceId, txHash, "InvoicePaid");
      return {
        netHandle: asHandle(log.args.netHandle),
        whtHandle: asHandle(log.args.whtHandle),
        taxEscrowHandle: asHandle(log.args.taxEscrowHandle),
        timestamp: asTimestamp(log.args.timestamp),
      };
    },

    async verifyInvoiceCancelled(txHash, vault, invoiceId) {
      find(await vaultLogs(txHash, vault, "invoice"), "InvoiceCancelled", "invoiceId", invoiceId, txHash, "InvoiceCancelled");
    },
  };
}
