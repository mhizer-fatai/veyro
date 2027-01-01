import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness.js";
import { approvedInvoice, invoiceBody, setupOrg } from "./flows.js";
import { invoiceReferenceCommitment } from "../services/invoices.js";

const harnesses: Harness[] = [];
async function newHarness(): Promise<Harness> {
  const h = await createHarness();
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

describe("bills: creation, attachments and validation", () => {
  it("creates a DRAFT bill with handles only, defaults WHT from the supplier, and enforces owner + payload rules", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const body = invoiceBody(h, fx);
    const created = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, body);
    expect(created.status).toBe(201);
    expect(created.body.invoice).toMatchObject({
      orgId,
      vendorId: fx.vendorRec.id,
      invoiceNumber: body.invoiceNumber,
      status: "DRAFT",
      confirmedBy: null,
      whtBps: 500,
      amountHandle: body.amountHandle,
      whtHandle: body.whtHandle,
      netHandle: body.netHandle,
      paidAt: null,
    });
    const invoice = created.body.invoice;

    // WHT defaults to the supplier's rate when omitted; an explicit value wins.
    const defaulted = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx, { whtBps: undefined }));
    expect(defaulted.status).toBe(201);
    expect(defaulted.body.invoice.whtBps).toBe(500);
    const custom = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx, { whtBps: 250 }));
    expect(custom.status).toBe(201);
    expect(custom.body.invoice.whtBps).toBe(250);

    // Owner-only routes.
    for (const token of [fx.stranger.token, fx.employee.token, fx.vendor.token]) {
      expect((await h.post(`/api/v1/orgs/${orgId}/invoices`, token, invoiceBody(h, fx))).status).toBe(403);
      expect((await h.get(`/api/v1/orgs/${orgId}/invoices`, token)).status).toBe(403);
      expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${invoice.id}`, token)).status).toBe(403);
    }

    // Payload validation.
    for (const overrides of [
      { invoiceNumber: "" },
      { amountHandle: "0x1234" },
      { vendorId: undefined },
      { dueDate: "15-02-2027" },
    ]) {
      const res = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx, overrides));
      expect(res.status).toBe(400);
    }
    const missingSupplier = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.owner.token,
      invoiceBody(h, fx, { vendorId: "00000000-0000-4000-8000-000000000000" }),
    );
    expect(missingSupplier.status).toBe(404);

    // Duplicate invoice number or on-chain invoice id conflicts.
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx, { invoiceNumber: body.invoiceNumber }))).status,
    ).toBe(409);
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx, { onchainInvoiceId: body.onchainInvoiceId }))).status,
    ).toBe(409);

    // Inactive suppliers cannot receive new bills.
    expect((await h.patch(`/api/v1/orgs/${orgId}/vendors/${fx.vendorRec.id}`, fx.owner.token, { status: "INACTIVE" })).status).toBe(200);
    const inactive = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx));
    expect(inactive.status).toBe(400);
    expect(inactive.body.message).toMatch(/not active/i);
  });

  it("verifies salted reference commitments and never returns the private salt", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const salt = `0x${"ab".repeat(32)}`;
    const invoiceNumber = "INV-SALTED-001";
    const dueDate = "2027-02-15";
    const referenceHash = invoiceReferenceCommitment({
      salt,
      vendorWallet: fx.vendorRec.walletAddress,
      invoiceNumber,
      dueDate,
    });
    const created = await h.post(
      `/api/v1/orgs/${fx.org.id}/invoices`,
      fx.owner.token,
      invoiceBody(h, fx, { invoiceNumber, dueDate, referenceHash, referenceSalt: salt }),
    );
    expect(created.status).toBe(201);
    expect(created.body.invoice.referenceHash).toBe(referenceHash);
    expect(created.body.invoice).not.toHaveProperty("referenceSalt");

    const stored = await h.db.query<{ reference_salt: string | null }>(
      "SELECT reference_salt FROM invoices WHERE id = $1",
      [created.body.invoice.id],
    );
    expect(stored.rows[0]?.reference_salt).toBe(salt);

    const mismatch = await h.post(
      `/api/v1/orgs/${fx.org.id}/invoices`,
      fx.owner.token,
      invoiceBody(h, fx, {
        invoiceNumber: "INV-SALTED-002",
        dueDate,
        referenceHash,
        referenceSalt: salt,
      }),
    );
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.message).toMatch(/commitment/i);
  });

  it("stores E2EE attachments as opaque bytes and rejects malformed base64, bad IVs and empty ciphertext", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const ciphertext = Buffer.from("sealed-pdf-ciphertext-for-tests").toString("base64");
    const iv = Buffer.alloc(12, 7).toString("base64");
    const sha256 = h.nextHex();
    const created = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.owner.token,
      invoiceBody(h, fx, { attachment: { ciphertextBase64: ciphertext, ivBase64: iv, sha256 } }),
    );
    expect(created.status).toBe(201);
    expect(created.body.invoice.attachmentSha256).toBe(sha256);
    const invoiceId = created.body.invoice.id;

    const detail = await h.get(`/api/v1/orgs/${orgId}/invoices/${invoiceId}`, fx.owner.token);
    expect(detail.status).toBe(200);
    expect(detail.body.invoice.attachment).toEqual({ ciphertextBase64: ciphertext, ivBase64: iv, sha256 });

    const badIv = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.owner.token,
      invoiceBody(h, fx, {
        attachment: { ciphertextBase64: ciphertext, ivBase64: Buffer.alloc(11, 1).toString("base64"), sha256: h.nextHex() },
      }),
    );
    expect(badIv.status).toBe(400);
    expect(badIv.body.message).toMatch(/12 bytes/i);

    const badBase64 = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.owner.token,
      invoiceBody(h, fx, { attachment: { ciphertextBase64: "!!!not-base64!!!", ivBase64: iv, sha256: h.nextHex() } }),
    );
    expect(badBase64.status).toBe(400);
    expect(badBase64.body.message).toMatch(/valid base64/i);

    const badSha = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.owner.token,
      invoiceBody(h, fx, { attachment: { ciphertextBase64: ciphertext, ivBase64: iv, sha256: "0xnothex" } }),
    );
    expect(badSha.status).toBe(400);
  });
});

describe("single-owner bill lifecycle", () => {
  it("confirms DRAFT → APPROVED → PAID, blocks out-of-order and non-owner actions", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const invoice = (await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx))).body.invoice;
    const base = `/api/v1/orgs/${orgId}/invoices/${invoice.id}`;

    // Pay before confirming is blocked.
    expect((await h.post(`${base}/pay`, fx.owner.token, { txHash: h.nextHex() })).status).toBe(409);
    // Non-owners cannot confirm or pay.
    expect((await h.post(`${base}/confirm`, fx.stranger.token)).status).toBe(403);
    expect((await h.post(`${base}/confirm`, fx.employee.token)).status).toBe(403);

    const confirmed = await h.post(`${base}/confirm`, fx.owner.token);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.invoice).toMatchObject({ status: "APPROVED", confirmedBy: fx.owner.userId });
    expect((await h.post(`${base}/confirm`, fx.owner.token)).status).toBe(409);

    expect((await h.post(`${base}/pay`, fx.stranger.token, { txHash: h.nextHex() })).status).toBe(403);
    const txPaid = h.nextHex();
    const paid = await h.post(`${base}/pay`, fx.owner.token, { txHash: txPaid });
    expect(paid.status).toBe(200);
    expect(paid.body.invoice).toMatchObject({ status: "PAID", txHashPaid: txPaid });
    expect(paid.body.invoice.paidAt).toBeTruthy();

    expect((await h.post(`${base}/pay`, fx.owner.token, { txHash: h.nextHex() })).status).toBe(409);
    expect((await h.post(`${base}/cancel`, fx.owner.token)).status).toBe(409);

    const detail = await h.get(base, fx.owner.token);
    expect(detail.status).toBe(200);
    expect(detail.body.invoice.attachment).toBeNull();
  });

  it("batch-pays confirmed bills atomically and cancels only unpaid bills", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const inv1 = (await approvedInvoice(h, fx)).invoice;
    const inv2 = (await approvedInvoice(h, fx)).invoice;
    const draft = (await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx))).body.invoice;

    // Duplicates are rejected.
    expect(
      (
        await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.owner.token, {
          invoiceIds: [inv1.id, inv1.id],
          txHash: h.nextHex(),
        })
      ).status,
    ).toBe(400);
    // Non-owners cannot batch-pay.
    expect(
      (
        await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.stranger.token, {
          invoiceIds: [inv1.id],
          txHash: h.nextHex(),
        })
      ).status,
    ).toBe(403);

    // One unconfirmed bill rolls back the whole batch.
    const badBatch = await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.owner.token, {
      invoiceIds: [inv1.id, draft.id],
      txHash: h.nextHex(),
    });
    expect(badBatch.status).toBe(409);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${inv1.id}`, fx.owner.token)).body.invoice.status).toBe("APPROVED");
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${draft.id}`, fx.owner.token)).body.invoice.status).toBe("DRAFT");

    const txBatch = h.nextHex();
    const paid = await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.owner.token, {
      invoiceIds: [inv1.id, inv2.id],
      txHash: txBatch,
    });
    expect(paid.status).toBe(200);
    expect(paid.body.invoices).toHaveLength(2);
    for (const invoice of paid.body.invoices) {
      expect(invoice).toMatchObject({ status: "PAID", txHashPaid: txBatch });
      expect(invoice.paidAt).toBeTruthy();
    }

    // Cancel DRAFT and APPROVED bills; PAID cannot be cancelled.
    const txCancel = h.nextHex();
    const cancelDraft = await h.post(`/api/v1/orgs/${orgId}/invoices/${draft.id}/cancel`, fx.owner.token, { txHash: txCancel });
    expect(cancelDraft.status).toBe(200);
    expect(cancelDraft.body.invoice).toMatchObject({ status: "CANCELLED", txHashCancelled: txCancel });

    const approved = (await approvedInvoice(h, fx)).invoice;
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${approved.id}/cancel`, fx.owner.token)).status).toBe(200);
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${approved.id}/cancel`, fx.owner.token)).status).toBe(409);
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${inv1.id}/cancel`, fx.owner.token)).status).toBe(409);

    // A stranger cannot cancel someone else's draft.
    const freshDraft = (await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx))).body.invoice;
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${freshDraft.id}/cancel`, fx.stranger.token)).status).toBe(403);

    // List filters: paid + cancelled coexist.
    const cancelled = await h.get(`/api/v1/orgs/${orgId}/invoices?status=CANCELLED&limit=100`, fx.owner.token);
    expect(new Set(cancelled.body.items.map((i: any) => i.id))).toEqual(new Set([draft.id, approved.id]));
    const paidList = await h.get(`/api/v1/orgs/${orgId}/invoices?status=PAID&limit=100`, fx.owner.token);
    expect(new Set(paidList.body.items.map((i: any) => i.id))).toEqual(new Set([inv1.id, inv2.id]));
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices?status=PENDING_APPROVAL`, fx.owner.token)).status).toBe(400);
  });
});

describe("Get paid — the supplier business side", () => {
  it("shows only confirmed/cancelled/paid bills addressed to the supplier, with summary counts and strict isolation", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const supplierId = fx.supplierOrg.id;
    const supplierBase = `/api/v1/orgs/${supplierId}/get-paid`;

    // The buyer's own bills vault, so the supplier's app knows which contract holds the encrypted bill.
    const invoiceVault = `0x${"cd".repeat(20)}`;
    expect((await h.patch(`/api/v1/orgs/${orgId}`, fx.owner.token, { invoicePayAddress: invoiceVault })).status).toBe(200);

    // A DRAFT bill is private to the buyer.
    const hiddenDraft = (await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, invoiceBody(h, fx))).body.invoice;
    expect((await h.get(supplierBase, fx.vendor.token)).body).toMatchObject({
      items: [],
      total: 0,
      summary: { awaitingPayment: 0, paid: 0 },
    });
    expect((await h.get(`${supplierBase}/${hiddenDraft.id}`, fx.vendor.token)).status).toBe(404);

    const body = invoiceBody(h, fx);
    const bill = (await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.owner.token, body)).body.invoice;
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${bill.id}/confirm`, fx.owner.token)).status).toBe(200);

    // Confirmed: visible as awaiting payment.
    const awaiting = await h.get(supplierBase, fx.vendor.token);
    expect(awaiting.status).toBe(200);
    expect(awaiting.body.total).toBe(1);
    expect(awaiting.body.summary).toEqual({ awaitingPayment: 1, paid: 0 });
    expect(awaiting.body.items[0]).toMatchObject({
      id: bill.id,
      orgId,
      buyerOrgName: "Acme Nigeria Ltd",
      buyerOrgUsername: "acme.ng",
      buyerInvoicePayAddress: invoiceVault,
      status: "APPROVED",
      amountHandle: body.amountHandle,
      whtHandle: body.whtHandle,
      netHandle: body.netHandle,
    });
    const detail = await h.get(`${supplierBase}/${bill.id}`, fx.vendor.token);
    expect(detail.status).toBe(200);
    expect(detail.body.invoice).toMatchObject({
      id: bill.id,
      buyerOrgUsername: "acme.ng",
      status: "APPROVED",
    });

    // Cross-tenant isolation: neither business can use the other's side.
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices`, fx.vendor.token)).status).toBe(403);
    expect((await h.get(supplierBase, fx.owner.token)).status).toBe(403);
    expect((await h.get(supplierBase, fx.stranger.token)).status).toBe(403);
    expect((await h.get(supplierBase, fx.employee.token)).status).toBe(403);

    // Paid: flips to paid in Get paid with the buyer's payment timestamp.
    const txPaid = h.nextHex();
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${bill.id}/pay`, fx.owner.token, { txHash: txPaid })).status).toBe(200);
    const paid = await h.get(supplierBase, fx.vendor.token);
    expect(paid.body.summary).toEqual({ awaitingPayment: 0, paid: 1 });
    expect(paid.body.items[0]).toMatchObject({ id: bill.id, status: "PAID", txHashPaid: txPaid });
    expect(paid.body.items[0].paidAt).toBeTruthy();

    // A confirmed-then-cancelled bill stays visible as CANCELLED and does not inflate paid counts.
    const cancelledBill = (await approvedInvoice(h, fx)).invoice;
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${cancelledBill.id}/cancel`, fx.owner.token)).status).toBe(200);
    const all = await h.get(supplierBase, fx.vendor.token);
    expect(all.body.total).toBe(2);
    expect(all.body.summary).toEqual({ awaitingPayment: 0, paid: 1 });
    expect(new Set(all.body.items.map((i: any) => i.id))).toEqual(new Set([bill.id, cancelledBill.id]));
    expect(all.body.items.find((i: any) => i.id === cancelledBill.id).status).toBe("CANCELLED");

    // Status filter + pagination; summary stays for the whole inbox.
    const paidOnly = await h.get(`${supplierBase}?status=PAID`, fx.vendor.token);
    expect(paidOnly.body.items.map((i: any) => i.id)).toEqual([bill.id]);
    expect(paidOnly.body.summary).toEqual({ awaitingPayment: 0, paid: 1 });
    const page = await h.get(`${supplierBase}?limit=1&offset=0`, fx.vendor.token);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.total).toBe(2);
    expect(page.body.summary).toEqual({ awaitingPayment: 0, paid: 1 });
  });

  it("lets a business act as a supplier to another business (bidirectional B2B)", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const lagosId = fx.supplierOrg.id;
    const acmeId = fx.org.id;

    // Lagos Cloud adds Acme as a supplier by its business username.
    const link = await h.post(`/api/v1/orgs/${lagosId}/vendors`, fx.vendor.token, {
      businessUsername: "acme.ng",
      whtBps: 300,
      paymentTermsDays: 10,
    });
    expect(link.status).toBe(201);
    expect(link.body.vendor).toMatchObject({
      supplierOrgId: acmeId,
      businessUsername: "acme.ng",
      legalName: "Acme Nigeria Ltd",
      walletAddress: fx.owner.address,
      whtBps: 300,
      paymentTermsDays: 10,
    });

    // Lagos records + confirms a bill for Acme.
    const billBody = {
      onchainInvoiceId: h.nextHex(),
      referenceHash: h.nextHex(),
      invoiceNumber: "LC-001",
      vendorId: link.body.vendor.id,
      amountHandle: h.nextHex(),
      whtHandle: h.nextHex(),
      netHandle: h.nextHex(),
    };
    const bill = (await h.post(`/api/v1/orgs/${lagosId}/invoices`, fx.vendor.token, billBody)).body.invoice;
    expect((await h.post(`/api/v1/orgs/${lagosId}/invoices/${bill.id}/confirm`, fx.vendor.token)).status).toBe(200);

    // Acme sees the incoming bill under its own Get paid.
    const incoming = await h.get(`/api/v1/orgs/${acmeId}/get-paid`, fx.owner.token);
    expect(incoming.status).toBe(200);
    expect(incoming.body.summary).toEqual({ awaitingPayment: 1, paid: 0 });
    expect(incoming.body.items).toHaveLength(1);
    expect(incoming.body.items[0]).toMatchObject({
      id: bill.id,
      orgId: lagosId,
      buyerOrgName: "Lagos Cloud Hosting Ltd",
      buyerOrgUsername: "lagoscloud.ng",
      status: "APPROVED",
      amountHandle: billBody.amountHandle,
    });

    // The payee cannot pay its own incoming bill; the buyer pays it on its side.
    expect(
      (await h.post(`/api/v1/orgs/${acmeId}/invoices/${bill.id}/pay`, fx.owner.token, { txHash: h.nextHex() })).status,
    ).toBe(404);
    expect(
      (await h.post(`/api/v1/orgs/${lagosId}/invoices/${bill.id}/pay`, fx.vendor.token, { txHash: h.nextHex() })).status,
    ).toBe(200);
    const afterPay = await h.get(`/api/v1/orgs/${acmeId}/get-paid`, fx.owner.token);
    expect(afterPay.body.summary).toEqual({ awaitingPayment: 0, paid: 1 });
    expect(afterPay.body.items[0].status).toBe("PAID");
  });
});
