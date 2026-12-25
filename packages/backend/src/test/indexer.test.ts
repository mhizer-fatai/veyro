import { afterEach, describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, getAddress } from "viem";
import { createHarness, type Harness } from "./harness.js";
import { approvedInvoice, invoiceBody, isoInDays, payrollRunBody, runExecutedPayroll, setupOrg } from "./flows.js";
import {
  COMPLIANCE_EVENTS,
  INVOICE_EVENTS,
  PAYROLL_EVENTS,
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
const ACL = `0x${"c3".repeat(20)}`;
const CHAIN_ID = 97;

// ---------------------------------------------------------------------------
// Log encoder: uses the very same ABIs as the indexer, so the test catches
// any drift between event definitions and how viem encodes/decodes them.
// ---------------------------------------------------------------------------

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
    nonIndexed.length > 0
      ? encodeAbiParameters(nonIndexed as never, nonIndexedValues as never)
      : "0x";
  return {
    blockNumber: meta.blockNumber,
    txHash: meta.txHash,
    logIndex: meta.logIndex ?? 0,
    topics,
    data,
    address: meta.address,
  };
}

// ---------------------------------------------------------------------------
// Fake RPC log source
// ---------------------------------------------------------------------------

class FakeIndexerClient implements IndexerClient {
  latest = 0;
  readonly calls: Array<{ address: string; fromBlock: number; toBlock: number }> = [];
  readonly failBlockNumber = { active: false };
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
    return (this.logs.get(params.address.toLowerCase()) ?? []).filter(
      (log) => log.blockNumber >= params.fromBlock && log.blockNumber <= params.toBlock,
    );
  }
}

function payrollContract(startBlock = 100): IndexerContractConfig {
  return { key: "payrollVault", kind: "payroll", address: VAULT, startBlock, abi: [...PAYROLL_EVENTS] };
}

function allContracts(startBlock = 100): IndexerContractConfig[] {
  return [
    payrollContract(startBlock),
    { key: "invoicePay", kind: "invoice", address: INVOICE_PAY, startBlock, abi: [...INVOICE_EVENTS] },
    { key: "complianceACL", kind: "compliance", address: ACL, startBlock, abi: [...COMPLIANCE_EVENTS] },
  ];
}

async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor: condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("event indexer projection", () => {
  it("decodes payroll, invoice and compliance logs into workflow state, stores indexed_events, and moves cursors", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // Link the organization to its on-chain contracts so compliance events can be attributed.
    const linked = await h.patch(`/api/v1/orgs/${orgId}`, fx.owner.token, {
      payrollVaultAddress: VAULT,
      invoicePayAddress: INVOICE_PAY,
    });
    expect(linked.status).toBe(200);

    // --- Seed workflow rows that the logs will project onto -----------------
    const makeRun = async (onchainRunId: string) => {
      const res = await h.post(
        `/api/v1/orgs/${orgId}/payroll-runs`,
        fx.ops.token,
        payrollRunBody(h, fx, { onchainRunId, label: "Indexed run" }),
      );
      expect(res.status).toBe(201);
      return res.body.run as { id: string; onchainRunId: string };
    };
    const runA = await makeRun(h.nextHex());
    const runB = await makeRun(h.nextHex());
    const runC = await makeRun(h.nextHex());

    const makeInvoice = async (invoiceNumber: string) => {
      const res = await h.post(
        `/api/v1/orgs/${orgId}/invoices`,
        fx.ops.token,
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

    // Paid invoice + executed payroll run so both disclosure types can be granted off-chain first.
    const { invoice: invPaid } = await approvedInvoice(h, fx, { invoiceNumber: "INV-IDX-PAID" });
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${invPaid.id}/pay`, fx.ops.token, { txHash: h.nextHex() })).status).toBe(200);
    const executed = await runExecutedPayroll(h, fx);

    const g1 = h.nextHex();
    const discPayroll = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${executed.run.id}/payslips/0/disclosures`,
      fx.employee.token,
      { onchainGrantId: g1, viewerWallet: fx.approver.address, label: "Indexed payslip disclosure", expiresAt: isoInDays(30) },
    );
    expect(discPayroll.status).toBe(201);
    expect(discPayroll.body.disclosure.txHashGranted).toBeNull();

    const g2 = h.nextHex();
    const discInvoice = await h.post(`/api/v1/orgs/${orgId}/invoices/${invPaid.id}/disclosures`, fx.vendor.token, {
      onchainGrantId: g2,
      viewerWallet: fx.auditor.address,
      label: "Indexed invoice disclosure",
      expiresAt: isoInDays(30),
    });
    expect(discInvoice.status).toBe(201);
    expect(discInvoice.body.disclosure.txHashGranted).toBeNull();

    // --- Build the simulated chain logs -----------------------------------
    const client = new FakeIndexerClient();
    client.latest = 120;

    const txRunCreated = h.nextHex();
    const txCertified = h.nextHex();
    const txExecuted = h.nextHex();
    const txAuditorRun = h.nextHex();
    const txDiscGrant = h.nextHex();
    const txDiscRevoke = h.nextHex();
    const txInvCreated = h.nextHex();
    const txInvPaid = h.nextHex();
    const txInvCancelled = h.nextHex();
    const txAuditorInv = h.nextHex();
    const txInvDiscGrant = h.nextHex();
    const txAuditorUpdated = h.nextHex();

    const totalGross = h.nextHex();
    const totalTax = h.nextHex();
    const totalNet = h.nextHex();
    const withinBudget = h.nextHex();
    const execNet = h.nextHex();
    const execTax = h.nextHex();
    const execEscrow = h.nextHex();
    const invAmount = h.nextHex();
    const invWht = h.nextHex();
    const invNet = h.nextHex();
    const paidNet = h.nextHex();
    const paidWht = h.nextHex();
    const paidEscrow = h.nextHex();
    const newAuditor = `0x${"be".repeat(20)}`;
    const expiresAtSec = BigInt(Math.floor(Date.now() / 1000) + 30 * 24 * 3600);

    const TS = {
      runCreated: 1_760_000_100,
      certified: 1_760_000_200,
      executed: 1_760_000_300,
      auditorRun: 1_760_000_400,
      discGrant: 1_760_000_500,
      discRevoke: 1_760_000_600,
      invCreated: 1_760_000_700,
      invPaid: 1_760_000_800,
      invCancelled: 1_760_000_900,
      auditorInv: 1_760_001_000,
      invDiscGrant: 1_760_001_100,
      auditorUpdated: 1_760_001_200,
    };

    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCreated",
        {
          runId: runA.onchainRunId,
          creator: fx.ops.address,
          payslipCount: 1n,
          label: "Indexed run",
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
        "BudgetCertified",
        { runId: runB.onchainRunId, passed: true, timestamp: TS.certified },
        { address: VAULT, blockNumber: 106, txHash: txCertified, logIndex: 0 },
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
        { address: VAULT, blockNumber: 107, txHash: txExecuted, logIndex: 0 },
      ),
    );
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCancelled",
        { runId: runC.onchainRunId, timestamp: TS.executed },
        { address: VAULT, blockNumber: 107, txHash: txExecuted, logIndex: 1 },
      ),
    );
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "AuditorAccessGranted",
        { runId: runA.onchainRunId, auditor: fx.auditor.address, timestamp: TS.auditorRun },
        { address: VAULT, blockNumber: 108, txHash: txAuditorRun, logIndex: 0 },
      ),
    );
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "DisclosureGranted",
        {
          grantId: g1,
          runId: executed.run.onchainRunId,
          grantor: fx.employee.address,
          payslipIndex: 0n,
          viewer: fx.approver.address,
          expiresAt: expiresAtSec,
          timestamp: TS.discGrant,
        },
        { address: VAULT, blockNumber: 109, txHash: txDiscGrant, logIndex: 0 },
      ),
    );
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "DisclosureRevoked",
        { grantId: g1, timestamp: TS.discRevoke },
        { address: VAULT, blockNumber: 110, txHash: txDiscRevoke, logIndex: 0 },
      ),
    );
    // A log from an unknown event signature must be ignored without failing the tick.
    client.pushLog(VAULT, {
      blockNumber: 110,
      txHash: h.nextHex(),
      logIndex: 1,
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
    client.pushLog(
      INVOICE_PAY,
      encodeLog(
        INVOICE_EVENTS,
        "AuditorAccessGranted",
        { invoiceId: invA.onchainInvoiceId, auditor: fx.auditor.address, timestamp: TS.auditorInv },
        { address: INVOICE_PAY, blockNumber: 114, txHash: txAuditorInv, logIndex: 0 },
      ),
    );
    client.pushLog(
      INVOICE_PAY,
      encodeLog(
        INVOICE_EVENTS,
        "DisclosureGranted",
        {
          grantId: g2,
          invoiceId: invPaid.onchainInvoiceId,
          grantor: fx.vendor.address,
          viewer: fx.auditor.address,
          expiresAt: expiresAtSec,
          timestamp: TS.invDiscGrant,
        },
        { address: INVOICE_PAY, blockNumber: 115, txHash: txInvDiscGrant, logIndex: 0 },
      ),
    );

    client.pushLog(
      ACL,
      encodeLog(
        COMPLIANCE_EVENTS,
        "AuditorUpdated",
        { entity: VAULT, auditor: newAuditor, approved: true, timestamp: TS.auditorUpdated },
        { address: ACL, blockNumber: 116, txHash: txAuditorUpdated, logIndex: 0 },
      ),
    );

    // --- Run one tick ------------------------------------------------------
    const indexer = createIndexer({ db: h.db, client, contracts: allContracts(100) });
    const results = await indexer.tick();
    expect(results).toEqual([
      { contractKey: "payrollVault", fromBlock: 100, toBlock: 120, logs: 8, inserted: 7 },
      { contractKey: "invoicePay", fromBlock: 100, toBlock: 120, logs: 5, inserted: 5 },
      { contractKey: "complianceACL", fromBlock: 100, toBlock: 120, logs: 1, inserted: 1 },
    ]);
    expect(client.calls).toEqual([
      { address: VAULT, fromBlock: 100, toBlock: 120 },
      { address: INVOICE_PAY, fromBlock: 100, toBlock: 120 },
      { address: ACL, fromBlock: 100, toBlock: 120 },
    ]);

    // --- indexed_events + cursor persistence -------------------------------
    const events = await h.db.query<{
      event_name: string;
      contract_address: string;
      payload: Record<string, unknown>;
    }>("SELECT event_name, contract_address, payload FROM indexed_events ORDER BY block_number, log_index");
    expect(events.rows).toHaveLength(13);
    const runCreatedRow = events.rows.find((r) => r.event_name === "RunCreated")!;
    expect(runCreatedRow.contract_address).toBe(VAULT);
    expect(runCreatedRow.payload).toMatchObject({
      runId: runA.onchainRunId,
      // viem returns checksummed addresses in decoded args; stored payload keeps viem's output.
      creator: getAddress(fx.ops.address),
      payslipCount: "1",
      label: "Indexed run",
      totalGrossHandle: totalGross,
      timestamp: String(TS.runCreated),
    });
    const auditorRows = events.rows.filter((r) => r.event_name === "AuditorAccessGranted");
    expect(auditorRows.map((r) => r.contract_address).sort()).toEqual([INVOICE_PAY, VAULT].sort());

    const cursors = await h.db.query<{ contract_key: string; last_block: number | string }>(
      "SELECT contract_key, last_block FROM indexer_cursor WHERE chain_id = $1 ORDER BY contract_key",
      [CHAIN_ID],
    );
    expect(cursors.rows.map((r) => [r.contract_key, Number(r.last_block)])).toEqual([
      ["complianceACL", 120],
      ["invoicePay", 120],
      ["payrollVault", 120],
    ]);

    // --- Payroll projections ------------------------------------------------
    const getRun = async (runId: string) =>
      (await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${runId}`, fx.owner.token)).body.run;
    expect(await getRun(runA.id)).toMatchObject({
      status: "DRAFT",
      totalGrossHandle: totalGross,
      totalTaxHandle: totalTax,
      totalNetHandle: totalNet,
      withinBudgetHandle: withinBudget,
      txHashCreated: txRunCreated,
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
    expect(await getRun(runC.id)).toMatchObject({ status: "CANCELLED", txHashCancelled: txExecuted });

    // --- Invoice projections ------------------------------------------------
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

    // --- Auditor access grants projected from both contracts ----------------
    const grants = await h.get(`/api/v1/orgs/${orgId}/auditor-grants?auditorWallet=${fx.auditor.address}`, fx.owner.token);
    expect(grants.status).toBe(200);
    expect(
      grants.body.grants
        .map((g: any) => `${g.entityType}:${g.entityId}:${g.txHash}`)
        .sort(),
    ).toEqual(
      [`INVOICE:${invA.id}:${txAuditorInv}`, `PAYROLL_RUN:${runA.id}:${txAuditorRun}`].sort(),
    );

    // --- Disclosures updated from chain (grant tx + revoke) -------------------
    const disclosures = await h.get(`/api/v1/orgs/${orgId}/disclosures?limit=100`, fx.owner.token);
    expect(disclosures.status).toBe(200);
    const d1 = disclosures.body.items.find((d: any) => d.onchainGrantId === g1);
    const d2 = disclosures.body.items.find((d: any) => d.onchainGrantId === g2);
    expect(d1).toMatchObject({ txHashGranted: txDiscGrant, txHashRevoked: txDiscRevoke });
    expect(d1.revokedAt).toBeTruthy();
    expect(d2).toMatchObject({ txHashGranted: txInvDiscGrant, txHashRevoked: null, revokedAt: null });

    // Wallet-scoped views agree: revoked payslip disclosure is not "shared", active invoice one is.
    expect((await h.get("/api/v1/me/disclosures", fx.approver.token)).body.shared).toEqual([]);
    const auditorShared = await h.get("/api/v1/me/disclosures", fx.auditor.token);
    expect(auditorShared.body.shared.map((d: any) => d.id)).toEqual([d2.id]);

    // --- Compliance ACL event → approved auditor row ---------------------------
    const auditors = await h.get(`/api/v1/orgs/${orgId}/auditors`, fx.owner.token);
    expect(auditors.status).toBe(200);
    expect(auditors.body.auditors.find((a: any) => a.auditorWallet === newAuditor)).toMatchObject({
      orgId,
      auditorWallet: newAuditor,
      approved: true,
      txHashSet: txAuditorUpdated,
    });

    // Approving the other auditor unlocks the read-only per-record auditor view.
    expect(
      (
        await h.post(`/api/v1/orgs/${orgId}/auditors`, fx.owner.token, {
          auditorWallet: fx.auditor.address,
          displayName: "Chidi Okeke",
        })
      ).status,
    ).toBe(201);
    const access = await h.get(`/api/v1/orgs/${orgId}/auditor/access`, fx.auditor.token);
    expect(access.status).toBe(200);
    expect(access.body.payrollRuns.map((r: any) => r.id)).toEqual([runA.id]);
    expect(access.body.invoices.map((i: any) => i.id)).toEqual([invA.id]);
  });
});

describe("indexer idempotency, ranges and polling", () => {
  it("does not re-apply side effects when a block range is replayed, and indexes new blocks incrementally", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const onchainRunId = h.nextHex();
    const run = (
      await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, payrollRunBody(h, fx, { onchainRunId, label: "Idempotent run" }))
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
          creator: fx.ops.address,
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
    // clear the projected columns, and re-scan. The log is re-read but NOT re-applied.
    await h.db.query("UPDATE indexer_cursor SET last_block = 99 WHERE contract_key = 'payrollVault'");
    await h.db.query("UPDATE payroll_runs SET total_gross_handle = NULL, tx_hash_created = NULL WHERE id = $1", [run.id]);

    const replay = await indexer.tick();
    expect(replay).toEqual([{ contractKey: "payrollVault", fromBlock: 100, toBlock: 100, logs: 1, inserted: 0 }]);
    expect((await h.db.query("SELECT 1 FROM indexed_events")).rows).toHaveLength(1);
    const afterReplay = await getRun();
    expect(afterReplay).toMatchObject({ totalGrossHandle: null, txHashCreated: null });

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
    const txUnknownRun = h.nextHex();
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
        { address: VAULT, blockNumber: 105, txHash: txUnknownRun, logIndex: 0 },
      ),
    );
    // Undecodable log in the second chunk → skipped (not indexed).
    client.pushLog(VAULT, {
      blockNumber: 115,
      txHash: h.nextHex(),
      logIndex: 0,
      topics: [`0x${"ad".repeat(32)}`],
      data: "0x",
      address: VAULT,
    });
    // Valid cancellation for another unknown run in the third (partial) chunk.
    const txUnknownCancel = h.nextHex();
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCancelled",
        { runId: h.nextHex(), timestamp: 1_760_000_200 },
        { address: VAULT, blockNumber: 125, txHash: txUnknownCancel, logIndex: 0 },
      ),
    );

    const indexer = createIndexer({
      db: h.db,
      client,
      contracts: [payrollContract(100), { key: "invoicePay", kind: "invoice", address: INVOICE_PAY, startBlock: 500, abi: [...INVOICE_EVENTS] }],
      maxBlockRange: 10,
    });

    expect(await indexer.tick()).toEqual([
      { contractKey: "payrollVault", fromBlock: 100, toBlock: 109, logs: 1, inserted: 1 },
    ]);
    expect(await indexer.tick()).toEqual([
      { contractKey: "payrollVault", fromBlock: 110, toBlock: 119, logs: 1, inserted: 0 },
    ]);
    expect(await indexer.tick()).toEqual([
      { contractKey: "payrollVault", fromBlock: 120, toBlock: 125, logs: 1, inserted: 1 },
    ]);
    // Fully caught up: nothing left for either contract.
    expect(await indexer.tick()).toEqual([]);

    expect(client.calls).toEqual([
      { address: VAULT, fromBlock: 100, toBlock: 109 },
      { address: VAULT, fromBlock: 110, toBlock: 119 },
      { address: VAULT, fromBlock: 120, toBlock: 125 },
    ]);

    const events = await h.db.query<{ event_name: string; tx_hash: string; block_number: number | string }>(
      "SELECT event_name, tx_hash, block_number FROM indexed_events WHERE chain_id = $1 ORDER BY block_number",
      [CHAIN_ID],
    );
    expect(events.rows.map((r) => [r.event_name, r.tx_hash, Number(r.block_number)])).toEqual([
      ["RunCreated", txUnknownRun, 105],
      ["RunCancelled", txUnknownCancel, 125],
    ]);

    // The unstarted contract has no cursor row and never triggered getLogs.
    const cursors = await h.db.query<{ contract_key: string; last_block: number | string }>(
      "SELECT contract_key, last_block FROM indexer_cursor WHERE chain_id = $1",
      [CHAIN_ID],
    );
    expect(cursors.rows.map((r) => [r.contract_key, Number(r.last_block)])).toEqual([["payrollVault", 125]]);
  });

  it("starts polling on an interval, logs new events, and survives RPC failures", async () => {
    const h = await newHarness();
    const client = new FakeIndexerClient();
    client.latest = 100;
    client.pushLog(
      VAULT,
      encodeLog(
        PAYROLL_EVENTS,
        "RunCancelled",
        { runId: h.nextHex(), timestamp: 1_760_000_100 },
        { address: VAULT, blockNumber: 100, txHash: h.nextHex(), logIndex: 0 },
      ),
    );

    const info: Array<{ obj: object; msg?: string }> = [];
    const errors: Array<{ obj: object; msg?: string }> = [];
    const logger: LoggerLike = {
      info: (obj, msg) => info.push({ obj, msg }),
      error: (obj, msg) => errors.push({ obj, msg }),
    };

    const indexer = createIndexer({ db: h.db, client, contracts: [payrollContract(100)] });
    // Long interval: only the immediate first poll fires during this test.
    const poller = startIndexerPolling(indexer, 60_000, logger);
    try {
      await waitFor(() => info.length > 0);
      expect(info[0]!.msg).toBe("indexer: indexed new events");
      expect(info[0]!.obj).toMatchObject({ inserted: 1 });
      expect(errors).toEqual([]);
      expect((await h.db.query("SELECT 1 FROM indexed_events")).rows).toHaveLength(1);
    } finally {
      poller.stop();
    }

    // RPC failure: runOnce swallows the error, logs it, and returns an empty array.
    client.failBlockNumber.active = true;
    const failing = startIndexerPolling(indexer, 60_000, logger);
    try {
      await waitFor(() => errors.length > 0);
      expect(errors[0]!.msg).toBe("indexer tick failed");
      expect(await failing.runOnce()).toEqual([]);
    } finally {
      failing.stop();
    }
  });
});
