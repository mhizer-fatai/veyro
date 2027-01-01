import { afterEach, describe, expect, it } from "vitest";
import { BadRequestError } from "../errors.js";
import type { ChainVerifier } from "../services/chain-verifier.js";
import { createHarness, type Harness } from "./harness.js";
import { approvedInvoice, invoiceBody, payrollRunBody, setupOrg } from "./flows.js";

const harnesses: Harness[] = [];
async function newHarness(chainVerifier: ChainVerifier): Promise<Harness> {
  const h = await createHarness({ chainVerifier });
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

type Method = keyof ChainVerifier;

/**
 * A scripted chain: only hashes registered with `accept(method, txHash, recordId, value)`
 * verify. Everything else is rejected the way the real verifier rejects a transaction that
 * is missing, failed, or never emitted the expected event from the business's vault.
 */
class ScriptedVerifier implements ChainVerifier {
  readonly calls: Array<{ method: Method; txHash: string; vault: string; id: string; passed?: boolean }> = [];
  private readonly accepted = new Map<string, unknown>();

  accept(method: Method, txHash: string, id: string, value: unknown = {}): this {
    this.accepted.set(`${method}:${txHash.toLowerCase()}:${id.toLowerCase()}`, value);
    return this;
  }

  private take(method: Method, txHash: string, vault: string, id: string, passed?: boolean): unknown {
    this.calls.push({ method, txHash, vault, id, ...(passed === undefined ? {} : { passed }) });
    const key = `${method}:${txHash.toLowerCase()}:${id.toLowerCase()}`;
    if (!this.accepted.has(key)) throw new BadRequestError(`Transaction ${txHash} could not be verified on-chain`);
    return this.accepted.get(key);
  }

  async verifyPayrollRunCreated(txHash: string, vault: string, runId: string) {
    return this.take("verifyPayrollRunCreated", txHash, vault, runId) as Awaited<ReturnType<ChainVerifier["verifyPayrollRunCreated"]>>;
  }
  async verifyBudgetCheckRequested(txHash: string, vault: string, runId: string) {
    return this.take("verifyBudgetCheckRequested", txHash, vault, runId) as Awaited<ReturnType<ChainVerifier["verifyBudgetCheckRequested"]>>;
  }
  async verifyBudgetCertified(txHash: string, vault: string, runId: string, passed: boolean) {
    const outcome = this.take("verifyBudgetCertified", txHash, vault, runId, passed);
    const expected = typeof outcome === "boolean" ? outcome : true;
    if (expected !== passed) {
      throw new BadRequestError(`Transaction ${txHash} certified passed=${expected}, not passed=${passed}`);
    }
  }
  async verifySolvencyCheckRequested(txHash: string, vault: string, kind: string, id: string) {
    this.take("verifySolvencyCheckRequested", txHash, vault, id);
  }
  async verifySolvencyCertified(txHash: string, vault: string, kind: string, id: string, passed: boolean) {
    const outcome = this.take("verifySolvencyCertified", txHash, vault, id, passed);
    const expected = typeof outcome === "boolean" ? outcome : true;
    if (expected !== passed) throw new BadRequestError(`Transaction ${txHash} certified solvency passed=${expected}, not passed=${passed}`);
  }
  async verifyRunExecuted(txHash: string, vault: string, runId: string) {
    return this.take("verifyRunExecuted", txHash, vault, runId) as Awaited<ReturnType<ChainVerifier["verifyRunExecuted"]>>;
  }
  async verifyRunCancelled(txHash: string, vault: string, runId: string) {
    this.take("verifyRunCancelled", txHash, vault, runId);
  }
  async verifyInvoiceCreated(txHash: string, vault: string, invoiceId: string) {
    return this.take("verifyInvoiceCreated", txHash, vault, invoiceId) as Awaited<ReturnType<ChainVerifier["verifyInvoiceCreated"]>>;
  }
  async verifyInvoicePaid(txHash: string, vault: string, invoiceId: string) {
    return this.take("verifyInvoicePaid", txHash, vault, invoiceId) as Awaited<ReturnType<ChainVerifier["verifyInvoicePaid"]>>;
  }
  async verifyInvoiceCancelled(txHash: string, vault: string, invoiceId: string) {
    this.take("verifyInvoiceCancelled", txHash, vault, invoiceId);
  }
}

describe("payroll steps require a verified vault transaction", () => {
  it("rejects unverifiable budget-check hashes and advances only from the vault's own event", async () => {
    const verifier = new ScriptedVerifier();
    const h = await newHarness(verifier);
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const run = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx))).body.run;
    expect((await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/confirm`, fx.owner.token)).status).toBe(200);
    const base = `/api/v1/orgs/${orgId}/payroll-runs/${run.id}`;

    // A made-up hash is refused and nothing moves.
    const fakeTx = h.nextHex();
    const rejected = await h.post(`${base}/budget-check`, fx.owner.token, { txHash: fakeTx });
    expect(rejected.status).toBe(400);
    expect(rejected.body).toMatchObject({ error: "bad_request" });
    expect(rejected.body.message).toMatch(/could not be verified/i);
    expect((await h.get(base, fx.owner.token)).body.run.txHashBudgetRequested).toBeNull();
    expect(verifier.calls[0]).toMatchObject({
      method: "verifyBudgetCheckRequested",
      txHash: fakeTx,
      vault: fx.org.payrollVaultAddress,
      id: run.onchainRunId,
    });

    // A verified BudgetCheckRequested: the handle is taken from the event.
    const budgetTx = h.nextHex();
    const budgetHandle = h.nextHex();
    verifier.accept("verifyBudgetCheckRequested", budgetTx, run.onchainRunId, { withinBudgetHandle: budgetHandle });
    const checked = await h.post(`${base}/budget-check`, fx.owner.token, { txHash: budgetTx });
    expect(checked.status).toBe(200);
    expect(checked.body.run).toMatchObject({ txHashBudgetRequested: budgetTx, withinBudgetHandle: budgetHandle });
  });

  it("verifies certify and execute, and derives handles and executedAt from RunExecuted", async () => {
    const verifier = new ScriptedVerifier();
    const h = await newHarness(verifier);
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const run = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx))).body.run;
    const base = `/api/v1/orgs/${orgId}/payroll-runs/${run.id}`;
    expect((await h.post(`${base}/confirm`, fx.owner.token)).status).toBe(200);

    const budgetTx = h.nextHex();
    verifier.accept("verifyBudgetCheckRequested", budgetTx, run.onchainRunId, { withinBudgetHandle: h.nextHex() });
    expect((await h.post(`${base}/budget-check`, fx.owner.token, { txHash: budgetTx })).status).toBe(200);

    // The chain says the 1-bit answer was false, but the client submits true → refused.
    const wrongTx = h.nextHex();
    verifier.accept("verifyBudgetCertified", wrongTx, run.onchainRunId, false);
    const wrong = await h.post(`${base}/certify`, fx.owner.token, { passed: true, txHash: wrongTx });
    expect(wrong.status).toBe(400);
    expect(wrong.body.message).toMatch(/certified passed=false/);
    expect((await h.get(base, fx.owner.token)).body.run.budgetPassed).toBeNull();

    // Verified certify(true) → CERTIFIED.
    const certTx = h.nextHex();
    verifier.accept("verifyBudgetCertified", certTx, run.onchainRunId, true);
    const certified = await h.post(`${base}/certify`, fx.owner.token, { passed: true, txHash: certTx });
    expect(certified.status).toBe(200);
    expect(certified.body.run).toMatchObject({ status: "CERTIFIED", budgetPassed: true, txHashBudgetCertified: certTx });

    // Solvency: a false certificate is recorded and may be superseded after funding.
    const solvReqTx = h.nextHex();
    verifier.accept("verifySolvencyCheckRequested", solvReqTx, run.onchainRunId);
    expect((await h.post(`${base}/solvency-check`, fx.owner.token, { txHash: solvReqTx })).status).toBe(200);
    const solvFalseTx = h.nextHex();
    verifier.accept("verifySolvencyCertified", solvFalseTx, run.onchainRunId, false);
    const solvFalse = await h.post(`${base}/certify-solvency`, fx.owner.token, { passed: false, txHash: solvFalseTx });
    expect(solvFalse.status).toBe(200);
    expect(solvFalse.body.run).toMatchObject({ solvencyPassed: false, txHashSolvencyCertified: solvFalseTx });
    const solvTrueTx = h.nextHex();
    verifier.accept("verifySolvencyCertified", solvTrueTx, run.onchainRunId, true);
    const solvTrue = await h.post(`${base}/certify-solvency`, fx.owner.token, { passed: true, txHash: solvTrueTx });
    expect(solvTrue.status).toBe(200);
    expect(solvTrue.body.run).toMatchObject({ solvencyPassed: true, txHashSolvencyCertified: solvTrueTx });

    // Execute without a verified RunExecuted is refused; the run stays CERTIFIED.
    const fakeExec = await h.post(`${base}/execute`, fx.owner.token, { txHash: h.nextHex(), taxEscrowHandle: h.nextHex() });
    expect(fakeExec.status).toBe(400);
    expect((await h.get(base, fx.owner.token)).body.run.status).toBe("CERTIFIED");

    // Verified execute: handles and time come from the event, not from the posted body.
    const execTx = h.nextHex();
    const event = {
      totalNetHandle: h.nextHex(),
      totalTaxHandle: h.nextHex(),
      taxEscrowHandle: h.nextHex(),
      timestamp: 1_790_000_000,
    };
    verifier.accept("verifyRunExecuted", execTx, run.onchainRunId, event);
    const executed = await h.post(`${base}/execute`, fx.owner.token, {
      txHash: execTx,
      taxEscrowHandle: h.nextHex(),
      totalNetHandle: h.nextHex(),
      totalTaxHandle: h.nextHex(),
    });
    expect(executed.status).toBe(200);
    expect(executed.body.run).toMatchObject({
      status: "EXECUTED",
      txHashExecuted: execTx,
      taxEscrowHandle: event.taxEscrowHandle,
      totalNetHandle: event.totalNetHandle,
      totalTaxHandle: event.totalTaxHandle,
      executedAt: new Date(event.timestamp * 1000).toISOString(),
    });
  });

  it("takes run handles from RunCreated when a create transaction is supplied, and rejects unknown ones", async () => {
    const verifier = new ScriptedVerifier();
    const h = await newHarness(verifier);
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // Unknown create hash: refused, no run is created.
    const badBody = payrollRunBody(h, fx, { txHashCreated: h.nextHex() });
    const bad = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, badBody);
    expect(bad.status).toBe(400);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token)).body.total).toBe(0);

    const tx = h.nextHex();
    const event = {
      totalGrossHandle: h.nextHex(),
      totalTaxHandle: h.nextHex(),
      totalNetHandle: h.nextHex(),
      withinBudgetHandle: h.nextHex(),
    };
    verifier.accept("verifyPayrollRunCreated", tx, badBody.onchainRunId, event);
    const body = payrollRunBody(h, fx, {
      onchainRunId: badBody.onchainRunId,
      txHashCreated: tx,
      totalGrossHandle: h.nextHex(),
      totalNetHandle: h.nextHex(),
    });
    const created = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, body);
    expect(created.status).toBe(201);
    expect(created.body.run).toMatchObject({ txHashCreated: tx, ...event });
    expect(verifier.calls.filter((call) => call.method === "verifyPayrollRunCreated").at(-1)).toMatchObject({
      txHash: tx,
      vault: fx.org.payrollVaultAddress,
      id: body.onchainRunId,
    });
  });

  it("verifies cancellation only when a transaction hash is given", async () => {
    const verifier = new ScriptedVerifier();
    const h = await newHarness(verifier);
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const base = (id: string) => `/api/v1/orgs/${orgId}/payroll-runs/${id}`;

    const run = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx))).body.run;
    // Unverifiable cancel hash → refused, run stays DRAFT.
    const bad = await h.post(`${base(run.id)}/cancel`, fx.owner.token, { txHash: h.nextHex() });
    expect(bad.status).toBe(400);
    expect((await h.get(base(run.id), fx.owner.token)).body.run.status).toBe("DRAFT");
    // Verified RunCancelled → CANCELLED.
    const tx = h.nextHex();
    verifier.accept("verifyRunCancelled", tx, run.onchainRunId);
    const cancelled = await h.post(`${base(run.id)}/cancel`, fx.owner.token, { txHash: tx });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.run).toMatchObject({ status: "CANCELLED", txHashCancelled: tx });

    // A draft cancelled before any chain transaction needs no hash.
    const draft = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx))).body.run;
    expect((await h.post(`${base(draft.id)}/cancel`, fx.owner.token)).body.run.status).toBe("CANCELLED");
  });

  it("refuses to verify steps when the business has no vault yet", async () => {
    const verifier = new ScriptedVerifier();
    const h = await newHarness(verifier);
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const run = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx))).body.run;
    expect((await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/confirm`, fx.owner.token)).status).toBe(200);
    expect((await h.patch(`/api/v1/orgs/${orgId}`, fx.owner.token, { payrollVaultAddress: null })).status).toBe(200);

    const res = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/budget-check`, fx.owner.token, { txHash: h.nextHex() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/no payroll vault yet/i);
    expect(verifier.calls).toHaveLength(0);
  });
});

describe("bills require a verified vault transaction", () => {
  it("uses InvoiceCreated handles from the chain and rejects unknown create hashes", async () => {
    const verifier = new ScriptedVerifier();
    const h = await newHarness(verifier);
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const bad = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx, { txHashCreated: h.nextHex() }));
    expect(bad.status).toBe(400);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token)).body.total).toBe(0);

    const tx = h.nextHex();
    const body = invoiceBody(h, fx, { txHashCreated: tx, amountHandle: h.nextHex(), netHandle: h.nextHex() });
    const event = { amountHandle: h.nextHex(), whtHandle: h.nextHex(), netHandle: h.nextHex() };
    verifier.accept("verifyInvoiceCreated", tx, body.onchainInvoiceId, event);
    const created = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, body);
    expect(created.status).toBe(201);
    expect(created.body.invoice).toMatchObject({ txHashCreated: tx, ...event });
    expect(verifier.calls.at(-1)).toMatchObject({ method: "verifyInvoiceCreated", txHash: tx, vault: fx.org.invoicePayAddress, id: body.onchainInvoiceId });
  });

  it("verifies single payments and cancels, taking handles and paidAt from InvoicePaid", async () => {
    const verifier = new ScriptedVerifier();
    const h = await newHarness(verifier);
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const { invoice } = await approvedInvoice(h, fx);
    const base = `/api/v1/orgs/${orgId}/invoices/${invoice.id}`;

    // Unknown pay hash → 400, still APPROVED.
    const fake = await h.post(`${base}/pay`, fx.owner.token, { txHash: h.nextHex() });
    expect(fake.status).toBe(400);
    expect((await h.get(base, fx.owner.token)).body.invoice.status).toBe("APPROVED");

    const tx = h.nextHex();
    const event = { netHandle: h.nextHex(), whtHandle: h.nextHex(), taxEscrowHandle: h.nextHex(), timestamp: 1_790_000_500 };
    verifier.accept("verifyInvoicePaid", tx, invoice.onchainInvoiceId, event);
    const paid = await h.post(`${base}/pay`, fx.owner.token, { txHash: tx });
    expect(paid.status).toBe(200);
    expect(paid.body.invoice).toMatchObject({
      status: "PAID",
      txHashPaid: tx,
      netHandle: event.netHandle,
      whtHandle: event.whtHandle,
      paidAt: new Date(event.timestamp * 1000).toISOString(),
    });

    // Cancel: unknown hash refused; verified InvoiceCancelled accepted.
    const draft = await approvedInvoice(h, fx);
    const cancelBase = `/api/v1/orgs/${orgId}/invoices/${draft.invoice.id}`;
    expect((await h.post(`${cancelBase}/cancel`, fx.owner.token, { txHash: h.nextHex() })).status).toBe(400);
    const cancelTx = h.nextHex();
    verifier.accept("verifyInvoiceCancelled", cancelTx, draft.invoice.onchainInvoiceId);
    const cancelled = await h.post(`${cancelBase}/cancel`, fx.owner.token, { txHash: cancelTx });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.invoice).toMatchObject({ status: "CANCELLED", txHashCancelled: cancelTx });
  });

  it("batch payment is atomic: the transaction must prove every bill or none is marked paid", async () => {
    const verifier = new ScriptedVerifier();
    const h = await newHarness(verifier);
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const invB = (await approvedInvoice(h, fx)).invoice;
    const invC = (await approvedInvoice(h, fx)).invoice;
    const batchUrl = `/api/v1/orgs/${orgId}/invoices/batch-pay`;
    const statusOf = async (id: string) => (await h.get(`/api/v1/orgs/${orgId}/invoices/${id}`, fx.owner.token)).body.invoice.status;

    // The hash proves only bill B (e.g. the client lied about C): whole batch is rejected.
    const tx = h.nextHex();
    verifier.accept("verifyInvoicePaid", tx, invB.onchainInvoiceId, { netHandle: h.nextHex(), whtHandle: h.nextHex(), timestamp: 1_790_000_900 });
    const partial = await h.post(batchUrl, fx.owner.token, { invoiceIds: [invB.id, invC.id], txHash: tx });
    expect(partial.status).toBe(400);
    expect(await statusOf(invB.id)).toBe("APPROVED");
    expect(await statusOf(invC.id)).toBe("APPROVED");
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${invB.id}`, fx.owner.token)).body.invoice.txHashPaid).toBeNull();

    // The same transaction emitted InvoicePaid for both → both PAID with event handles.
    const eventB = { netHandle: h.nextHex(), whtHandle: h.nextHex(), timestamp: 1_790_000_900 };
    const eventC = { netHandle: h.nextHex(), whtHandle: h.nextHex(), timestamp: 1_790_000_900 };
    verifier.accept("verifyInvoicePaid", tx, invB.onchainInvoiceId, eventB);
    verifier.accept("verifyInvoicePaid", tx, invC.onchainInvoiceId, eventC);
    const paid = await h.post(batchUrl, fx.owner.token, { invoiceIds: [invB.id, invC.id], txHash: tx });
    expect(paid.status).toBe(200);
    expect(paid.body.invoices).toHaveLength(2);
    for (const item of paid.body.invoices) {
      expect(item).toMatchObject({ status: "PAID", txHashPaid: tx, paidAt: new Date(1_790_000_900 * 1000).toISOString() });
    }
    expect(paid.body.invoices.find((i: { id: string }) => i.id === invB.id)).toMatchObject({ netHandle: eventB.netHandle });
    expect(paid.body.invoices.find((i: { id: string }) => i.id === invC.id)).toMatchObject({ netHandle: eventC.netHandle });
  });
});
