import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness.js";
import {
  isoInDays,
  payrollRunBody,
  payslipInput,
  runExecutedPayroll,
  setupOrg,
  type OrgFixture,
} from "./flows.js";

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

describe("payroll run drafts", () => {
  it("creates a DRAFT run with encrypted-handle payslips only and rejects invalid payloads", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const payslips = [
      payslipInput(h, { employeeId: fx.employeeRec.id, walletAddress: fx.employee.address, taxBps: 700 }),
      payslipInput(h, { walletAddress: fx.stranger.address, taxBps: 0 }),
    ];
    const body = payrollRunBody(h, fx, { payslips, label: "January 2027 payroll" });

    const created = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, body);
    expect(created.status).toBe(201);
    const { run, payslips: stored } = created.body;
    expect(run).toMatchObject({
      orgId,
      onchainRunId: body.onchainRunId,
      label: "January 2027 payroll",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      status: "DRAFT",
      createdBy: fx.ops.userId,
      approvedBy: null,
      budgetPassed: null,
      totalGrossHandle: null,
      txHashExecuted: null,
      txHashCancelled: null,
    });
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({
      runId: run.id,
      employeeId: fx.employeeRec.id,
      walletAddress: fx.employee.address,
      position: 0,
      taxBps: 700,
      grossHandle: payslips[0]!.grossHandle,
      taxHandle: payslips[0]!.taxHandle,
      netHandle: payslips[0]!.netHandle,
    });
    expect(stored[1]).toMatchObject({
      runId: run.id,
      employeeId: null,
      walletAddress: fx.stranger.address,
      position: 1,
      taxBps: 0,
    });

    // The stored record contains handles only — no plaintext monetary columns.
    expect(Object.keys(run)).not.toContain("grossAmount");
    expect(Object.keys(stored[0])).not.toContain("grossAmount");

    // Duplicate on-chain id → 409.
    const duplicate = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, body);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.message).toBe("A payroll run with this on-chain run id already exists");

    // Duplicate wallet in the same run → 400.
    const dupWallet = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs`,
      fx.ops.token,
      payrollRunBody(h, fx, {
        payslips: [
          payslipInput(h, { walletAddress: fx.employee.address }),
          payslipInput(h, { walletAddress: fx.employee.address }),
        ],
      }),
    );
    expect(dupWallet.status).toBe(400);
    expect(dupWallet.body.message).toMatch(/Duplicate wallet/);

    // More than 12 payslips → 400 (MAX_BATCH_SIZE = 12 matches the contract).
    const thirteen = Array.from({ length: 13 }, () => payslipInput(h));
    const tooMany = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, payrollRunBody(h, fx, { payslips: thirteen }));
    expect(tooMany.status).toBe(400);

    // Handles must be lowercase 0x-prefixed 32-byte hex.
    const upperHandle = payslipInput(h);
    upperHandle.grossHandle = `0x${"AB".repeat(32)}`;
    const badHandle = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, payrollRunBody(h, fx, { payslips: [upperHandle] }));
    expect(badHandle.status).toBe(400);

    // Payslip wallet must match the referenced directory employee.
    const mismatch = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs`,
      fx.ops.token,
      payrollRunBody(h, fx, {
        payslips: [payslipInput(h, { employeeId: fx.employeeRec.id, walletAddress: fx.stranger.address })],
      }),
    );
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.message).toMatch(/does not match employee/);

    // Unknown employee → 404.
    const unknownEmployee = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs`,
      fx.ops.token,
      payrollRunBody(h, fx, { payslips: [payslipInput(h, { employeeId: RANDOM_UUID })] }),
    );
    expect(unknownEmployee.status).toBe(404);

    // Period ordering.
    const badPeriod = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs`,
      fx.ops.token,
      payrollRunBody(h, fx, { periodStart: "2027-02-01", periodEnd: "2027-01-01" }),
    );
    expect(badPeriod.status).toBe(400);
    expect(badPeriod.body.message).toBe("periodStart must be on or before periodEnd");

    // Only OWNER / OPS_ADMIN makers can create runs.
    for (const actor of [fx.approver, fx.employee, fx.vendor]) {
      const res = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, actor.token, payrollRunBody(h, fx));
      expect(res.status).toBe(403);
    }
    expect((await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.stranger.token, payrollRunBody(h, fx))).status).toBe(403);

    // Reads: directory roles can list/get, workers cannot.
    const list = await h.get(`/api/v1/orgs/${orgId}/payroll-runs?status=DRAFT`, fx.approver.token);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 1, limit: 50, offset: 0 });
    expect(list.body.items[0].id).toBe(run.id);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs?status=EXECUTED`, fx.approver.token)).body.total).toBe(0);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs?status=BOGUS`, fx.approver.token)).status).toBe(400);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs`, fx.employee.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs`, fx.stranger.token)).status).toBe(403);

    const detail = await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}`, fx.approver.token);
    expect(detail.status).toBe(200);
    expect(detail.body.run.id).toBe(run.id);
    expect(detail.body.payslips).toHaveLength(2);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${RANDOM_UUID}`, fx.approver.token)).status).toBe(404);

    const slip = await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0`, fx.approver.token);
    expect(slip.status).toBe(200);
    expect(slip.body.payslip).toMatchObject({ id: stored[0].id, grossHandle: payslips[0]!.grossHandle });
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/2`, fx.approver.token)).status).toBe(404);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/12`, fx.approver.token)).status).toBe(400);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0`, fx.employee.token)).status).toBe(403);
  });
});

describe("payroll maker-checker workflow", () => {
  it("runs DRAFT → AWAITING_APPROVAL → PENDING_BUDGET_CHECK → CERTIFIED → EXECUTED and blocks self-approval", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // OWNER acts as maker so the service-level "maker cannot decide own request" rule is exercised.
    const createRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx));
    expect(createRes.status).toBe(201);
    const { run, payslips } = createRes.body;

    // Submit (OWNER is allowed as maker).
    const submitted = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/submit`, fx.owner.token);
    expect(submitted.status).toBe(200);
    expect(submitted.body.run.status).toBe("AWAITING_APPROVAL");
    const approval = submitted.body.approval;
    expect(approval).toMatchObject({
      orgId,
      entityType: "PAYROLL_RUN",
      entityId: run.id,
      step: 1,
      requiredRole: "APPROVER",
      status: "PENDING",
      approverUserId: null,
      note: null,
      decidedAt: null,
    });

    // Cannot submit twice.
    const resubmit = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/submit`, fx.owner.token);
    expect(resubmit.status).toBe(409);
    expect(resubmit.body.message).toMatch(/Only DRAFT payroll runs/);

    // Maker cannot approve their own request (OWNER has checker role, service rejects).
    const selfApprove = await h.post(`/api/v1/orgs/${orgId}/approvals/${approval.id}/decision`, fx.owner.token, {
      decision: "APPROVE",
    });
    expect(selfApprove.status).toBe(403);
    expect(selfApprove.body.message).toBe("Maker cannot approve or reject their own request");

    // OPS_ADMIN is not a checker role at all.
    const opsDecide = await h.post(`/api/v1/orgs/${orgId}/approvals/${approval.id}/decision`, fx.ops.token, {
      decision: "APPROVE",
    });
    expect(opsDecide.status).toBe(403);
    expect(opsDecide.body.message).toContain("OWNER, APPROVER");

    // Checker inbox is enriched with the entity summary.
    const inbox = await h.get(`/api/v1/orgs/${orgId}/approvals?status=PENDING&entityType=PAYROLL_RUN`, fx.approver.token);
    expect(inbox.status).toBe(200);
    expect(inbox.body.total).toBe(1);
    expect(inbox.body.items[0]).toMatchObject({
      id: approval.id,
      status: "PENDING",
      entity: {
        label: "January 2027 payroll",
        status: "AWAITING_APPROVAL",
        onchainId: run.onchainRunId,
        createdBy: fx.owner.userId,
      },
    });

    // Approver decides.
    const decided = await h.post(`/api/v1/orgs/${orgId}/approvals/${approval.id}/decision`, fx.approver.token, {
      decision: "APPROVE",
      note: "Approved for January cycle",
    });
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({
      entityType: "PAYROLL_RUN",
      entityId: run.id,
      entityStatus: "PENDING_BUDGET_CHECK",
      approval: {
        id: approval.id,
        status: "APPROVED",
        approverUserId: fx.approver.userId,
        note: "Approved for January cycle",
      },
    });
    expect(decided.body.approval.decidedAt).toBeTruthy();

    const secondDecision = await h.post(`/api/v1/orgs/${orgId}/approvals/${approval.id}/decision`, fx.approver.token, {
      decision: "REJECT",
    });
    expect(secondDecision.status).toBe(409);
    expect(secondDecision.body.message).toBe("Approval has already been approved");
    expect((await h.get(`/api/v1/orgs/${orgId}/approvals?status=PENDING`, fx.approver.token)).body.total).toBe(0);
    expect((await h.get(`/api/v1/orgs/${orgId}/approvals?status=APPROVED`, fx.approver.token)).body.total).toBe(1);

    // Cannot execute or certify before the budget-check request is recorded.
    const executeEarly = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/execute`, fx.owner.token, {
      txHash: h.nextHex(),
    });
    expect(executeEarly.status).toBe(409);
    expect(executeEarly.body.message).toMatch(/requires a CERTIFIED run/);
    const certifyEarly = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/certify`, fx.owner.token, {
      passed: true,
      txHash: h.nextHex(),
    });
    expect(certifyEarly.status).toBe(409);
    expect(certifyEarly.body.message).toBe("requestBudgetCheck must be recorded before certifyBudget");

    // requestBudgetCheck (1 bit of public output later proves the budget).
    const budgetTx = h.nextHex();
    const budgetCheck = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/budget-check`, fx.approver.token, {
      txHash: budgetTx,
    });
    expect(budgetCheck.status).toBe(200);
    expect(budgetCheck.body.run).toMatchObject({
      status: "PENDING_BUDGET_CHECK",
      txHashBudgetRequested: budgetTx,
      budgetPassed: null,
    });
    const budgetAgain = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/budget-check`, fx.approver.token, {
      txHash: h.nextHex(),
    });
    expect(budgetAgain.status).toBe(409);
    expect(budgetAgain.body.message).toBe("Budget check has already been requested for this run");

    // certifyBudget(passed = true) → CERTIFIED.
    const certifyTx = h.nextHex();
    const budgetHandle = h.nextHex();
    const certified = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/certify`, fx.ops.token, {
      passed: true,
      txHash: certifyTx,
      withinBudgetHandle: budgetHandle,
    });
    expect(certified.status).toBe(200);
    expect(certified.body.run).toMatchObject({
      status: "CERTIFIED",
      budgetPassed: true,
      txHashBudgetCertified: certifyTx,
      withinBudgetHandle: budgetHandle,
    });
    const certifyAgain = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/certify`, fx.ops.token, {
      passed: true,
      txHash: h.nextHex(),
    });
    expect(certifyAgain.status).toBe(409);
    expect(certifyAgain.body.message).toBe("certifyBudget requires status PENDING_BUDGET_CHECK (current status: CERTIFIED)");

    // executePayrollRun.
    const executeTx = h.nextHex();
    const escrowHandle = h.nextHex();
    const netHandle = h.nextHex();
    const taxHandle = h.nextHex();
    const executed = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/execute`, fx.owner.token, {
      txHash: executeTx,
      taxEscrowHandle: escrowHandle,
      totalNetHandle: netHandle,
      totalTaxHandle: taxHandle,
    });
    expect(executed.status).toBe(200);
    expect(executed.body.run).toMatchObject({
      status: "EXECUTED",
      txHashExecuted: executeTx,
      taxEscrowHandle: escrowHandle,
      totalNetHandle: netHandle,
      totalTaxHandle: taxHandle,
    });
    expect(executed.body.run.executedAt).toBeTruthy();

    // Terminal state protections.
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/execute`, fx.owner.token, { txHash: h.nextHex() })).status,
    ).toBe(409);
    const cancelExecuted = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/cancel`, fx.owner.token);
    expect(cancelExecuted.status).toBe(409);
    expect(cancelExecuted.body.message).toBe("Payroll run cannot be cancelled from status EXECUTED");

    // Employee sees the payslip (handles only) via /me/payslips.
    const myPayslips = await h.get("/api/v1/me/payslips", fx.employee.token);
    expect(myPayslips.status).toBe(200);
    expect(myPayslips.body.items).toHaveLength(1);
    expect(myPayslips.body.items[0]).toMatchObject({
      id: payslips[0].id,
      walletAddress: fx.employee.address,
      position: 0,
      taxBps: 700,
      grossHandle: payslips[0].grossHandle,
      taxHandle: payslips[0].taxHandle,
      netHandle: payslips[0].netHandle,
      run: {
        id: run.id,
        orgId,
        orgName: "Acme Nigeria Ltd",
        onchainRunId: run.onchainRunId,
        label: "January 2027 payroll",
        periodStart: "2027-01-01",
        periodEnd: "2027-01-31",
        status: "EXECUTED",
      },
    });
    expect(myPayslips.body.items[0].run.executedAt).toBeTruthy();
    expect((await h.get("/api/v1/me/payslips", fx.approver.token)).body.items).toEqual([]);

    // Audit trail covers every privileged step.
    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?entityId=${run.id}&limit=100`, fx.owner.token);
    expect(audit.status).toBe(200);
    const actions = new Set(audit.body.items.map((item: any) => item.action));
    for (const expected of [
      "PAYROLL_RUN_CREATED",
      "PAYROLL_RUN_SUBMITTED",
      "APPROVAL_APPROVED",
      "PAYROLL_BUDGET_CHECK_REQUESTED",
      "PAYROLL_BUDGET_CERTIFIED",
      "PAYROLL_RUN_EXECUTED",
    ]) {
      expect(actions.has(expected)).toBe(true);
    }
  });

  it("returns a rejected run to DRAFT, enforces per-maker ownership for OPS_ADMIN, and auto-rejects approvals on cancel", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const ops2 = await h.signIn("ops2");
    const addOps2 = await h.post(`/api/v1/orgs/${orgId}/members`, fx.owner.token, {
      walletAddress: ops2.address,
      role: "OPS_ADMIN",
    });
    expect(addOps2.status).toBe(201);

    const run = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, payrollRunBody(h, fx))).body.run;

    // A different OPS_ADMIN cannot manage someone else's run.
    const otherSubmit = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/submit`, ops2.token);
    expect(otherSubmit.status).toBe(403);
    expect(otherSubmit.body.message).toBe("Only the maker who created this payroll run can perform this action");

    // Maker submits; approver rejects → run returns to DRAFT.
    const firstSubmit = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/submit`, fx.ops.token);
    expect(firstSubmit.status).toBe(200);
    const firstApproval = firstSubmit.body.approval;
    const rejected = await h.post(`/api/v1/orgs/${orgId}/approvals/${firstApproval.id}/decision`, fx.approver.token, {
      decision: "REJECT",
      note: "Wrong period",
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({
      entityStatus: "DRAFT",
      approval: { status: "REJECTED", note: "Wrong period", approverUserId: fx.approver.userId },
    });
    const afterReject = await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}`, fx.ops.token);
    expect(afterReject.body.run.status).toBe("DRAFT");
    expect(afterReject.body.run.approvedBy).toBeNull();

    // Re-submit creates a fresh pending approval.
    const secondSubmit = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/submit`, fx.ops.token);
    expect(secondSubmit.status).toBe(200);
    const secondApproval = secondSubmit.body.approval;
    expect(secondApproval.id).not.toBe(firstApproval.id);
    expect(secondApproval.status).toBe("PENDING");

    // Only the maker (or an OWNER) can cancel; a different OPS_ADMIN is blocked.
    const otherCancel = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/cancel`, ops2.token);
    expect(otherCancel.status).toBe(403);
    expect((await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/cancel`, fx.approver.token)).status).toBe(403);

    const cancelTx = h.nextHex();
    const cancelled = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/cancel`, fx.ops.token, {
      txHash: cancelTx,
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.run).toMatchObject({ status: "CANCELLED", txHashCancelled: cancelTx });

    // Pending approval was auto-rejected.
    const rejectedList = await h.get(
      `/api/v1/orgs/${orgId}/approvals?entityId=${run.id}&status=REJECTED&limit=10`,
      fx.owner.token,
    );
    expect(rejectedList.body.total).toBe(2);
    const closed = rejectedList.body.items.find((item: any) => item.id === secondApproval.id);
    expect(closed).toMatchObject({ status: "REJECTED", note: "Payroll run cancelled", approverUserId: null });
    expect(closed.decidedAt).toBeTruthy();
    expect((await h.get(`/api/v1/orgs/${orgId}/approvals?entityId=${run.id}&status=PENDING`, fx.owner.token)).body.total).toBe(0);

    // Terminal state: no submit / decide / cancel.
    expect((await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/submit`, fx.ops.token)).status).toBe(409);
    expect((await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/cancel`, fx.ops.token)).status).toBe(409);
    const decideClosed = await h.post(`/api/v1/orgs/${orgId}/approvals/${secondApproval.id}/decision`, fx.approver.token, {
      decision: "APPROVE",
    });
    expect(decideClosed.status).toBe(409);
    expect(decideClosed.body.message).toBe("Approval has already been rejected");

    // Audit log records the rejection + cancellation.
    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?entityId=${run.id}&limit=100`, fx.owner.token);
    const actions = new Set(audit.body.items.map((item: any) => item.action));
    expect(actions.has("APPROVAL_REJECTED")).toBe(true);
    expect(actions.has("PAYROLL_RUN_CANCELLED")).toBe(true);
  });

  it("keeps a run uncertified when the 1-bit budget proof fails and only allows cancellation", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const run = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, payrollRunBody(h, fx))).body.run;

    // Budget check cannot be requested from DRAFT.
    const budgetDraft = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/budget-check`, fx.ops.token, {
      txHash: h.nextHex(),
    });
    expect(budgetDraft.status).toBe(409);
    expect(budgetDraft.body.message).toMatch(/requestBudgetCheck requires an approved run in PENDING_BUDGET_CHECK/);

    const submit = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/submit`, fx.ops.token);
    const approve = await h.post(
      `/api/v1/orgs/${orgId}/approvals/${submit.body.approval.id}/decision`,
      fx.approver.token,
      { decision: "APPROVE" },
    );
    expect(approve.body.entityStatus).toBe("PENDING_BUDGET_CHECK");

    const budgetCheck = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/budget-check`, fx.ops.token, {
      txHash: h.nextHex(),
    });
    expect(budgetCheck.status).toBe(200);

    // Failed proof: status stays PENDING_BUDGET_CHECK with budgetPassed=false (mirrors VeyroPayrollVault).
    const certifyTx = h.nextHex();
    const failed = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/certify`, fx.ops.token, {
      passed: false,
      txHash: certifyTx,
    });
    expect(failed.status).toBe(200);
    expect(failed.body.run).toMatchObject({
      status: "PENDING_BUDGET_CHECK",
      budgetPassed: false,
      txHashBudgetCertified: certifyTx,
    });

    // Execution is blocked and the proof cannot be re-certified.
    const execute = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/execute`, fx.ops.token, {
      txHash: h.nextHex(),
    });
    expect(execute.status).toBe(409);
    const recertify = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/certify`, fx.ops.token, {
      passed: true,
      txHash: h.nextHex(),
    });
    expect(recertify.status).toBe(409);
    expect(recertify.body.message).toBe("Budget has already been certified for this run");

    // Cancellation is the only forward path.
    const cancelTx = h.nextHex();
    const cancelled = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/cancel`, fx.ops.token, {
      txHash: cancelTx,
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.run).toMatchObject({ status: "CANCELLED", budgetPassed: false, txHashCancelled: cancelTx });

    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?entityId=${run.id}&limit=100`, fx.owner.token);
    const certifiedEntry = audit.body.items.find((item: any) => item.action === "PAYROLL_BUDGET_CERTIFIED");
    expect(certifiedEntry.metadata).toMatchObject({ passed: false, txHash: certifyTx });
  });
});

describe("payroll selective disclosure (payslips)", () => {
  async function disclosureBody(h: Harness, fx: OrgFixture, overrides: Record<string, unknown> = {}) {
    return {
      onchainGrantId: h.nextHex(),
      viewerWallet: fx.approver.address,
      label: "Mortgage application",
      expiresAt: isoInDays(30),
      ...overrides,
    } as {
      onchainGrantId: string;
      viewerWallet: string;
      label?: string;
      expiresAt: string;
      txHashGranted?: string;
    };
  }

  it("lets only the payslip employee disclose an EXECUTED payslip within a 365-day window, and only the grantor revoke it", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const { run, payslips } = await runExecutedPayroll(h, fx);

    // Before EXECUTED → 409 (use a fresh DRAFT run).
    const draftRun = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, payrollRunBody(h, fx))).body.run;
    const tooEarly = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${draftRun.id}/payslips/0/disclosures`,
      fx.employee.token,
      await disclosureBody(h, fx),
    );
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.message).toBe("Payslip disclosure can only be granted after the payroll run is EXECUTED");

    // Non-employee members cannot disclose someone else's payslip.
    const byOwner = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0/disclosures`,
      fx.owner.token,
      await disclosureBody(h, fx),
    );
    expect(byOwner.status).toBe(403);
    expect(byOwner.body.message).toBe("Only the payslip employee can grant disclosure for this payslip");

    // Non-member cannot even reach the route.
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0/disclosures`, fx.stranger.token, await disclosureBody(h, fx))).status,
    ).toBe(403);

    // Employee grants a time-boxed disclosure to the approver's wallet.
    const grantBody = await disclosureBody(h, fx, { txHashGranted: h.nextHex() });
    const granted = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0/disclosures`,
      fx.employee.token,
      grantBody,
    );
    expect(granted.status).toBe(201);
    const grant = granted.body.disclosure;
    expect(grant).toMatchObject({
      orgId,
      onchainGrantId: grantBody.onchainGrantId,
      entityType: "PAYSLIP",
      entityId: payslips[0].id,
      grantorWallet: fx.employee.address,
      viewerWallet: fx.approver.address,
      label: "Mortgage application",
      revokedAt: null,
      txHashGranted: grantBody.txHashGranted,
      txHashRevoked: null,
    });
    expect(new Date(grant.expiresAt).getTime()).toBe(new Date(grantBody.expiresAt as string).getTime());

    // Validation: viewer ≠ grantor, future expiry ≤ 365 days, unique on-chain grant id.
    const selfView = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0/disclosures`,
      fx.employee.token,
      await disclosureBody(h, fx, { viewerWallet: fx.employee.address }),
    );
    expect(selfView.status).toBe(400);
    expect(selfView.body.message).toBe("viewerWallet must differ from the grantor wallet");

    const past = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0/disclosures`,
      fx.employee.token,
      await disclosureBody(h, fx, { expiresAt: isoInDays(-1) }),
    );
    expect(past.status).toBe(400);
    expect(past.body.message).toBe("expiresAt must be in the future");

    const tooLong = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0/disclosures`,
      fx.employee.token,
      await disclosureBody(h, fx, { expiresAt: isoInDays(366) }),
    );
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.message).toBe("Disclosure duration cannot exceed 365 days");

    const badDate = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0/disclosures`,
      fx.employee.token,
      await disclosureBody(h, fx, { expiresAt: "tomorrow" }),
    );
    expect(badDate.status).toBe(400);

    const dupGrant = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/0/disclosures`,
      fx.employee.token,
      await disclosureBody(h, fx, { onchainGrantId: grantBody.onchainGrantId }),
    );
    expect(dupGrant.status).toBe(409);
    expect(dupGrant.body.message).toBe("A disclosure with this on-chain grant id already exists");

    // Position bounds: missing payslip (valid index) → 404, out-of-range → 400.
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/1/disclosures`, fx.employee.token, await disclosureBody(h, fx))).status,
    ).toBe(404);
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/payslips/12/disclosures`, fx.employee.token, await disclosureBody(h, fx))).status,
    ).toBe(400);

    // Listing: per-run, per-org filters, and role restrictions.
    const runList = await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/disclosures`, fx.approver.token);
    expect(runList.status).toBe(200);
    expect(runList.body).toMatchObject({ total: 1, limit: 50, offset: 0 });
    expect(runList.body.items[0].id).toBe(grant.id);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/disclosures`, fx.employee.token)).status).toBe(403);

    const orgList = await h.get(`/api/v1/orgs/${orgId}/disclosures?entityType=PAYSLIP`, fx.owner.token);
    expect(orgList.status).toBe(200);
    expect(orgList.body.total).toBe(1);
    expect((await h.get(`/api/v1/orgs/${orgId}/disclosures?entityType=INVOICE`, fx.owner.token)).body.total).toBe(0);
    expect((await h.get(`/api/v1/orgs/${orgId}/disclosures?entityId=${payslips[0].id}`, fx.owner.token)).body.total).toBe(1);
    expect((await h.get(`/api/v1/orgs/${orgId}/disclosures`, fx.employee.token)).status).toBe(403);

    // Wallet-scoped views: grantor sees "granted", viewer sees "shared" while active.
    const viewerView = await h.get("/api/v1/me/disclosures", fx.approver.token);
    expect(viewerView.status).toBe(200);
    expect(viewerView.body.granted).toEqual([]);
    expect(viewerView.body.shared.map((d: any) => d.id)).toEqual([grant.id]);

    const grantorView = await h.get("/api/v1/me/disclosures", fx.employee.token);
    expect(grantorView.body.shared).toEqual([]);
    expect(grantorView.body.granted.map((d: any) => d.id)).toEqual([grant.id]);

    // Only the grantor can revoke.
    expect((await h.post(`/api/v1/orgs/${orgId}/disclosures/${grant.id}/revoke`, fx.approver.token)).status).toBe(403);
    expect((await h.post(`/api/v1/orgs/${orgId}/disclosures/${grant.id}/revoke`, fx.owner.token)).status).toBe(403);

    const revokeTx = h.nextHex();
    const revoked = await h.post(`/api/v1/orgs/${orgId}/disclosures/${grant.id}/revoke`, fx.employee.token, {
      txHashRevoked: revokeTx,
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body.disclosure.revokedAt).toBeTruthy();
    expect(revoked.body.disclosure.txHashRevoked).toBe(revokeTx);

    const revokeAgain = await h.post(`/api/v1/orgs/${orgId}/disclosures/${grant.id}/revoke`, fx.employee.token);
    expect(revokeAgain.status).toBe(409);
    expect(revokeAgain.body.message).toBe("Disclosure grant is already revoked");
    expect((await h.post(`/api/v1/orgs/${orgId}/disclosures/${RANDOM_UUID}/revoke`, fx.employee.token)).status).toBe(404);

    // Revoked grants disappear from the viewer's active list but stay in the grantor's history.
    expect((await h.get("/api/v1/me/disclosures", fx.approver.token)).body.shared).toEqual([]);
    const history = await h.get("/api/v1/me/disclosures", fx.employee.token);
    expect(history.body.granted).toHaveLength(1);
    expect(history.body.granted[0].revokedAt).toBeTruthy();

    // Audit log records grant + revoke.
    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?entityType=PAYSLIP&limit=100`, fx.owner.token);
    const actions = audit.body.items.map((item: any) => item.action);
    expect(actions).toContain("DISCLOSURE_GRANTED");
    expect(actions).toContain("DISCLOSURE_REVOKED");
  });
});

describe("approved auditors and per-record auditor access", () => {
  it("mirrors VeyroComplianceACL.setAuditor, grants record-scoped reads to auditors only, and revokes cleanly", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // Not yet approved: auditor wallet has no access.
    expect((await h.get(`/api/v1/orgs/${orgId}`, fx.auditor.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/auditor/access`, fx.auditor.token)).status).toBe(403);

    // Only OWNER can approve auditors.
    const approverAdd = await h.post(`/api/v1/orgs/${orgId}/auditors`, fx.approver.token, {
      auditorWallet: fx.auditor.address,
    });
    expect(approverAdd.status).toBe(403);

    const setTx = h.nextHex();
    const added = await h.post(`/api/v1/orgs/${orgId}/auditors`, fx.owner.token, {
      auditorWallet: fx.auditor.account.address,
      displayName: "Chidi Okeke",
      firm: "AuditCo",
      txHashSet: setTx,
    });
    expect(added.status).toBe(201);
    expect(added.body.auditor).toMatchObject({
      orgId,
      auditorWallet: fx.auditor.address,
      displayName: "Chidi Okeke",
      firm: "AuditCo",
      approved: true,
      txHashSet: setTx,
      txHashGranted: null,
    });

    const listed = await h.get(`/api/v1/orgs/${orgId}/auditors`, fx.approver.token);
    expect(listed.status).toBe(200);
    expect(listed.body.auditors).toHaveLength(1);
    expect(listed.body.auditors[0].auditorWallet).toBe(fx.auditor.address);
    expect((await h.get(`/api/v1/orgs/${orgId}/auditors`, fx.employee.token)).status).toBe(403);

    // Approved auditor (not an org member) can read the org + auditor view only.
    expect((await h.get(`/api/v1/orgs/${orgId}`, fx.auditor.token)).status).toBe(200);
    expect((await h.get(`/api/v1/orgs/${orgId}/employees`, fx.auditor.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/members`, fx.auditor.token)).status).toBe(403);
    const emptyView = await h.get(`/api/v1/orgs/${orgId}/auditor/access`, fx.auditor.token);
    expect(emptyView.status).toBe(200);
    expect(emptyView.body).toEqual({
      orgId,
      auditorWallet: fx.auditor.address,
      payrollRuns: [],
      invoices: [],
    });

    // Regular members (WORKER) cannot use the auditor view.
    const workerView = await h.get(`/api/v1/orgs/${orgId}/auditor/access`, fx.employee.token);
    expect(workerView.status).toBe(403);
    expect(workerView.body.message).toBe("Wallet is not an approved auditor for this organization");

    // Prepare two runs + one invoice; grant only run A and the invoice.
    const runA = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, payrollRunBody(h, fx))).body.run;
    const runB = (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.ops.token, payrollRunBody(h, fx))).body.run;
    const invoice = (
      await h.post(`/api/v1/orgs/${orgId}/invoices`, fx.ops.token, {
        onchainInvoiceId: h.nextHex(),
        referenceHash: h.nextHex(),
        invoiceNumber: "INV-AUD-001",
        vendorId: fx.vendorRec.id,
      })
    ).body.invoice;

    const grantTx1 = h.nextHex();
    const grantA = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${runA.id}/auditor-grants`, fx.ops.token, {
      auditorWallet: fx.auditor.address,
      txHash: grantTx1,
    });
    expect(grantA.status).toBe(201);
    expect(grantA.body.grant).toMatchObject({
      orgId,
      entityType: "PAYROLL_RUN",
      entityId: runA.id,
      auditorWallet: fx.auditor.address,
      txHash: grantTx1,
    });

    // Re-granting the same run upserts the tx hash instead of duplicating.
    const grantTx1b = h.nextHex();
    const regrant = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${runA.id}/auditor-grants`, fx.owner.token, {
      auditorWallet: fx.auditor.address,
      txHash: grantTx1b,
    });
    expect(regrant.status).toBe(201);
    expect(regrant.body.grant.id).toBe(grantA.body.grant.id);
    expect(regrant.body.grant.txHash).toBe(grantTx1b);

    // Unapproved wallets cannot receive grants.
    const unapproved = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${runB.id}/auditor-grants`, fx.ops.token, {
      auditorWallet: `0x${"ab".repeat(20)}`,
      txHash: h.nextHex(),
    });
    expect(unapproved.status).toBe(409);
    expect(unapproved.body.message).toBe("Auditor is not approved for this organization");

    // Worker cannot grant; unknown run → 404.
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${runA.id}/auditor-grants`, fx.employee.token, {
        auditorWallet: fx.auditor.address,
        txHash: h.nextHex(),
      })).status,
    ).toBe(403);
    expect(
      (await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${RANDOM_UUID}/auditor-grants`, fx.ops.token, {
        auditorWallet: fx.auditor.address,
        txHash: h.nextHex(),
      })).status,
    ).toBe(404);

    const grantInvoiceTx = h.nextHex();
    const invoiceGrant = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/auditor-grants`, fx.approver.token, {
      auditorWallet: fx.auditor.address,
      txHash: grantInvoiceTx,
    });
    expect(invoiceGrant.status).toBe(201);
    expect(invoiceGrant.body.grant).toMatchObject({ entityType: "INVOICE", entityId: invoice.id, txHash: grantInvoiceTx });

    // Auditor read view only includes granted records.
    const view = await h.get(`/api/v1/orgs/${orgId}/auditor/access`, fx.auditor.token);
    expect(view.status).toBe(200);
    expect(view.body.payrollRuns.map((r: any) => r.id)).toEqual([runA.id]);
    expect(view.body.payrollRuns[0].payslips).toHaveLength(1);
    expect(view.body.invoices.map((i: any) => i.id)).toEqual([invoice.id]);

    // Org-wide grant registry with filters.
    const grants = await h.get(`/api/v1/orgs/${orgId}/auditor-grants`, fx.approver.token);
    expect(grants.status).toBe(200);
    expect(grants.body.grants).toHaveLength(2);
    expect(
      (await h.get(`/api/v1/orgs/${orgId}/auditor-grants?entityType=INVOICE`, fx.approver.token)).body.grants.map((g: any) => g.entityId),
    ).toEqual([invoice.id]);
    expect(
      (await h.get(`/api/v1/orgs/${orgId}/auditor-grants?auditorWallet=${fx.auditor.address}&entityType=PAYROLL_RUN`, fx.approver.token)).body.grants.map(
        (g: any) => g.id,
      ),
    ).toEqual([grantA.body.grant.id]);
    expect((await h.get(`/api/v1/orgs/${orgId}/auditor-grants?entityType=NOPE`, fx.approver.token)).status).toBe(400);
    expect((await h.get(`/api/v1/orgs/${orgId}/auditor-grants`, fx.employee.token)).status).toBe(403);

    // Revoking the auditor role immediately removes all access.
    const revoked = await h.patch(`/api/v1/orgs/${orgId}/auditors/${fx.auditor.address}`, fx.owner.token, {
      approved: false,
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body.auditor.approved).toBe(false);
    expect((await h.get(`/api/v1/orgs/${orgId}`, fx.auditor.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/auditor/access`, fx.auditor.token)).status).toBe(403);

    // Re-approval restores access.
    const reapproved = await h.patch(`/api/v1/orgs/${orgId}/auditors/${fx.auditor.address}`, fx.owner.token, {
      approved: true,
      firm: "AuditCo International",
    });
    expect(reapproved.status).toBe(200);
    expect(reapproved.body.auditor).toMatchObject({ approved: true, firm: "AuditCo International" });
    expect((await h.get(`/api/v1/orgs/${orgId}/auditor/access`, fx.auditor.token)).status).toBe(200);

    // PATCH edges.
    expect(
      (await h.patch(`/api/v1/orgs/${orgId}/auditors/${fx.auditor.address}`, fx.approver.token, { approved: false })).status,
    ).toBe(403);
    expect(
      (await h.patch(`/api/v1/orgs/${orgId}/auditors/0x${"cd".repeat(20)}`, fx.owner.token, { approved: true })).status,
    ).toBe(404);
    expect((await h.patch(`/api/v1/orgs/${orgId}/auditors/${fx.auditor.address}`, fx.owner.token, {})).status).toBe(400);

    // Approving a second auditor (minimal body).
    const second = await h.post(`/api/v1/orgs/${orgId}/auditors`, fx.owner.token, {
      auditorWallet: fx.stranger.address,
    });
    expect(second.status).toBe(201);
    expect(second.body.auditor).toMatchObject({ auditorWallet: fx.stranger.address, approved: true, firm: null });
    expect((await h.get(`/api/v1/orgs/${orgId}/auditors`, fx.owner.token)).body.auditors).toHaveLength(2);

    // Audit log captures approval lifecycle.
    const audit = await h.get(`/api/v1/orgs/${orgId}/audit-log?limit=100`, fx.owner.token);
    const actions = new Set(audit.body.items.map((item: any) => item.action));
    expect(actions.has("AUDITOR_APPROVED")).toBe(true);
    expect(actions.has("AUDITOR_REVOKED")).toBe(true);
    expect(actions.has("AUDITOR_ACCESS_GRANTED")).toBe(true);
  });

  it("lists approved-auditor organizations for an auditor-only wallet until approval is revoked", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // Before approval, the auditor wallet sees no workspace and cannot read the org.
    const before = await h.get("/api/v1/orgs", fx.auditor.token);
    expect(before.status).toBe(200);
    expect(before.body.organizations).toEqual([]);

    await h.post(`/api/v1/orgs/${orgId}/auditors`, fx.owner.token, {
      auditorWallet: fx.auditor.address,
      firm: "AuditCo",
    });

    // Approved auditor (not in org_members) discovers the org with role AUDITOR, and only that org.
    const after = await h.get("/api/v1/orgs", fx.auditor.token);
    expect(after.status).toBe(200);
    expect(after.body.organizations).toHaveLength(1);
    expect(after.body.organizations[0]).toMatchObject({ id: orgId, name: "Acme Nigeria Ltd", role: "AUDITOR" });
    expect((await h.get("/api/v1/orgs", fx.owner.token)).body.organizations[0].role).toBe("OWNER");
    expect((await h.get("/api/v1/orgs", fx.stranger.token)).body.organizations).toEqual([]);

    // Revoking approval removes the workspace from the auditor's list.
    await h.patch(`/api/v1/orgs/${orgId}/auditors/${fx.auditor.address}`, fx.owner.token, { approved: false });
    expect((await h.get("/api/v1/orgs", fx.auditor.token)).body.organizations).toEqual([]);
  });
});
