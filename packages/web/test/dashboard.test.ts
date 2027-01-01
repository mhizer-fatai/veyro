import type { Hex } from "viem";
import { describe, expect, it } from "vitest";
import { against, byMonth, freeAfterPaidObligations, obligationShortfall, runTask } from "../src/lib/dashboard";
import { RUN, type RunState } from "../src/lib/payroll";

const run = { id: `0x${"ab".repeat(32)}` as Hex, label: "December payroll", people: 4 };
const state = (more: Partial<RunState> = {}): RunState => ({ status: RUN.CREATED, budgetCheckRequested: false, budgetCertified: false, budgetPassed: false, ...more });
const certified = state({ status: RUN.CERTIFIED, budgetCheckRequested: true, budgetCertified: true, budgetPassed: true });
const title = (...args: Parameters<typeof runTask>) => runTask(...args)?.title;

describe("what waits for the owner", () => {
  it("asks for the owner's review before anything else", () => {
    expect(title(run, state(), "draft")).toBe("Review December payroll");
    expect(title(run, certified, "none")).toBe("Review December payroll");
  });
  it("walks the owner through the budget check and the payment", () => {
    expect(title(run, state(), "confirmed")).toBe("Check the budget for December payroll");
    expect(title(run, state({ budgetCheckRequested: true }), "confirmed")).toBe("Finish the budget check for December payroll");
    expect(title(run, certified, "confirmed")).toBe("Pay December payroll");
  });
  it("asks for funds before a payment that payroll cannot cover", () => {
    expect(runTask(run, certified, "confirmed", 8_100_000_000n)).toMatchObject({ title: "Add funds for December payroll", note: "Short by 8,100.00 cUSDC", to: "/app/funds" });
  });
  it("leaves finished payrolls alone", () => {
    expect(title(run, state({ status: RUN.EXECUTED }), "confirmed")).toBeUndefined();
    expect(title(run, state({ status: RUN.CANCELLED }), "confirmed")).toBeUndefined();
  });
  it("has the owner cancel a payroll over the cap", () => {
    expect(title(run, state({ budgetCheckRequested: true, budgetCertified: true }), "draft")).toBe("Cancel December payroll");
  });
});

describe("byMonth", () => {
  const at = (month: number, day: number) => new Date(2026, month - 1, day, 12).getTime();
  it("adds payments up by month, newest first", () => {
    expect(byMonth([{ at: at(11, 30), to: "people", net: 90n, tax: 10n }, { at: at(12, 1), to: "suppliers", net: 95n, tax: 5n }, { at: at(12, 31), to: "people", net: 180n, tax: 20n }])).toEqual([
      { key: "2026-12", people: 180n, suppliers: 95n, tax: 25n },
      { key: "2026-11", people: 90n, suppliers: 0n, tax: 10n },
    ]);
  });
  it("keeps a month locked when one of its amounts is", () => {
    expect(byMonth([{ at: at(12, 1), to: "people", net: 90n, tax: 10n }, { at: at(12, 2), to: "people" }])).toEqual([{ key: "2026-12", people: undefined, suppliers: 0n, tax: undefined }]);
  });
});

describe("against", () => {
  it("splits what is there into owed and left", () => expect(against(100n, 30n)).toEqual({ covered: 30n, free: 70n, short: 0n }));
  it("says what is missing", () => expect(against(100n, 130n)).toEqual({ covered: 100n, free: 0n, short: 30n }));
  it("stays locked while one side is", () => expect(against(undefined, 1n).short).toBeUndefined());
});

describe("gross funds accounting", () => {
  it("reserves withheld tax instead of treating it as free money", () => {
    // Deposit 100, pay gross 100 (80 net + 20 tax): nothing is free for a next need of 1.
    const left = freeAfterPaidObligations(100n, 100n);
    expect(left).toBe(0n);
    expect(obligationShortfall(left, 1n)).toBe(1n);
    expect(freeAfterPaidObligations(120n, 100n)).toBe(20n);
    expect(obligationShortfall(20n, 20n)).toBe(0n);
    expect(freeAfterPaidObligations(undefined, 100n)).toBeUndefined();
    expect(obligationShortfall(20n, undefined)).toBeUndefined();
  });
});
