import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness.js";
import { payslipInput, payrollRunBody, runExecutedPayroll, setupOrg } from "./flows.js";

const harnesses: Harness[] = [];
async function newHarness(): Promise<Harness> {
  const h = await createHarness();
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

async function auditActions(h: Harness, orgId: string): Promise<Array<{ action: string; metadata: Record<string, unknown> }>> {
  return (
    await h.db.query<{ action: string; metadata: Record<string, unknown> }>(
      "SELECT action, metadata FROM audit_log WHERE org_id = $1 ORDER BY id",
      [orgId],
    )
  ).rows;
}

describe("payroll run drafts", () => {
  it("creates a DRAFT run with encrypted handles only, derives wallet + tax from claimed employees, and validates input", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // Second claimed employee with a different tax rate.
    const ops = await h.signIn("ops");
    const tundeRes = await h.post(`/api/v1/orgs/${orgId}/employees`, fx.owner.token, {
      username: "tunde.ng",
      fullName: "Tunde Bakare",
      taxBps: 500,
    });
    expect(tundeRes.status).toBe(201);
    const tunde = tundeRes.body.employee;
    expect((await h.post("/api/v1/claims/employee", ops.token, { username: "tunde.ng", inviteToken: tundeRes.body.invite.token })).status).toBe(200);

    const slips = [payslipInput(h, fx.employeeRec.id), payslipInput(h, tunde.id)];
    const totals = {
      totalGrossHandle: h.nextHex(),
      totalTaxHandle: h.nextHex(),
      totalNetHandle: h.nextHex(),
      withinBudgetHandle: h.nextHex(),
    };
    const body = payrollRunBody(h, fx, { payslips: slips, ...totals });
    const created = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, body);
    expect(created.status).toBe(201);
    expect(created.body.run).toMatchObject({
      label: "January 2027 payroll",
      periodStart: "2027-01-01",
      periodEnd: "2027-01-31",
      status: "DRAFT",
      confirmedBy: null,
      budgetPassed: null,
      ...totals,
    });
    expect(created.body.payslips).toHaveLength(2);
    expect(created.body.payslips[0]).toMatchObject({
      position: 0,
      employeeId: fx.employeeRec.id,
      walletAddress: fx.employee.address,
      taxBps: 700,
      grossHandle: slips[0]!.grossHandle,
      taxHandle: slips[0]!.taxHandle,
      netHandle: slips[0]!.netHandle,
    });
    expect(created.body.payslips[1]).toMatchObject({
      position: 1,
      employeeId: tunde.id,
      walletAddress: ops.address,
      taxBps: 500,
      grossHandle: slips[1]!.grossHandle,
      taxHandle: slips[1]!.taxHandle,
      netHandle: slips[1]!.netHandle,
    });
    const run = created.body.run;

    // Only the business owner can use payroll routes.
    expect((await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.stranger.token, payrollRunBody(h, fx))).status).toBe(403);
    expect((await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.employee.token, payrollRunBody(h, fx))).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}`, fx.employee.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs`, fx.stranger.token)).status).toBe(403);

    // Payload validation.
    const bad = async (overrides: Record<string, unknown>) => {
      const res = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx, overrides));
      expect(res.status).toBe(400);
      return res;
    };
    await bad({ payslips: [] });
    await bad({ payslips: [payslipInput(h, fx.employeeRec.id), payslipInput(h, fx.employeeRec.id)] });
    await bad({ periodStart: "2027-02-01", periodEnd: "2027-01-01" });
    await bad({ payslips: [{ ...payslipInput(h, fx.employeeRec.id), grossHandle: "0x1234" }] });
    await bad({ payslips: [{ grossHandle: h.nextHex(), taxHandle: h.nextHex(), netHandle: h.nextHex() }] });

    // Duplicate on-chain run id is a conflict.
    const duplicate = await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, body);
    expect(duplicate.status).toBe(409);

    // Unclaimed employees cannot be put on a run.
    const pending = await h.post(`/api/v1/orgs/${orgId}/employees`, fx.owner.token, {
      username: "pending.pay",
      fullName: "Pending Pay",
      taxBps: 700,
    });
    expect(pending.status).toBe(201);
    const unclaimed = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs`,
      fx.owner.token,
      payrollRunBody(h, fx, { payslips: [payslipInput(h, pending.body.employee.id)] }),
    );
    expect(unclaimed.status).toBe(409);
    expect(unclaimed.body.message).toMatch(/hasn.?t claimed their username/i);

    // Inactive employees cannot be put on a run.
    expect(
      (await h.patch(`/api/v1/orgs/${orgId}/employees/${tunde.id}`, fx.owner.token, { status: "INACTIVE" })).status,
    ).toBe(200);
    const inactive = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs`,
      fx.owner.token,
      payrollRunBody(h, fx, { payslips: [payslipInput(h, tunde.id)] }),
    );
    expect(inactive.status).toBe(400);

    // An employee of another business is not found in this organisation.
    const foreignEmp = await h.post(`/api/v1/orgs/${fx.supplierOrg.id}/employees`, fx.vendor.token, {
      username: "foreign.emp",
      fullName: "Foreign Employee",
      taxBps: 500,
    });
    expect(foreignEmp.status).toBe(201);
    const foreign = await h.post(
      `/api/v1/orgs/${orgId}/payroll-runs`,
      fx.owner.token,
      payrollRunBody(h, fx, { payslips: [payslipInput(h, foreignEmp.body.employee.id)] }),
    );
    expect(foreign.status).toBe(404);

    expect((await auditActions(h, orgId)).some((a) => a.action === "PAYROLL_RUN_CREATED")).toBe(true);
  });
});

describe("single-owner payroll lifecycle", () => {
  it("moves DRAFT → confirm → budget check → certified → executed, and only exposes executed payslips to the employee", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const run = (
      await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx))
    ).body.run;

    const base = `/api/v1/orgs/${orgId}/payroll-runs/${run.id}`;
    const txBudget = h.nextHex();
    const txCertify = h.nextHex();
    const txExecute = h.nextHex();

    // Out-of-order and non-owner actions are rejected.
    expect((await h.post(`${base}/confirm`, fx.stranger.token)).status).toBe(403);
    expect((await h.post(`${base}/confirm`, fx.employee.token)).status).toBe(403);
    expect((await h.post(`${base}/execute`, fx.owner.token, { txHash: txExecute })).status).toBe(409);
    expect((await h.post(`${base}/budget-check`, fx.owner.token, { txHash: txBudget })).status).toBe(409);
    expect((await h.post(`${base}/certify`, fx.owner.token, { passed: true, txHash: txCertify })).status).toBe(409);

    const confirmed = await h.post(`${base}/confirm`, fx.owner.token);
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.run).toMatchObject({ status: "PENDING_BUDGET_CHECK", confirmedBy: fx.owner.userId });
    expect((await h.post(`${base}/confirm`, fx.owner.token)).status).toBe(409);
    expect((await h.post(`${base}/certify`, fx.owner.token, { passed: true, txHash: txCertify })).status).toBe(409);

    const budget = await h.post(`${base}/budget-check`, fx.owner.token, { txHash: txBudget });
    expect(budget.status).toBe(200);
    expect(budget.body.run).toMatchObject({ txHashBudgetRequested: txBudget, status: "PENDING_BUDGET_CHECK" });
    expect((await h.post(`${base}/budget-check`, fx.owner.token, { txHash: h.nextHex() })).status).toBe(409);

    const withinBudgetHandle = h.nextHex();
    const certified = await h.post(`${base}/certify`, fx.owner.token, {
      passed: true,
      txHash: txCertify,
      withinBudgetHandle,
    });
    expect(certified.status).toBe(200);
    expect(certified.body.run).toMatchObject({
      status: "CERTIFIED",
      budgetPassed: true,
      txHashBudgetCertified: txCertify,
      withinBudgetHandle,
    });

    // Payslips are not in the employee portal until the run is executed.
    expect((await h.get("/api/v1/me/payslips", fx.employee.token)).body.items).toEqual([]);

    const escrow = h.nextHex();
    const totalNet = h.nextHex();
    const totalTax = h.nextHex();
    const executed = await h.post(`${base}/execute`, fx.owner.token, {
      txHash: txExecute,
      taxEscrowHandle: escrow,
      totalNetHandle: totalNet,
      totalTaxHandle: totalTax,
    });
    expect(executed.status).toBe(200);
    expect(executed.body.run).toMatchObject({
      status: "EXECUTED",
      txHashExecuted: txExecute,
      taxEscrowHandle: escrow,
      totalNetHandle: totalNet,
      totalTaxHandle: totalTax,
    });
    expect(executed.body.run.executedAt).toBeTruthy();
    expect((await h.post(`${base}/execute`, fx.owner.token, { txHash: h.nextHex() })).status).toBe(409);
    expect((await h.post(`${base}/cancel`, fx.owner.token)).status).toBe(409);

    // The employee now sees exactly one executed payslip; nobody else does.
    const detail = await h.get(base, fx.owner.token);
    expect(detail.status).toBe(200);
    expect(detail.body.run.status).toBe("EXECUTED");
    expect(detail.body.payslips).toHaveLength(1);
    const payslip = detail.body.payslips[0];
    const mine = await h.get("/api/v1/me/payslips", fx.employee.token);
    expect(mine.status).toBe(200);
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0]).toMatchObject({
      id: payslip.id,
      walletAddress: fx.employee.address,
      taxBps: 700,
      grossHandle: payslip.grossHandle,
      run: {
        id: run.id,
        orgId,
        orgName: "Acme Nigeria Ltd",
        label: "January 2027 payroll",
        status: "EXECUTED",
      },
    });
    expect((await h.get("/api/v1/me/payslips", fx.stranger.token)).body.items).toEqual([]);
    expect((await h.get("/api/v1/me/payslips", fx.owner.token)).body.items).toEqual([]);

    // Owner can inspect run + payslip by position.
    expect((await h.get(`${base}/payslips/0`, fx.owner.token)).body.payslip.id).toBe(payslip.id);
    expect((await h.get(`${base}/payslips/9`, fx.owner.token)).status).toBe(404);
    expect((await h.get(base, fx.stranger.token)).status).toBe(403);

    const actions = new Set((await auditActions(h, orgId)).map((a) => a.action));
    for (const expected of [
      "PAYROLL_RUN_CREATED",
      "PAYROLL_RUN_CONFIRMED",
      "PAYROLL_BUDGET_CHECK_REQUESTED",
      "PAYROLL_BUDGET_CERTIFIED",
      "PAYROLL_RUN_EXECUTED",
    ]) {
      expect(actions.has(expected), expected).toBe(true);
    }
  });

  it("keeps a run uncertified when the 1-bit budget proof fails and allows only cancellation", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;
    const run = (
      await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx))
    ).body.run;
    const base = `/api/v1/orgs/${orgId}/payroll-runs/${run.id}`;

    expect((await h.post(`${base}/confirm`, fx.owner.token)).status).toBe(200);
    expect((await h.post(`${base}/budget-check`, fx.owner.token, { txHash: h.nextHex() })).status).toBe(200);
    const failed = await h.post(`${base}/certify`, fx.owner.token, { passed: false, txHash: h.nextHex() });
    expect(failed.status).toBe(200);
    expect(failed.body.run).toMatchObject({ status: "PENDING_BUDGET_CHECK", budgetPassed: false });

    const cannotExecute = await h.post(`${base}/execute`, fx.owner.token, { txHash: h.nextHex() });
    expect(cannotExecute.status).toBe(409);
    expect(cannotExecute.body.message).toMatch(/did not pass/i);

    const txCancel = h.nextHex();
    const cancelled = await h.post(`${base}/cancel`, fx.owner.token, { txHash: txCancel });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.run).toMatchObject({ status: "CANCELLED", txHashCancelled: txCancel });
    expect((await h.post(`${base}/cancel`, fx.owner.token)).status).toBe(409);
    expect((await h.get("/api/v1/me/payslips", fx.employee.token)).body.items).toEqual([]);
  });

  it("cancels from DRAFT or CERTIFIED, blocks cancel after EXECUTED, and lists/filters/paginates runs", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    const createRun = async (label: string) =>
      (await h.post(`/api/v1/orgs/${orgId}/payroll-runs`, fx.owner.token, payrollRunBody(h, fx, { label }))).body.run;
    const base = (id: string) => `/api/v1/orgs/${orgId}/payroll-runs/${id}`;

    const draft = await createRun("Cancelled draft");
    expect((await h.post(`${base(draft.id)}/cancel`, fx.stranger.token)).status).toBe(403);
    const draftCancelled = await h.post(`${base(draft.id)}/cancel`, fx.owner.token);
    expect(draftCancelled.status).toBe(200);
    expect(draftCancelled.body.run.status).toBe("CANCELLED");
    expect((await h.post(`${base(draft.id)}/cancel`, fx.owner.token)).status).toBe(409);

    const certified = await createRun("Cancelled certified");
    expect((await h.post(`${base(certified.id)}/confirm`, fx.owner.token)).status).toBe(200);
    expect((await h.post(`${base(certified.id)}/budget-check`, fx.owner.token, { txHash: h.nextHex() })).status).toBe(200);
    expect(
      (await h.post(`${base(certified.id)}/certify`, fx.owner.token, { passed: true, txHash: h.nextHex() })).status,
    ).toBe(200);
    const certifiedCancelled = await h.post(`${base(certified.id)}/cancel`, fx.owner.token);
    expect(certifiedCancelled.status).toBe(200);
    expect(certifiedCancelled.body.run.status).toBe("CANCELLED");
    expect((await h.post(`${base(certified.id)}/execute`, fx.owner.token, { txHash: h.nextHex() })).status).toBe(409);

    const executed = await runExecutedPayroll(h, fx, { body: payrollRunBody(h, fx, { label: "Executed run" }) });
    const pendingExecuted = await h.post(`${base(executed.run.id)}/cancel`, fx.owner.token);
    expect(pendingExecuted.status).toBe(409);

    const fresh = await createRun("Fresh draft");
    const list = await h.get(`/api/v1/orgs/${orgId}/payroll-runs?limit=100`, fx.owner.token);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(4);
    expect(list.body.items).toHaveLength(4);

    const drafts = await h.get(`/api/v1/orgs/${orgId}/payroll-runs?status=DRAFT`, fx.owner.token);
    expect(drafts.body.items.map((r: any) => r.id)).toEqual([fresh.id]);
    const cancelled = await h.get(`/api/v1/orgs/${orgId}/payroll-runs?status=CANCELLED&limit=100`, fx.owner.token);
    expect(new Set(cancelled.body.items.map((r: any) => r.id))).toEqual(new Set([draft.id, certified.id]));

    const page1 = await h.get(`/api/v1/orgs/${orgId}/payroll-runs?limit=2&offset=0`, fx.owner.token);
    const page2 = await h.get(`/api/v1/orgs/${orgId}/payroll-runs?limit=2&offset=2`, fx.owner.token);
    expect(page1.body.items).toHaveLength(2);
    expect(page2.body.items).toHaveLength(2);
    expect(new Set([...page1.body.items, ...page2.body.items].map((r: any) => r.id)).size).toBe(4);

    // The retired AWAITING_APPROVAL status is no longer accepted as a filter.
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs?status=AWAITING_APPROVAL`, fx.owner.token)).status).toBe(400);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs`, fx.stranger.token)).status).toBe(403);
  });
});
