import type { Hex } from "viem";
import { describe, expect, it } from "vitest";
import { byMonth, joinNews, logNews, runTask, type LogEntry } from "../src/lib/dashboard";
import { RUN, type RunState } from "../src/lib/payroll";

const run = { id: `0x${"ab".repeat(32)}` as Hex, label: "December payroll", people: 4 };
const state = (more: Partial<RunState> = {}): RunState => ({ status: RUN.CREATED, budgetCheckRequested: false, budgetCertified: false, budgetPassed: false, ...more });
const certified = state({ status: RUN.CERTIFIED, budgetCheckRequested: true, budgetCertified: true, budgetPassed: true });
const owner = { isOwner: true, role: "OWNER", isMine: false, approval: "approved" } as const;
const title = (...args: Parameters<typeof runTask>) => runTask(...args)?.title;

describe("what waits for a person", () => {
  it("never asks anyone to approve their own payroll", () => {
    expect(title(run, state(), { ...owner, approval: "waiting" })).toBe("Approve December payroll");
    expect(title(run, state(), { ...owner, approval: "waiting", isMine: true })).toBeUndefined();
    expect(title(run, state(), { isOwner: false, role: "OPS_ADMIN", isMine: false, approval: "waiting" })).toBeUndefined();
  });
  it("walks the owner through the budget check and the payment", () => {
    expect(title(run, state(), owner)).toBe("Check the budget for December payroll");
    expect(title(run, state({ budgetCheckRequested: true }), owner)).toBe("Finish the budget check for December payroll");
    expect(title(run, certified, owner)).toBe("Pay December payroll");
  });
  it("asks for funds before a payment that payroll cannot cover", () => {
    expect(runTask(run, certified, { ...owner, short: 8_100_000_000n })).toMatchObject({ title: "Add funds for December payroll", note: "Short by 8,100.00 cUSDC", to: "/app/funds" });
  });
  it("does not offer payment before somebody approved it", () => {
    expect(title(run, certified, { ...owner, approval: "none" })).toBe("Ask for approval of December payroll");
  });
  it("leaves the owner's steps to the owner, and finished payrolls alone", () => {
    expect(title(run, certified, { ...owner, isOwner: false, role: "APPROVER" })).toBeUndefined();
    expect(title(run, state({ status: RUN.EXECUTED }), owner)).toBeUndefined();
    expect(title(run, state({ status: RUN.CANCELLED }), owner)).toBeUndefined();
  });
  it("has the owner cancel a payroll over the cap", () => {
    expect(title(run, state({ budgetCheckRequested: true, budgetCertified: true }), owner)).toBe("Cancel December payroll");
  });
});

const entry = (id: string, action: string, more: Partial<LogEntry> = {}): LogEntry => ({ id, action, actorWallet: "0xa", entityId: "r", metadata: {}, createdAt: `2026-12-25T10:0${id}:00Z`, ...more });
const news = (entries: LogEntry[]) => joinNews(logNews(entries, () => "December payroll", () => "Ada Obi"));

describe("recent activity", () => {
  it("does not repeat steps the server only heard about", () => {
    expect(news([entry("1", "PAYROLL_RUN_EXECUTED"), entry("2", "PAYROLL_RUN_CREATED"), entry("3", "APPROVAL_APPROVED")]).map((n) => n.text)).toEqual(["approved December payroll"]);
  });
  it("joins people added in a row into one line", () => {
    const added = (id: string) => entry(id, "EMPLOYEE_CREATED", { metadata: { walletAddress: "0xb" } });
    expect(news([added("1")]).map((n) => n.text)).toEqual(["added Ada Obi"]);
    expect(news([added("1"), added("2"), added("3"), entry("4", "APPROVAL_REJECTED")]).map((n) => n.text)).toEqual(["sent back December payroll", "added 3 people"]);
  });
});

describe("byMonth", () => {
  const at = (month: number, day: number) => new Date(2026, month - 1, day, 12).getTime();
  it("adds payments up by month, newest first", () => {
    expect(byMonth([{ at: at(11, 30), to: "people", net: 90n, tax: 10n }, { at: at(12, 1), to: "vendors", net: 95n, tax: 5n }, { at: at(12, 31), to: "people", net: 180n, tax: 20n }])).toEqual([
      { key: "2026-12", people: 180n, vendors: 95n, tax: 25n },
      { key: "2026-11", people: 90n, vendors: 0n, tax: 10n },
    ]);
  });
  it("keeps a month locked when one of its amounts is", () => {
    expect(byMonth([{ at: at(12, 1), to: "people", net: 90n, tax: 10n }, { at: at(12, 2), to: "people" }])).toEqual([{ key: "2026-12", people: undefined, vendors: 0n, tax: undefined }]);
  });
});
