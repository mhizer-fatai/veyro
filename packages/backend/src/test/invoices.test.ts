import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness.js";
import { invoiceBody, isoInDays, setupOrg, type OrgFixture } from "./flows.js";

const harnesses: Harness[] = [];
async function newHarness(): Promise<Harness> {
  const h = await createHarness();
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

const RANDOM_UUID = "00000000-0000-4000-8000-000000000000";

async function createDraft(h: Harness, fx: OrgFixture, overrides: Record<string, unknown> = {}, maker = fx.ops) {
  const res = await h.post(`/api/v1/orgs/${fx.org.id}/invoices`, maker.token, invoiceBody(h, fx, overrides));
  if (res.status !== 201) throw new Error(`createDraft failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body.invoice;
}

async function submitDraft(h: Harness, fx: OrgFixture, invoiceId: string, maker = fx.ops) {
  const res = await h.post(`/api/v1/orgs/${fx.org.id}/invoices/${invoiceId}/submit`, maker.token);
  if (res.status !== 200) throw new Error(`submitDraft failed (${res.status}): ${JSON.stringify(res.body)}`);
  return res.body as { invoice: any; approval: any };
}

async function approvedInvoice(h: Harness, fx: OrgFixture, overrides: Record<string, unknown> = {}, maker = fx.ops) {
  const invoice = await createDraft(h, fx, overrides, maker);
  const { approval } = await submitDraft(h, fx, invoice.id, maker);
  const decided = await h.post(`/api/v1/orgs/${fx.org.id}/approvals/${approval.id}/decision`, fx.approver.token, {
    decision: "APPROVE",
    note: "Invoice verified",
  });
  if (decided.status !== 200) throw new Error(`approvedInvoice failed (${decided.status}): ${JSON.stringify(decided.body)}`);
  return { invoice, approvalId: approval.id, decided: decided.body };
}

describe("invoice drafts, attachments and validation", () => {
  it("creates a DRAFT invoice with handles only, defaults WHT from the vendor, and enforces role + tenant rules", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // Minimal body: WHT defaults to the vendor's rate, optional fields stay null.
    const minimal = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.ops.token, {
      onchainInvoiceId: h.nextHex(),
      referenceHash: h.nextHex(),
      invoiceNumber: "INV-MIN-001",
      vendorId: fx.vendorRec.id,
    });
    expect(minimal.status).toBe(201);
    const inv = minimal.body.invoice;
    expect(inv).toMatchObject({
      orgId,
      vendorId: fx.vendorRec.id,
      invoiceNumber: "INV-MIN-001",
      poNumber: null,
      dueDate: null,
      whtBps: 500,
      status: "DRAFT",
      amountHandle: null,
      whtHandle: null,
      netHandle: null,
      attachmentSha256: null,
      createdBy: fx.ops.userId,
      approvedBy: null,
      txHashCreated: null,
      txHashPaid: null,
      txHashCancelled: null,
      paidAt: null,
    });
    expect(inv.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Object.keys(inv)).not.toContain("amount");
    expect(Object.keys(inv)).not.toContain("amountPlaintext");

    // Full body: handles, PO, due date, explicit WHT override.
    const full = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.owner.token,
      invoiceBody(h, fx, { invoiceNumber: "INV-FULL-002", poNumber: "PO-77", dueDate: "2027-03-01", whtBps: 750 }),
    );
    expect(full.status).toBe(201);
    expect(full.body.invoice).toMatchObject({
      invoiceNumber: "INV-FULL-002",
      poNumber: "PO-77",
      dueDate: "2027-03-01",
      whtBps: 750,
      createdBy: fx.owner.userId,
      status: "DRAFT",
    });
    expect(full.body.invoice.amountHandle).toMatch(/^0x[0-9a-f]{64}$/);
    expect(full.body.invoice.referenceHash).toMatch(/^0x[0-9a-f]{64}$/);

    // Duplicate invoice number and duplicate on-chain id both conflict.
    const dupNumber = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, { invoiceNumber: "INV-MIN-001" }),
    );
    expect(dupNumber.status).toBe(409);
    expect(dupNumber.body.message).toBe("An invoice with this number or on-chain invoice id already exists");
    const dupOnchain = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, { onchainInvoiceId: inv.onchainInvoiceId }),
    );
    expect(dupOnchain.status).toBe(409);

    // Only OWNER / OPS_ADMIN makers can create invoices.
    for (const actor of [fx.approver, fx.employee, fx.vendor]) {
      const res = await h.post(`/api/v1/orgs/${orgId}/invoices`, actor.token, invoiceBody(h, fx));
      expect(res.status).toBe(403);
    }

    // Unknown vendor in this org → 404; vendor belonging to another org → 404 (tenant isolation).
    const unknownVendor = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, { vendorId: RANDOM_UUID }),
    );
    expect(unknownVendor.status).toBe(404);
    expect(unknownVendor.body.message).toBe("Vendor not found");

    const org2 = (await h.post("/api/v1/orgs", fx.stranger.token, { name: "Other Org" })).body.organization;
    const otherVendor = (
      await h.post(`/api/v1/orgs/${org2.id}/vendors`, fx.stranger.token, {
        legalName: "Other Vendor Ltd",
        walletAddress: `0x${"12".repeat(20)}`,
      })
    ).body.vendor;
    const crossTenant = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, { vendorId: otherVendor.id }),
    );
    expect(crossTenant.status).toBe(404);

    // Suspended vendor → cannot receive new invoices.
    await h.patch(`/api/v1/orgs/${orgId}/vendors/${fx.vendorRec.id}`, fx.ops.token, { status: "SUSPENDED" });
    const suspended = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.ops.token, invoiceBody(h, fx));
    expect(suspended.status).toBe(400);
    expect(suspended.body.message).toBe("Vendor is not active");
    await h.patch(`/api/v1/orgs/${orgId}/vendors/${fx.vendorRec.id}`, fx.ops.token, { status: "ACTIVE" });

    // Schema validation: bad handles / missing fields / bad dates.
    for (const bad of [
      { ...invoiceBody(h, fx), onchainInvoiceId: "0x1234" },
      { ...invoiceBody(h, fx), referenceHash: `0x${"AB".repeat(32)}` },
      { ...invoiceBody(h, fx), invoiceNumber: "   " },
      { ...invoiceBody(h, fx), dueDate: "15/02/2027" },
      { ...invoiceBody(h, fx), whtBps: 10001 },
      { ...invoiceBody(h, fx), vendorId: "not-a-uuid" },
    ]) {
      const res = await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.ops.token, bad);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("bad_request");
    }
  });

  it("stores E2EE attachments as opaque bytes and enforces strict base64, 12-byte IV and 5 MiB limits", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const ciphertext = Buffer.from("this-is-an-opaque-aes-256-gcm-ciphertext-blob", "utf8");
    const iv = Buffer.alloc(12, 7);
    const sha256 = h.nextHex();
    const created = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, {
        invoiceNumber: "INV-ATT-001",
        attachment: {
          ciphertextBase64: ciphertext.toString("base64"),
          ivBase64: iv.toString("base64"),
          sha256,
        },
      }),
    );
    expect(created.status).toBe(201);
    expect(created.body.invoice.attachmentSha256).toBe(sha256);

    // Detail embeds the attachment; list does NOT.
    const detail = await h.get(`/api/v1/orgs/${orgId}/invoices/${created.body.invoice.id}`, fx.approver.token);
    expect(detail.status).toBe(200);
    expect(detail.body.invoice.attachment).toEqual({
      ciphertextBase64: ciphertext.toString("base64"),
      ivBase64: iv.toString("base64"),
      sha256,
    });
    const list = await h.get(`/api/v1/orgs/${orgId}/invoices`, fx.approver.token);
    expect(list.body.items[0].attachment).toBeUndefined();
    expect(list.body.items[0].attachmentSha256).toBe(sha256);

    // An invoice without an attachment returns attachment: null.
    const plain = await createDraft(h, fx, { invoiceNumber: "INV-ATT-002" });
    const plainDetail = await h.get(`/api/v1/orgs/${orgId}/invoices/${plain.id}`, fx.approver.token);
    expect(plainDetail.body.invoice.attachment).toBeNull();

    const validAttachment = {
      ciphertextBase64: ciphertext.toString("base64"),
      ivBase64: iv.toString("base64"),
      sha256,
    };

    // Non-base64 ciphertext → 400.
    const badBase64 = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, { attachment: { ...validAttachment, ciphertextBase64: "not valid base64!!" } }),
    );
    expect(badBase64.status).toBe(400);
    expect(badBase64.body.message).toBe("attachment.ciphertextBase64 must be valid base64");

    // Invalid IV base64 → 400 with the IV field name.
    const badIvBase64 = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, { attachment: { ...validAttachment, ivBase64: "????" } }),
    );
    expect(badIvBase64.status).toBe(400);
    expect(badIvBase64.body.message).toBe("attachment.ivBase64 must be valid base64");

    // 16-byte IV instead of 12-byte AES-GCM nonce → 400.
    const longIv = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, { attachment: { ...validAttachment, ivBase64: Buffer.alloc(16, 1).toString("base64") } }),
    );
    expect(longIv.status).toBe(400);
    expect(longIv.body.message).toBe("attachment IV must be 12 bytes (AES-256-GCM)");

    // Empty ciphertext is rejected (schema min(1)).
    const emptyCipher = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, { attachment: { ...validAttachment, ciphertextBase64: "" } }),
    );
    expect(emptyCipher.status).toBe(400);

    // 5 MiB + 1 byte ciphertext gets past the HTTP body limit but is rejected by the size guard.
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41);
    const tooBig = await h.post(
      `/api/v1/orgs/${orgId}/invoices`,
      fx.ops.token,
      invoiceBody(h, fx, {
        attachment: { ...validAttachment, ciphertextBase64: oversized.toString("base64") },
      }),
    );
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.message).toBe("attachment exceeds 5 MiB limit");
  });
});

describe("invoice listing and isolation", () => {
  it("filters by status and vendor, paginates, and restricts reads to directory roles", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const a = await createDraft(h, fx, { invoiceNumber: "INV-LIST-A" });
    const b = await createDraft(h, fx, { invoiceNumber: "INV-LIST-B" });
    const c = await createDraft(h, fx, { invoiceNumber: "INV-LIST-C" });
    await submitDraft(h, fx, b.id);

    const secondVendor = (
      await h.post(`/api/v1/orgs/${orgId}/vendors`, fx.ops.token, {
        legalName: "Abuja Data Centre Ltd",
        walletAddress: `0x${"34".repeat(20)}`,
        whtBps: 300,
      })
    ).body.vendor;
    const d = await createDraft(h, fx, { invoiceNumber: "INV-LIST-D", vendorId: secondVendor.id });

    const all = await h.get(`/api/v1/orgs/${orgId}/invoices`, fx.approver.token);
    expect(all.status).toBe(200);
    expect(all.body).toMatchObject({ total: 4, limit: 50, offset: 0 });
    expect(all.body.items.map((i: any) => i.id).sort()).toEqual([a.id, b.id, c.id, d.id].sort());
    expect(all.body.items[0]).not.toHaveProperty("attachment");

    const pending = await h.get(`/api/v1/orgs/${orgId}/invoices?status=PENDING_APPROVAL`, fx.approver.token);
    expect(pending.body.total).toBe(1);
    expect(pending.body.items[0].id).toBe(b.id);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices?status=PAID`, fx.approver.token)).body.total).toBe(0);

    const byVendor = await h.get(`/api/v1/orgs/${orgId}/invoices?vendorId=${secondVendor.id}`, fx.approver.token);
    expect(byVendor.body.total).toBe(1);
    expect(byVendor.body.items[0].id).toBe(d.id);

    const page = await h.get(`/api/v1/orgs/${orgId}/invoices?limit=2&offset=1`, fx.approver.token);
    expect(page.body).toMatchObject({ total: 4, limit: 2, offset: 1 });
    expect(page.body.items).toHaveLength(2);

    for (const bad of ["?status=BOGUS", "?vendorId=nope", "?limit=500", "?offset=-1"]) {
      expect((await h.get(`/api/v1/orgs/${orgId}/invoices${bad}`, fx.approver.token)).status).toBe(400);
    }

    // Workers, vendors and strangers cannot use the org invoice register.
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices`, fx.employee.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices`, fx.vendor.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices`, fx.stranger.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${a.id}`, fx.employee.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${RANDOM_UUID}`, fx.approver.token)).status).toBe(404);

    // Cross-org reads 404.
    const org2 = (await h.post("/api/v1/orgs", fx.stranger.token, { name: "Isolation Ltd" })).body.organization;
    expect((await h.get(`/api/v1/orgs/${org2.id}/invoices/${a.id}`, fx.stranger.token)).status).toBe(404);
    expect((await h.get(`/api/v1/orgs/${org2.id}/invoices`, fx.stranger.token)).body.total).toBe(0);
  });
});

describe("invoice maker-checker workflow", () => {
  it("drives DRAFT → PENDING_APPROVAL → APPROVED → PAID, blocks self-approval and enforces maker ownership", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const ops2 = await h.signIn("ops2");
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/members`, fx.owner.token, { walletAddress: ops2.address, role: "OPS_ADMIN" }))
        .status,
    ).toBe(201);

    // OWNER creates so the maker-conflict rule is exercised.
    const invoice = await createDraft(h, fx, { invoiceNumber: "INV-FLOW-001" }, fx.owner);

    // Paying before approval is blocked.
    const payDraft = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/pay`, fx.ops.token, {
      txHash: h.nextHex(),
    });
    expect(payDraft.status).toBe(409);
    expect(payDraft.body.message).toBe("Only APPROVED invoices can be paid (current status: DRAFT)");

    // Submit → pending approval.
    const submitted = await submitDraft(h, fx, invoice.id, fx.owner);
    expect(submitted.invoice.status).toBe("PENDING_APPROVAL");
    expect(submitted.approval).toMatchObject({
      orgId,
      entityType: "INVOICE",
      entityId: invoice.id,
      step: 1,
      requiredRole: "APPROVER",
      status: "PENDING",
      approverUserId: null,
    });
    const approvalId = submitted.approval.id;

    // Double submit → 409.
    const resubmit = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/submit`, fx.owner.token);
    expect(resubmit.status).toBe(409);
    expect(resubmit.body.message).toMatch(/Only DRAFT invoices can be submitted/);

    // Maker (OWNER) cannot decide their own request; OPS_ADMIN is not a checker.
    const selfDecision = await h.post(`/api/v1/orgs/${orgId}/approvals/${approvalId}/decision`, fx.owner.token, {
      decision: "APPROVE",
    });
    expect(selfDecision.status).toBe(403);
    expect(selfDecision.body.message).toBe("Maker cannot approve or reject their own request");
    const opsDecision = await h.post(`/api/v1/orgs/${orgId}/approvals/${approvalId}/decision`, fx.ops.token, {
      decision: "APPROVE",
    });
    expect(opsDecision.status).toBe(403);

    // Approval inbox enrichment.
    const inbox = await h.get(`/api/v1/orgs/${orgId}/approvals?status=PENDING&entityType=INVOICE`, fx.approver.token);
    expect(inbox.body.total).toBe(1);
    expect(inbox.body.items[0]).toMatchObject({
      id: approvalId,
      entityType: "INVOICE",
      entity: {
        label: "INV-FLOW-001",
        status: "PENDING_APPROVAL",
        onchainId: invoice.onchainInvoiceId,
        createdBy: fx.owner.userId,
      },
    });

    // An OPS_ADMIN who did not create the invoice cannot advance it.
    const otherSubmit = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/submit`, ops2.token);
    expect(otherSubmit.status).toBe(403);
    expect(otherSubmit.body.message).toBe("Only the maker who created this invoice can perform this action");

    // Approver rejects → invoice returns to DRAFT; a re-submit creates a new approval.
    const rejected = await h.post(`/api/v1/orgs/${orgId}/approvals/${approvalId}/decision`, fx.approver.token, {
      decision: "REJECT",
      note: "Missing PO reference",
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({
      entityType: "INVOICE",
      entityId: invoice.id,
      entityStatus: "DRAFT",
      approval: { id: approvalId, status: "REJECTED", note: "Missing PO reference", approverUserId: fx.approver.userId },
    });
    const afterReject = await h.get(`/api/v1/orgs/${orgId}/invoices/${invoice.id}`, fx.approver.token);
    expect(afterReject.body.invoice).toMatchObject({ status: "DRAFT", approvedBy: null });

    const resubmitted = await submitDraft(h, fx, invoice.id, fx.owner);
    const approval2 = resubmitted.approval;
    expect(approval2.id).not.toBe(approvalId);

    const approved = await h.post(`/api/v1/orgs/${orgId}/approvals/${approval2.id}/decision`, fx.approver.token, {
      decision: "APPROVE",
      note: "Invoice verified",
    });
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({
      entityType: "INVOICE",
      entityId: invoice.id,
      entityStatus: "APPROVED",
      approval: { id: approval2.id, status: "APPROVED", approverUserId: fx.approver.userId, note: "Invoice verified" },
    });
    const afterApprove = await h.get(`/api/v1/orgs/${orgId}/invoices/${invoice.id}`, fx.approver.token);
    expect(afterApprove.body.invoice).toMatchObject({ status: "APPROVED", approvedBy: fx.approver.userId });

    // Deciding twice → 409.
    const decideAgain = await h.post(`/api/v1/orgs/${orgId}/approvals/${approval2.id}/decision`, fx.approver.token, {
      decision: "REJECT",
    });
    expect(decideAgain.status).toBe(409);
    expect(decideAgain.body.message).toBe("Approval has already been approved");

    // Only OWNER / OPS_ADMIN makers can record payment.
    const payByApprover = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/pay`, fx.approver.token, {
      txHash: h.nextHex(),
    });
    expect(payByApprover.status).toBe(403);

    const payTx = h.nextHex();
    const paid = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/pay`, fx.ops.token, { txHash: payTx });
    expect(paid.status).toBe(200);
    expect(paid.body.invoice).toMatchObject({ status: "PAID", txHashPaid: payTx });
    expect(paid.body.invoice.paidAt).toBeTruthy();

    // Terminal state: cannot pay twice, cancel, or submit.
    const payAgain = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/pay`, fx.ops.token, {
      txHash: h.nextHex(),
    });
    expect(payAgain.status).toBe(409);
    expect(payAgain.body.message).toBe("Only APPROVED invoices can be paid (current status: PAID)");
    const cancelPaid = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/cancel`, fx.owner.token);
    expect(cancelPaid.status).toBe(409);
    expect(cancelPaid.body.message).toBe("Invoice cannot be cancelled from status PAID");
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/submit`, fx.owner.token)).status).toBe(409);

    // Vendor sees the paid invoice in /me/invoices with the org + vendor labels.
    const myInvoices = await h.get("/api/v1/me/invoices", fx.vendor.token);
    expect(myInvoices.status).toBe(200);
    expect(myInvoices.body.items).toHaveLength(1);
    expect(myInvoices.body.items[0]).toMatchObject({
      id: invoice.id,
      status: "PAID",
      txHashPaid: payTx,
      orgName: "Acme Nigeria Ltd",
      vendorLegalName: "Lagos Cloud Hosting Ltd",
    });
    expect(myInvoices.body.items[0].paidAt).toBeTruthy();

    // Another vendor wallet sees nothing.
    const vendor2 = await h.signInKey(`0x${"22".repeat(31)}0a` as `0x${string}`);
    expect((await h.get("/api/v1/me/invoices", vendor2.token)).body.items).toEqual([]);

    // Audit trail.
    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?entityId=${invoice.id}&limit=100`, fx.owner.token);
    const actions = audit.body.items.map((item: any) => item.action);
    for (const expected of ["INVOICE_CREATED", "INVOICE_SUBMITTED", "APPROVAL_REJECTED", "APPROVAL_APPROVED", "INVOICE_PAID"]) {
      expect(actions).toContain(expected);
    }
  });

  it("cancels invoices from DRAFT / PENDING_APPROVAL / APPROVED, auto-rejects pending approvals and respects maker ownership", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const ops2 = await h.signIn("ops2");
    await h.post(`/api/v1/orgs/${orgId}/members`, fx.owner.token, { walletAddress: ops2.address, role: "OPS_ADMIN" });

    // DRAFT cancelled by its OPS_ADMIN maker, with an optional tx hash.
    const draft = await createDraft(h, fx, { invoiceNumber: "INV-CAN-001" });
    const cancelTx = h.nextHex();
    const cancelledDraft = await h.post(`/api/v1/orgs/${orgId}/invoices/${draft.id}/cancel`, fx.ops.token, {
      txHash: cancelTx,
    });
    expect(cancelledDraft.status).toBe(200);
    expect(cancelledDraft.body.invoice).toMatchObject({ status: "CANCELLED", txHashCancelled: cancelTx });
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${draft.id}/cancel`, fx.ops.token)).status).toBe(409);
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${draft.id}/submit`, fx.ops.token)).status).toBe(409);

    // PENDING_APPROVAL cancelled by maker → pending approval auto-rejected.
    const pending = await createDraft(h, fx, { invoiceNumber: "INV-CAN-002" });
    const sub = await submitDraft(h, fx, pending.id);

    // A different OPS_ADMIN cannot cancel someone else's invoice; approvers cannot cancel at all.
    const otherCancel = await h.post(`/api/v1/orgs/${orgId}/invoices/${pending.id}/cancel`, ops2.token);
    expect(otherCancel.status).toBe(403);
    expect(otherCancel.body.message).toBe("Only the maker who created this invoice can perform this action");
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${pending.id}/cancel`, fx.approver.token)).status).toBe(403);

    const cancelledPending = await h.post(`/api/v1/orgs/${orgId}/invoices/${pending.id}/cancel`, fx.ops.token);
    expect(cancelledPending.status).toBe(200);
    expect(cancelledPending.body.invoice.status).toBe("CANCELLED");
    expect(cancelledPending.body.invoice.txHashCancelled).toBeNull();

    const rejectedList = await h.get(
      `/api/v1/orgs/${orgId}/approvals?entityId=${pending.id}&status=REJECTED`,
      fx.owner.token,
    );
    expect(rejectedList.body.total).toBe(1);
    expect(rejectedList.body.items[0]).toMatchObject({
      id: sub.approval.id,
      status: "REJECTED",
      note: "Invoice cancelled",
      approverUserId: null,
    });
    expect(rejectedList.body.items[0].decidedAt).toBeTruthy();

    // APPROVED invoice cancelled; OWNER may cancel an invoice created by an OPS_ADMIN.
    const { invoice: approved } = await approvedInvoice(h, fx, { invoiceNumber: "INV-CAN-004" });
    const cancelledApproved = await h.post(`/api/v1/orgs/${orgId}/invoices/${approved.id}/cancel`, fx.owner.token);
    expect(cancelledApproved.status).toBe(200);
    expect(cancelledApproved.body.invoice.status).toBe("CANCELLED");
    const payCancelled = await h.post(`/api/v1/orgs/${orgId}/invoices/${approved.id}/pay`, fx.ops.token, {
      txHash: h.nextHex(),
    });
    expect(payCancelled.status).toBe(409);

    // CANCELLED / missing invoices.
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${RANDOM_UUID}/cancel`, fx.ops.token)).status).toBe(404);
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/not-a-uuid/cancel`, fx.ops.token)).status).toBe(400);

    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?action=INVOICE_CANCELLED&limit=100`, fx.owner.token);
    expect(audit.body.total).toBe(3);
  });
});

describe("invoice batch settlement", () => {
  it("settles several APPROVED invoices atomically, rolling back when any invoice is not APPROVED", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const { invoice: a } = await approvedInvoice(h, fx, { invoiceNumber: "INV-BATCH-A" });
    const { invoice: b } = await approvedInvoice(h, fx, { invoiceNumber: "INV-BATCH-B" });
    const c = await createDraft(h, fx, { invoiceNumber: "INV-BATCH-C" });

    // Validation.
    for (const bad of [
      { invoiceIds: [], txHash: h.nextHex() },
      { invoiceIds: [a.id], txHash: "0x1234" },
      { invoiceIds: Array.from({ length: 51 }, () => a.id), txHash: h.nextHex() },
    ]) {
      expect((await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.ops.token, bad)).status).toBe(400);
    }
    const dupIds = await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.ops.token, {
      invoiceIds: [a.id, a.id],
      txHash: h.nextHex(),
    });
    expect(dupIds.status).toBe(400);
    expect(dupIds.body.message).toBe("invoiceIds contains duplicates");

    // Only makers (OWNER / OPS_ADMIN) can settle batches.
    expect(
      (
        await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.approver.token, {
          invoiceIds: [a.id],
          txHash: h.nextHex(),
        })
      ).status,
    ).toBe(403);

    // Unknown invoice → 404 and nothing is paid.
    const missing = await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.ops.token, {
      invoiceIds: [a.id, RANDOM_UUID],
      txHash: h.nextHex(),
    });
    expect(missing.status).toBe(404);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${a.id}`, fx.owner.token)).body.invoice.status).toBe("APPROVED");

    // One DRAFT invoice poisons the batch → 409 with the invoice number, and the rollback leaves A/B APPROVED.
    const mixed = await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.ops.token, {
      invoiceIds: [a.id, b.id, c.id],
      txHash: h.nextHex(),
    });
    expect(mixed.status).toBe(409);
    expect(mixed.body.message).toBe("Invoice INV-BATCH-C is DRAFT; all invoices in a batch must be APPROVED");
    for (const inv of [a, b]) {
      const current = await h.get(`/api/v1/orgs/${orgId}/invoices/${inv.id}`, fx.owner.token);
      expect(current.body.invoice).toMatchObject({ status: "APPROVED", txHashPaid: null, paidAt: null });
    }

    // Happy path: A + B settled in one transaction.
    const batchTx = h.nextHex();
    const paid = await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.ops.token, {
      invoiceIds: [a.id, b.id],
      txHash: batchTx,
    });
    expect(paid.status).toBe(200);
    expect(paid.body.invoices).toHaveLength(2);
    expect(paid.body.invoices.map((i: any) => i.id).sort()).toEqual([a.id, b.id].sort());
    for (const inv of paid.body.invoices) {
      expect(inv).toMatchObject({ status: "PAID", txHashPaid: batchTx });
      expect(inv.paidAt).toBeTruthy();
    }
    expect(paid.body.invoices[0].paidAt).toBe(paid.body.invoices[1].paidAt);

    // Re-settling the same invoices → 409 (no longer APPROVED).
    const replay = await h.post(`/api/v1/orgs/${orgId}/invoices/batch-pay`, fx.ops.token, {
      invoiceIds: [a.id, b.id],
      txHash: h.nextHex(),
    });
    expect(replay.status).toBe(409);
    expect(replay.body.message).toMatch(/is PAID; all invoices in a batch must be APPROVED/);

    // Batch audit entry.
    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?action=INVOICES_BATCH_PAID`, fx.owner.token);
    expect(audit.body.total).toBe(1);
    expect(audit.body.items[0].metadata).toMatchObject({ count: 2, txHash: batchTx, invoiceIds: [a.id, b.id] });
    expect(audit.body.items[0].entityId).toBeNull();

    // Vendor's /me/invoices lists every invoice for their wallet: the two PAID ones plus the untouched DRAFT.
    const vendorInvoices = await h.get("/api/v1/me/invoices", fx.vendor.token);
    const byId = Object.fromEntries(vendorInvoices.body.items.map((i: any) => [i.id, i]));
    expect(Object.keys(byId).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(byId[a.id]).toMatchObject({ status: "PAID", txHashPaid: batchTx });
    expect(byId[b.id]).toMatchObject({ status: "PAID", txHashPaid: batchTx });
    expect(byId[c.id]).toMatchObject({ status: "DRAFT", txHashPaid: null });
  });
});

describe("invoice selective disclosure (vendor)", () => {
  it("lets only the vendor disclose a PAID invoice within the 365-day window and revoke it", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const { invoice } = await approvedInvoice(h, fx, { invoiceNumber: "INV-DISC-001" });

    // Not PAID yet → 409 (even for the vendor).
    const early = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`, fx.vendor.token, {
      onchainGrantId: h.nextHex(),
      viewerWallet: fx.auditor.address,
      expiresAt: isoInDays(30),
    });
    expect(early.status).toBe(409);
    expect(early.body.message).toBe("Invoice disclosure can only be granted after the invoice is PAID");

    // Pay the invoice.
    const payTx = h.nextHex();
    expect((await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/pay`, fx.ops.token, { txHash: payTx })).status).toBe(200);

    // Non-vendor members cannot disclose the vendor's invoice.
    for (const actor of [fx.owner, fx.ops, fx.approver]) {
      const res = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`, actor.token, {
        onchainGrantId: h.nextHex(),
        viewerWallet: fx.auditor.address,
        expiresAt: isoInDays(30),
      });
      expect(res.status).toBe(403);
      expect(res.body.message).toBe("Only the invoice vendor can grant disclosure for this invoice");
    }
    // Strangers cannot reach the route at all.
    expect(
      (
        await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`, fx.stranger.token, {
          onchainGrantId: h.nextHex(),
          viewerWallet: fx.auditor.address,
          expiresAt: isoInDays(30),
        })
      ).status,
    ).toBe(403);

    // Vendor grants to the auditor's wallet (their own separate SIWE identity).
    const grantTx = h.nextHex();
    const grantPayload = {
      onchainGrantId: h.nextHex(),
      viewerWallet: fx.auditor.address,
      label: "Q1 audit sample",
      expiresAt: isoInDays(90),
      txHashGranted: grantTx,
    };
    const granted = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`, fx.vendor.token, grantPayload);
    expect(granted.status).toBe(201);
    const grant = granted.body.disclosure;
    expect(grant).toMatchObject({
      orgId,
      onchainGrantId: grantPayload.onchainGrantId,
      entityType: "INVOICE",
      entityId: invoice.id,
      grantorWallet: fx.vendor.address,
      viewerWallet: fx.auditor.address,
      label: "Q1 audit sample",
      txHashGranted: grantTx,
      txHashRevoked: null,
      revokedAt: null,
    });
    expect(new Date(grant.expiresAt).getTime()).toBe(new Date(grantPayload.expiresAt).getTime());

    // Self-view, expired and over-365-day windows are rejected.
    const selfView = await h.post(
      `/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`,
      fx.vendor.token,
      { ...grantPayload, onchainGrantId: h.nextHex(), viewerWallet: fx.vendor.address },
    );
    expect(selfView.status).toBe(400);
    expect(selfView.body.message).toBe("viewerWallet must differ from the grantor wallet");

    const past = await h.post(
      `/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`,
      fx.vendor.token,
      { ...grantPayload, onchainGrantId: h.nextHex(), expiresAt: isoInDays(-2) },
    );
    expect(past.status).toBe(400);
    expect(past.body.message).toBe("expiresAt must be in the future");

    const tooLong = await h.post(
      `/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`,
      fx.vendor.token,
      { ...grantPayload, onchainGrantId: h.nextHex(), expiresAt: isoInDays(400) },
    );
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.message).toBe("Disclosure duration cannot exceed 365 days");

    const duplicate = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`, fx.vendor.token, grantPayload);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe("A disclosure with this on-chain grant id already exists");

    // Unknown invoice → 404.
    expect(
      (
        await h.post(
          `/api/v1/orgs/${orgId}/invoices/${RANDOM_UUID}/disclosures`,
          fx.vendor.token,
          { ...grantPayload, onchainGrantId: h.nextHex() },
        )
      ).status,
    ).toBe(404);

    // Wallet-scoped views: vendor sees it under granted; auditor sees it under shared while active.
    const vendorView = await h.get("/api/v1/me/disclosures", fx.vendor.token);
    expect(vendorView.body.granted.map((d: any) => d.id)).toEqual([grant.id]);
    expect(vendorView.body.shared).toEqual([]);
    const auditorView = await h.get("/api/v1/me/disclosures", fx.auditor.token);
    expect(auditorView.body.shared.map((d: any) => d.id)).toEqual([grant.id]);
    expect(auditorView.body.granted).toEqual([]);

    // Listings.
    const orgList = await h.get(`/api/v1/orgs/${orgId}/disclosures?entityType=INVOICE`, fx.owner.token);
    expect(orgList.status).toBe(200);
    expect(orgList.body.total).toBe(1);
    expect(orgList.body.items[0].id).toBe(grant.id);
    const invoiceList = await h.get(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`, fx.approver.token);
    expect(invoiceList.status).toBe(200);
    expect(invoiceList.body.total).toBe(1);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`, fx.employee.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/disclosures`, fx.vendor.token)).status).toBe(403);

    // Only the grantor (vendor) can revoke.
    expect((await h.post(`/api/v1/orgs/${orgId}/disclosures/${grant.id}/revoke`, fx.owner.token)).status).toBe(403);
    expect((await h.post(`/api/v1/orgs/${orgId}/disclosures/${grant.id}/revoke`, fx.auditor.token)).status).toBe(403);
    const revokeTx = h.nextHex();
    const revoked = await h.post(`/api/v1/orgs/${orgId}/disclosures/${grant.id}/revoke`, fx.vendor.token, {
      txHashRevoked: revokeTx,
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body.disclosure).toMatchObject({ txHashRevoked: revokeTx });
    expect(revoked.body.disclosure.revokedAt).toBeTruthy();
    expect((await h.get("/api/v1/me/disclosures", fx.auditor.token)).body.shared).toEqual([]);

    // Audit log.
    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?entityId=${invoice.id}&limit=100`, fx.owner.token);
    const actions = audit.body.items.map((item: any) => item.action);
    expect(actions).toContain("DISCLOSURE_GRANTED");
    expect(actions).toContain("DISCLOSURE_REVOKED");
  });
});
