import type { Hex } from "viem";
import { describe, expect, it } from "vitest";
import { RUN, runStatus, runSteps, type RunState } from "../src/lib/payroll";
import { approvalOf, missingPosts, type RecordStatus, type RunRecord } from "../src/lib/records";

const tx = (n: number) => `0x${String(n).repeat(64)}` as Hex;
const run = (state: Partial<RunState> = {}): RunState => ({ status: RUN.CREATED, budgetCheckRequested: false, budgetCertified: false, budgetPassed: false, ...state });
const record = (status: RecordStatus, more: Partial<RunRecord> = {}): RunRecord => ({ id: "r", onchainRunId: tx(9), status, createdBy: "u", budgetPassed: null, txHashBudgetRequested: null, ...more });
const txs = { created: tx(1), checked: tx(2), certified: tx(3), paid: tx(4), cancelled: tx(5) };
const paid = run({ status: RUN.EXECUTED, budgetCheckRequested: true, budgetCertified: true, budgetPassed: true });

describe("bringing the company's records up to the chain", () => {
  it("sends nothing when both agree", () => {
    expect(missingPosts(run(), record("PENDING_BUDGET_CHECK"), txs)).toEqual([]);
    expect(missingPosts(paid, record("EXECUTED", { budgetPassed: true, txHashBudgetRequested: tx(2) }), txs)).toEqual([]);
  });
  it("sends every step it missed, in the order the server takes them", () => {
    expect(missingPosts(paid, record("PENDING_BUDGET_CHECK"), txs)).toEqual([
      { path: "budget-check", body: { txHash: tx(2) } },
      { path: "certify", body: { txHash: tx(3), passed: true } },
      { path: "execute", body: { txHash: tx(4) } },
    ]);
  });
  it("records a budget that said no", () => {
    const over = run({ budgetCheckRequested: true, budgetCertified: true });
    expect(missingPosts(over, record("PENDING_BUDGET_CHECK", { txHashBudgetRequested: tx(2) }), txs)).toEqual([{ path: "certify", body: { txHash: tx(3), passed: false } }]);
  });
  it("waits for a transaction it cannot read yet, instead of skipping it", () => {
    expect(missingPosts(paid, record("PENDING_BUDGET_CHECK"), { ...txs, certified: undefined })).toBeNull();
  });
  it.each(["DRAFT", "AWAITING_APPROVAL", "PENDING_BUDGET_CHECK", "CERTIFIED"] as const)("cancels a record that is %s", (status) => {
    expect(missingPosts(run({ status: RUN.CANCELLED }), record(status), txs)).toEqual([{ path: "cancel", body: { txHash: tx(5) } }]);
  });
  it("never moves a payroll past its approval", () => {
    expect(missingPosts(paid, record("AWAITING_APPROVAL"), txs)).toEqual([]);
    expect(missingPosts(paid, record("DRAFT"), txs)).toEqual([]);
  });
});

describe("approval as a step of a payroll", () => {
  it("leaves the step out for people who cannot see the records", () => {
    expect(approvalOf(undefined)).toBe("none");
    expect(runSteps(run()).map((step) => step.name)).toEqual(["Created", "Budget check", "Payment"]);
  });
  it.each([["DRAFT", "Needs approval"], ["AWAITING_APPROVAL", "Waiting for approval"], ["PENDING_BUDGET_CHECK", "Budget check"]] as const)("a %s record reads: %s", (status, words) => {
    expect(runStatus(run(), approvalOf(record(status)))).toBe(words);
  });
  it("does not say ready to pay before the approval", () => {
    const certified = run({ status: RUN.CERTIFIED, budgetCheckRequested: true, budgetCertified: true, budgetPassed: true });
    expect(runStatus(certified, "waiting")).toBe("Waiting for approval");
    expect(runStatus(certified, "approved")).toBe("Ready to pay");
  });
});
