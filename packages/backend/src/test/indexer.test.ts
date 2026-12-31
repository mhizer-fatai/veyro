import { afterEach, describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, getAddress } from "viem";
import { createHarness, type Harness } from "./harness.js";
import { invoiceBody, payrollRunBody, setupOrg } from "./flows.js";
import {
  INVOICE_EVENTS,
  PAYROLL_EVENTS,
  VEYRO_VAULTS_EVENTS,
  createIndexer,
  startIndexerPolling,
  type IndexerClient,
  type IndexerContractConfig,
  type IndexerLog,
  type LoggerLike,
} from "../services/indexer.js";

const harnesses: Harness[] = [];
async function newHarness(): Promise<Harness> {
  const h = await createHarness();
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

// Deterministic contract addresses that never collide with the Anvil test wallets.
const VAULT = `0x${"a1".repeat(20)}`;
const INVOICE_PAY = `0x${"b2".repeat(20)}`;
const CHAIN_ID = 97;

interface AbiEventInput {
  name: string;
  type: string;
  indexed?: boolean;
}

function eventInputs(abi: readonly unknown[], eventName: string): AbiEventInput[] {
  const item = (abi as Array<{ type: string; name?: string; inputs?: AbiEventInput[] }>).find(
    (entry) => entry.type === "event" && entry.name === eventName,
  );
  if (!item?.inputs) throw new Error(`event ${eventName} not found in ABI`);
  return item.inputs;
}

interface LogMeta {
  address: string;
  blockNumber: number;
  txHash: string;
  logIndex?: number;
}

function encodeLog(
  abi: readonly unknown[],
  eventName: string,
  args: Record<string, unknown>,
  meta: LogMeta,
): IndexerLog {
  const inputs = eventInputs(abi, eventName);
  const indexedArgs: Record<string, unknown> = {};
  const nonIndexed: Array<{ name: string; type: string }> = [];
  const nonIndexedValues: unknown[] = [];
  for (const input of inputs) {
    if (input.indexed) {
      indexedArgs[input.name] = args[input.name];
    } else {
      nonIndexed.push({ name: input.name, type: input.type });
      nonIndexedValues.push(args[input.name]);
    }
  }
  const topics = encodeEventTopics({ abi, eventName, args: indexedArgs } as never) as unknown as string[];
  const data =
    nonIndexed.length > 0 ? encodeAbiParameters(nonIndexed as never, nonIndexedValues as never) : "0x";
  return {
    blockNumber: meta.blockNumber,
    txHash: meta.txHash,
    logIndex: meta.logIndex ?? 0,
    topics,
    data,
    address: meta.address,
  };
}

class FakeIndexerClient implements IndexerClient {
  latest = 0;
  readonly calls: Array<{ address: string; fromBlock: number; toBlock: number }> = [];
  readonly failBlockNumber = { active: false };
  /** Blocks whose history the RPC has pruned: any range covering one of them fails like publicnode does. */
  readonly prunedBlocks = new Set<number>();
  private readonly logs = new Map<string, IndexerLog[]>();

  pushLog(address: string, log: IndexerLog): void {
    const key = address.toLowerCase();
    const list = this.logs.get(key) ?? [];
    list.push(log);
    list.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
    this.logs.set(key, list);
  }

  async getBlockNumber(): Promise<number> {
    if (this.failBlockNumber.active) throw new Error("rpc down");
    return this.latest;
  }

  async getLogs(params: { address: string; fromBlock: number; toBlock: number }): Promise<IndexerLog[]> {
    this.calls.push(params);
    for (const block of this.prunedBlocks) {
      if (block >= params.fromBlock && block <= params.toBlock) {
        throw new Error("RPC Request failed.\n\nDetails: pruned history unavailable\nVersion: viem@2.0.0");
      }
    }
    return (this.logs.get(params.address.toLowerCase()) ?? []).filter(
      (log) => log.blockNumber >= params.fromBlock && log.blockNumber <= params.toBlock,
    );
  }
}

function payrollContract(startBlock = 100): IndexerContractConfig {
  return { key: "payrollVault", kind: "payroll", address: VAULT, startBlock, abi: [...PAYROLL_EVENTS] };
}

function invoiceContract(startBlock = 100): IndexerContractConfig {
  return { key: "invoicePay", kind: "invoice", address: INVOICE_PAY, startBlock, abi: [...INVOICE_EVENTS] };
}

async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor: condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("event indexer projection", () => {
  it("decodes payroll and invoice logs into workflow state, stores indexed_events, and moves cursors", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const linked = await h.patch(`/api/v1/orgs/${orgId}`, fx.owner.token, {
      payrollVaultAddress: VAULT,
      invoicePayAddress: INVOICE_PAY,
    });
    expect(linked.status).toBe(200);

    const makeRun = async (onchainRunId: string, label: string) => {
      const res = await h.post(
        `/api/v1/orgs/${orgId}/payroll-runs`,
        fx.owner.token,
        payrollRunBody(h, fx, { onchainRunId, label }),
      );
      expect(res.status).toBe(201);
      return res.body.run as { id: string; onchainRunId: string };
    };
    const runA = await makeRun(h.nextHex(), "Indexed run A");
    const runB = await makeRun(h.nextHex(), "Indexed run B");
    const runC = await makeRun(h.nextHex(), "Indexed run C");

    const makeInvoice = async (invoiceNumber: string) => {
      const res = await h.post(
        `/api/v1/orgs/${orgId}/invoices`,
        fx.owner.token,
        invoiceBody(h, fx, {
          invoiceNumber,
          poNumber: undefined,
          dueDate: undefined,
          whtBps: undefined,
          amountHandle: undefined,
          whtHandle: undefined,
          netHandle: undefined,
        }),
      );
      expect(res.status).toBe(201);
      return res.body.invoice as { id: string; onchainInvoiceId: string; referenceHash: string };
    };
    const invA = await makeInvoice("INV-IDX-A");
    const invB = await makeInvoice("INV-IDX-B");

    const client = new FakeIndexerClient();
    client.latest = 120;

    const txRunCreated = h.nextHex();
    const txBudgetRequested = h.nextHex();
    const txCertified = h.nextHex();
    const txExecuted = h.nextHex();
    const txCancelled = h.nextHex();
    const txInvCreated = h.nextHex();
    const txInvPaid = h.nextHex();
    const txInvCancelled = h.nextHex();

    const totalGross = h.nextHex();
    const totalTax = h.nextHex();
    const totalNet = h.nextHex();
    const withinBudget = h.nextHex();
    const budgetHandle = h.nextHex();
    const execNet = h.nextHex();
    const execTax = h.nextHex();
    const execEscrow = h.nextHex();
    const invAmount = h.nextHex();
    const invWht = h.nextHex();
    const invNet = h.nextHex();
    const paidNet = h.nextHex();
    const paidWht = h.nextHex();
    const paidEscrow = h.nextHex();

    const TS = {
      runCreated: 1_760_000_100,
      budgetRequested: 1_760_000_150,
      certified: 1_760_000_200,
      executed: 1_760_000_300,
      cancelled: 1_760_000_350,
      invCreated: 1_760_000_700,
      invPaid: 1_760_000_800,
      invCancelled: 1_760_000_900,
    };

    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCreated",
        {
          runId: runA.onchainRunId,
          creator: fx.owner.address,
          payslipCount: 1n,
          label: "Indexed run A",
          totalGrossHandle: totalGross,
          totalTaxHandle: totalTax,
          totalNetHandle: totalNet,
          withinBudgetHandle: withinBudget,
          timestamp: TS.runCreated,
        },
        { address: VAULT, blockNumber: 105, txHash: txRunCreated, logIndex: 0 },
      ),
    );
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "BudgetCheckRequested",
        { runId: runA.onchainRunId, withinBudgetHandle: budgetHandle, timestamp: TS.budgetRequested },
        { address: VAULT, blockNumber: 106, txHash: txBudgetRequested, logIndex: 0 },
      ),
    );
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "BudgetCertified",
        { runId: runB.onchainRunId, passed: true, timestamp: TS.certified },
        { address: VAULT, blockNumber: 107, txHash: txCertified, logIndex: 0 },
      ),
    );
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunExecuted",
        {
          runId: runB.onchainRunId,
          payslipCount: 1n,
          totalNetHandle: execNet,
          totalTaxHandle: execTax,
          taxEscrowHandle: execEscrow,
          timestamp: TS.executed,
        },
        { address: VAULT, blockNumber: 108, txHash: txExecuted, logIndex: 0 },
      ),
    );
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCancelled",
        { runId: runC.onchainRunId, timestamp: TS.cancelled },
        { address: VAULT, blockNumber: 108, txHash: txCancelled, logIndex: 1 },
      ),
    );
    // A log from an unknown event signature must be ignored without failing the tick.
    client.pushLog(VAULT, {
      blockNumber: 109,
      txHash: h.nextHex(),
      logIndex: 0,
      topics: [`0x${"de".repeat(32)}`],
      data: "0x",
      address: VAULT,
    });

    client.pushLog(
      INVOICE_PAY,
      encodeLog(
        INVOICE_EVENTS,
        "InvoiceCreated",
        {
          invoiceId: invA.onchainInvoiceId,
          referenceHash: invA.referenceHash,
          vendor: fx.vendor.address,
          whtBps: 500,
          amountHandle: invAmount,
          whtHandle: invWht,
          netHandle: invNet,
          timestamp: TS.invCreated,
        },
        { address: INVOICE_PAY, blockNumber: 111, txHash: txInvCreated, logIndex: 0 },
      ),
    );
    client.pushLog(
      INVOICE_PAY,
      encodeLog(
        INVOICE_EVENTS,
        "InvoicePaid",
        {
          invoiceId: invA.onchainInvoiceId,
          vendor: fx.vendor.address,
          netHandle: paidNet,
          whtHandle: paidWht,
          taxEscrowHandle: paidEscrow,
          timestamp: TS.invPaid,
        },
        { address: INVOICE_PAY, blockNumber: 112, txHash: txInvPaid, logIndex: 0 },
      ),
    );
    client.pushLog(
      INVOICE_PAY,
      encodeLog(
        INVOICE_EVENTS,
        "InvoiceCancelled",
        { invoiceId: invB.onchainInvoiceId, timestamp: TS.invCancelled },
        { address: INVOICE_PAY, blockNumber: 113, txHash: txInvCancelled, logIndex: 0 },
      ),
    );

    const indexer = createIndexer({ db: h.db, client, contracts: [payrollContract(100), invoiceContract(100)] });
    const results = await indexer.tick();
    expect(results).toEqual([
      { contractKey: "payrollVault", fromBlock: 100, toBlock: 120, logs: 6, inserted: 5 },
      { contractKey: "invoicePay", fromBlock: 100, toBlock: 120, logs: 3, inserted: 3 },
    ]);
    expect(client.calls).toEqual([
      { address: VAULT, fromBlock: 100, toBlock: 120 },
      { address: INVOICE_PAY, fromBlock: 100, toBlock: 120 },
    ]);

    // indexed_events + cursor persistence
    const events = await h.db.query<{
      event_name: string;
      contract_address: string;
      payload: Record<string, unknown>;
    }>("SELECT event_name, contract_address, payload FROM indexed_events ORDER BY block_number, log_index");
    expect(events.rows).toHaveLength(8);
    const runCreatedRow = events.rows.find((r) => r.event_name === "RunCreated")!;
    expect(runCreatedRow.contract_address).toBe(VAULT);
    expect(runCreatedRow.payload).toMatchObject({
      runId: runA.onchainRunId,
      creator: getAddress(fx.owner.address),
      payslipCount: "1",
      label: "Indexed run A",
      totalGrossHandle: totalGross,
      timestamp: String(TS.runCreated),
    });

    const cursors = await h.db.query<{ contract_key: string; last_block: number | string }>(
      "SELECT contract_key, last_block FROM indexer_cursor WHERE chain_id = $1 ORDER BY contract_key",
      [CHAIN_ID],
    );
    expect(cursors.rows.map((r) => [r.contract_key, Number(r.last_block)])).toEqual([
      ["invoicePay", 120],
      ["payrollVault", 120],
    ]);

    // Payroll projections
    const getRun = async (runId: string) =>
      (await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${runId}`, fx.owner.token)).body.run;
    expect(await getRun(runA.id)).toMatchObject({
      status: "DRAFT",
      totalGrossHandle: totalGross,
      totalTaxHandle: totalTax,
      totalNetHandle: totalNet,
      withinBudgetHandle: withinBudget,
      txHashCreated: txRunCreated,
      txHashBudgetRequested: txBudgetRequested,
    });
    expect(await getRun(runB.id)).toMatchObject({
      status: "EXECUTED",
      budgetPassed: true,
      txHashBudgetCertified: txCertified,
      txHashExecuted: txExecuted,
      taxEscrowHandle: execEscrow,
      totalNetHandle: execNet,
      totalTaxHandle: execTax,
      executedAt: new Date(TS.executed * 1000).toISOString(),
    });
    expect(await getRun(runC.id)).toMatchObject({ status: "CANCELLED", txHashCancelled: txCancelled });

    // Invoice projections
    const getInvoice = async (invoiceId: string) =>
      (await h.get(`/api/v1/orgs/${orgId}/invoices/${invoiceId}`, fx.owner.token)).body.invoice;
    // InvoiceCreated fills the null handles; InvoicePaid then overrides net/wht with the settled values.
    expect(await getInvoice(invA.id)).toMatchObject({
      status: "PAID",
      amountHandle: invAmount,
      whtHandle: paidWht,
      netHandle: paidNet,
      txHashCreated: txInvCreated,
      txHashPaid: txInvPaid,
      paidAt: new Date(TS.invPaid * 1000).toISOString(),
    });
    expect(await getInvoice(invB.id)).toMatchObject({ status: "CANCELLED", txHashCancelled: txInvCancelled });
  });
});

describe("indexer idempotency, ranges and polling", () => {
  it("does not re-apply side effects when a block range is replayed, and indexes new blocks incrementally", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const onchainRunId = h.nextHex();
    const run = (
      await h.post(
        `/api/v1/orgs/${orgId}/payroll-runs`,
        fx.owner.token,
        payrollRunBody(h, fx, { onchainRunId, label: "Idempotent run" }),
      )
    ).body.run;

    const client = new FakeIndexerClient();
    client.latest = 100;
    const txCreated = h.nextHex();
    const totalGross = h.nextHex();
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCreated",
        {
          runId: onchainRunId,
          creator: fx.owner.address,
          payslipCount: 1n,
          label: "Idempotent run",
          totalGrossHandle: totalGross,
          totalTaxHandle: h.nextHex(),
          totalNetHandle: h.nextHex(),
          withinBudgetHandle: h.nextHex(),
          timestamp: 1_760_000_100,
        },
        { address: VAULT, blockNumber: 100, txHash: txCreated, logIndex: 0 },
      ),
    );

    const indexer = createIndexer({ db: h.db, client, contracts: [payrollContract(100)] });
    const first = await indexer.tick();
    expect(first).toEqual([{ contractKey: "payrollVault", fromBlock: 100, toBlock: 100, logs: 1, inserted: 1 }]);
    const getRun = async () =>
      (await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}`, fx.owner.token)).body.run;
    expect(await getRun()).toMatchObject({ totalGrossHandle: totalGross, txHashCreated: txCreated });

    // Nothing new on chain: no getLogs call at all.
    expect(await indexer.tick()).toEqual([]);
    expect(client.calls).toHaveLength(1);

    // Simulate a crash after side effects but before the cursor advanced: rewind the cursor,
    // clear projected columns, and re-scan. The log is re-read but NOT re-applied.
    await h.db.query("UPDATE indexer_cursor SET last_block = 99 WHERE contract_key = 'payrollVault'");
    await h.db.query("UPDATE payroll_runs SET total_gross_handle = NULL, tx_hash_created = NULL WHERE id = $1", [run.id]);

    const replay = await indexer.tick();
    expect(replay).toEqual([{ contractKey: "payrollVault", fromBlock: 100, toBlock: 100, logs: 1, inserted: 0 }]);
    expect((await h.db.query("SELECT 1 FROM indexed_events")).rows).toHaveLength(1);
    expect(await getRun()).toMatchObject({ totalGrossHandle: null, txHashCreated: null });

    // A new block with a cancellation log is picked up starting at cursor + 1.
    const txCancel = h.nextHex();
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCancelled",
        { runId: onchainRunId, timestamp: 1_760_000_200 },
        { address: VAULT, blockNumber: 101, txHash: txCancel, logIndex: 0 },
      ),
    );
    client.latest = 101;
    const next = await indexer.tick();
    expect(next).toEqual([{ contractKey: "payrollVault", fromBlock: 101, toBlock: 101, logs: 1, inserted: 1 }]);
    expect(await getRun()).toMatchObject({ status: "CANCELLED", txHashCancelled: txCancel });
    expect((await h.db.query("SELECT 1 FROM indexed_events")).rows).toHaveLength(2);

    const cursor = await h.db.query<{ last_block: number | string }>(
      "SELECT last_block FROM indexer_cursor WHERE contract_key = 'payrollVault' AND chain_id = $1",
      [CHAIN_ID],
    );
    expect(Number(cursor.rows[0]!.last_block)).toBe(101);
  });

  it("walks block ranges in bounded chunks, skips contracts that have not started, and tolerates unknown logs", async () => {
    const h = await newHarness();
    const client = new FakeIndexerClient();
    client.latest = 125;

    // Valid log for an unknown run id → indexed, no workflow side effect, no error.
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCreated",
        {
          runId: h.nextHex(),
          creator: `0x${"11".repeat(20)}`,
          payslipCount: 1n,
          label: "Unknown run",
          totalGrossHandle: h.nextHex(),
          totalTaxHandle: h.nextHex(),
          totalNetHandle: h.nextHex(),
          withinBudgetHandle: h.nextHex(),
          timestamp: 1_760_000_100,
        },
        { address: VAULT, blockNumber: 105, txHash: h.nextHex(), logIndex: 0 },
      ),
    );
    // Undecodable log in the second chunk → skipped (not indexed).
    client.pushLog(VAULT, {
      blockNumber: 115,
      txHash: h.nextHex(),
      logIndex: 0,
      topics: [`0x${"de".repeat(32)}`],
      data: "0x",
      address: VAULT,
    });

    // invoicePay starts at 200 — it must be skipped entirely until the chain reaches it.
    const indexer = createIndexer({
      db: h.db,
      client,
      contracts: [payrollContract(100), invoiceContract(200)],
      maxBlockRange: 10,
    });

    expect(await indexer.tick()).toEqual([
      { contractKey: "payrollVault", fromBlock: 100, toBlock: 109, logs: 1, inserted: 1 },
    ]);
    expect(await indexer.tick()).toEqual([
      { contractKey: "payrollVault", fromBlock: 110, toBlock: 119, logs: 1, inserted: 0 },
    ]);
    expect(await indexer.tick()).toEqual([
      { contractKey: "payrollVault", fromBlock: 120, toBlock: 125, logs: 0, inserted: 0 },
    ]);
    expect(await indexer.tick()).toEqual([]);
    expect(client.calls.every((call) => call.address === VAULT)).toBe(true);
    expect((await h.db.query("SELECT 1 FROM indexed_events")).rows).toHaveLength(1);
    const cursors = await h.db.query<{ contract_key: string }>("SELECT contract_key FROM indexer_cursor");
    expect(cursors.rows.map((r) => r.contract_key)).toEqual(["payrollVault"]);
  });

  it("starts polling on an interval, logs new events, and survives RPC failures", async () => {
    const h = await newHarness();
    const client = new FakeIndexerClient();
    client.latest = 50;
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCreated",
        {
          runId: h.nextHex(),
          creator: `0x${"22".repeat(20)}`,
          payslipCount: 1n,
          label: "Polled run",
          totalGrossHandle: h.nextHex(),
          totalTaxHandle: h.nextHex(),
          totalNetHandle: h.nextHex(),
          withinBudgetHandle: h.nextHex(),
          timestamp: 1_760_000_100,
        },
        { address: VAULT, blockNumber: 50, txHash: h.nextHex(), logIndex: 0 },
      ),
    );

    const infoCalls: Array<{ obj: Record<string, unknown>; msg?: string }> = [];
    const errorCalls: Array<{ obj: Record<string, unknown>; msg?: string }> = [];
    const logger: LoggerLike = {
      info: (obj, msg) => infoCalls.push({ obj: obj as Record<string, unknown>, msg }),
      error: (obj, msg) => errorCalls.push({ obj: obj as Record<string, unknown>, msg }),
    };
    const indexer = createIndexer({ db: h.db, client, contracts: [payrollContract(50)] });
    const poller = startIndexerPolling(indexer, 10, logger);
    try {
      await waitFor(() => infoCalls.length > 0);
      expect(infoCalls[0]!.msg).toBe("indexer: indexed new events");
      expect(infoCalls[0]!.obj.inserted).toBe(1);

      client.failBlockNumber.active = true;
      expect(await poller.runOnce()).toEqual([]);
      await waitFor(() => errorCalls.length > 0);
      expect(errorCalls[0]!.msg).toBe("indexer tick failed");
    } finally {
      client.failBlockNumber.active = false;
      poller.stop();
    }
  });
});

describe("per-business vault discovery via VeyroVaults", () => {
  it("registers a business's vaults from BusinessVaultsCreated, updates the org, then indexes each vault", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // The run exists in the records before its vault is known to the indexer.
    const createRes = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs`,
      fx.owner.token,
      payrollRunBody(h, fx, {
        label: "Registry run",
        totalGrossHandle: undefined,
        totalTaxHandle: undefined,
        totalNetHandle: undefined,
        withinBudgetHandle: undefined,
      }),
    );
    expect(createRes.status).toBe(201);
    const run = createRes.body.run;

    const REGISTRY = `0x${"c3".repeat(20)}`;
    const PAYROLL_VAULT = `0x${"d4".repeat(20)}`;
    const BILLS_VAULT = `0x${"e5".repeat(20)}`;
    const client = new FakeIndexerClient();
    client.latest = 500;
    client.pushLog(
      REGISTRY,
      encodeLog(
        VEYRO_VAULTS_EVENTS,
        "BusinessVaultsCreated",
        { owner: fx.owner.address, payrollVault: PAYROLL_VAULT, invoicePay: BILLS_VAULT, timestamp: 1_760_000_000 },
        { address: REGISTRY, blockNumber: 300, txHash: h.nextHex(), logIndex: 0 },
      ),
    );

    const registryContract: IndexerContractConfig = {
      key: "veyroVaults",
      kind: "vaults",
      address: REGISTRY,
      startBlock: 300,
      abi: [...VEYRO_VAULTS_EVENTS],
    };
    const indexer = createIndexer({ db: h.db, client, contracts: [registryContract] });

    // Tick 1: only VeyroVaults is watched; its event fills the registry and syncs the org.
    expect(await indexer.tick()).toEqual([
      { contractKey: "veyroVaults", fromBlock: 300, toBlock: 500, logs: 1, inserted: 1 },
    ]);
    const org = (await h.get(`/api/v1/orgs/${orgId}`, fx.owner.token)).body.organization;
    expect(org).toMatchObject({ payrollVaultAddress: PAYROLL_VAULT, invoicePayAddress: BILLS_VAULT });
    const rows = await h.db.query<{ address: string; kind: string; org_id: string; owner_address: string; created_block: string | number; created_tx: string }>(
      "SELECT address, kind, org_id, owner_address, created_block, created_tx FROM vault_registry WHERE chain_id = 97 ORDER BY kind",
    );
    expect(rows.rows.map((r) => [r.kind, r.address, r.org_id, r.owner_address, Number(r.created_block)])).toEqual([
      ["invoice", BILLS_VAULT, orgId, fx.owner.address.toLowerCase(), 300],
      ["payroll", PAYROLL_VAULT, orgId, fx.owner.address.toLowerCase(), 300],
    ]);

    // Now the payroll vault itself emits RunCreated. Tick 2 discovers both vaults and indexes them.
    const txCreated = h.nextHex();
    const totals = { totalGrossHandle: h.nextHex(), totalTaxHandle: h.nextHex(), totalNetHandle: h.nextHex(), withinBudgetHandle: h.nextHex() };
    client.pushLog(
      PAYROLL_VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCreated",
        { runId: run.onchainRunId, creator: fx.owner.address, payslipCount: 1n, label: "Registry run", ...totals, timestamp: 1_760_000_100 },
        { address: PAYROLL_VAULT, blockNumber: 400, txHash: txCreated, logIndex: 0 },
      ),
    );
    const second = await indexer.tick();
    expect(second).toEqual(
      expect.arrayContaining([
        { contractKey: `payrollVault:${PAYROLL_VAULT}`, fromBlock: 300, toBlock: 500, logs: 1, inserted: 1 },
        { contractKey: `invoicePay:${BILLS_VAULT}`, fromBlock: 300, toBlock: 500, logs: 0, inserted: 0 },
      ]),
    );
    expect(second).toHaveLength(2); // VeyroVaults is already at the tip

    const updated = (await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}`, fx.owner.token)).body.run;
    expect(updated).toMatchObject({ ...totals, txHashCreated: txCreated });

    // Cursors are kept per vault, so the next tick does not re-read them at the tip.
    const cursors = await h.db.query<{ contract_key: string; last_block: string | number }>(
      "SELECT contract_key, last_block FROM indexer_cursor WHERE chain_id = 97 ORDER BY contract_key",
    );
    expect(cursors.rows.map((r) => [r.contract_key, Number(r.last_block)])).toEqual([
      [`invoicePay:${BILLS_VAULT}`, 500],
      [`payrollVault:${PAYROLL_VAULT}`, 500],
      ["veyroVaults", 500],
    ]);
  });

  it("ignores a vault's event when it belongs to a different business than the run", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const run = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx))).body.run;

    const OTHER_OWNER = getAddress(`0x${"77".repeat(20)}`);
    const FOREIGN_VAULT = `0x${"f6".repeat(20)}`;
    const client = new FakeIndexerClient();
    client.latest = 400;
    client.pushLog(
      FOREIGN_VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCreated",
        { runId: run.onchainRunId, creator: OTHER_OWNER, payslipCount: 1n, label: "Spoof", totalGrossHandle: h.nextHex(), totalTaxHandle: h.nextHex(), totalNetHandle: h.nextHex(), withinBudgetHandle: h.nextHex(), timestamp: 1_760_000_100 },
        { address: FOREIGN_VAULT, blockNumber: 390, txHash: h.nextHex(), logIndex: 0 },
      ),
    );
    // Register the foreign vault to another business in the registry first.
    await h.db.query(
      `INSERT INTO vault_registry (address, chain_id, kind, owner_address, org_id, created_block, created_tx)
       VALUES ($1, 97, 'payroll', $2, NULL, 350, $3)`,
      [FOREIGN_VAULT, OTHER_OWNER.toLowerCase(), h.nextHex()],
    );

    const indexer = createIndexer({ db: h.db, client, contracts: [] });
    const results = await indexer.tick();
    expect(results).toEqual([
      { contractKey: `payrollVault:${FOREIGN_VAULT}`, fromBlock: 350, toBlock: 400, logs: 1, inserted: 1 },
    ]);
    // The event was indexed (public chain data) but must not change another business's run.
    const unchanged = (await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}`, fx.owner.token)).body.run;
    expect(unchanged).toMatchObject({ txHashCreated: null, totalGrossHandle: null });
  });

  it("indexes events on both sides of a pruned block gap without stalling the cursor", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    await h.db.query(
      `INSERT INTO vault_registry (address, chain_id, kind, owner_address, org_id, created_block, created_tx)
       VALUES ($1, 97, 'payroll', $2, $3, 100, $4)`,
      [VAULT, fx.owner.address.toLowerCase(), orgId, h.nextHex()],
    );

    const makeRun = async (label: string) => {
      const res = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx, { label }));
      expect(res.status).toBe(201);
      return res.body.run as { id: string; onchainRunId: string };
    };
    const before = await makeRun("Before the gap");
    const after = await makeRun("After the gap");

    const client = new FakeIndexerClient();
    client.latest = 300;
    client.prunedBlocks.add(200); // one unreadable block in the middle of the range
    const txBefore = h.nextHex();
    const txAfter = h.nextHex();
    for (const [run, block, tx, label] of [
      [before, 150, txBefore, "Before the gap"],
      [after, 250, txAfter, "After the gap"],
    ] as const) {
      client.pushLog(
        VAULT,
        encodeLog(
          PAYROLL_EVENTS,
          "RunCreated",
          { runId: run.onchainRunId, creator: fx.owner.address, payslipCount: 1n, label, totalGrossHandle: h.nextHex(), totalTaxHandle: h.nextHex(), totalNetHandle: h.nextHex(), withinBudgetHandle: h.nextHex(), timestamp: 1_760_000_100 },
          { address: VAULT, blockNumber: block, txHash: tx, logIndex: 0 },
        ),
      );
    }

    const indexer = createIndexer({ db: h.db, client, contracts: [] });
    const results = await indexer.tick();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ contractKey: `payrollVault:${VAULT}`, fromBlock: 100, toBlock: 300, logs: 2, inserted: 2 });

    for (const [run, tx] of [[before, txBefore], [after, txAfter]] as const) {
      const fresh = (await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}`, fx.owner.token)).body.run;
      expect(fresh.txHashCreated).toBe(tx);
    }

    // The cursor moved past the whole range, so the pruned block is not requested again.
    const beforeSecondTick = client.calls.length;
    await indexer.tick();
    expect(client.calls.length).toBe(beforeSecondTick);
  });

  it("lists the blocks where a vault's events were indexed (hints for reading old, pruned logs)", async () => {
    const h = await newHarness();
    const events: Array<[number, string, string, number]> = [
      [150, VAULT, "RunCreated", 0],
      [120, VAULT, "VaultFunded", 0],
      [130, INVOICE_PAY, "InvoiceCreated", 0],
      [150, VAULT, "RunExecuted", 1],
    ];
    for (const [block, address, name, logIndex] of events) {
      await h.db.query(
        `INSERT INTO indexed_events (chain_id, block_number, tx_hash, log_index, contract_address, event_name, payload)
         VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb)`,
        [CHAIN_ID, block, h.nextHex(), logIndex, address.toLowerCase(), name],
      );
    }

    const vault = await h.get(`/api/v1/public/vaults/${VAULT}/blocks`);
    expect(vault.status).toBe(200);
    // Oldest first, one entry per block, only this vault's blocks.
    expect(vault.body).toEqual({ address: VAULT.toLowerCase(), blocks: [120, 150] });
    expect((await h.get(`/api/v1/public/vaults/${INVOICE_PAY}/blocks`)).body).toEqual({ address: INVOICE_PAY.toLowerCase(), blocks: [130] });
    expect((await h.get(`/api/v1/public/vaults/${`0x${"11".repeat(20)}`}/blocks`)).body.blocks).toEqual([]);
    // An address that is not an address gets an empty answer, not an error.
    const bad = await h.get("/api/v1/public/vaults/not-an-address/blocks");
    expect(bad.status).toBe(200);
    expect(bad.body.blocks).toEqual([]);
  });
});
