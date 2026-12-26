import { describe, expect, it } from "vitest";
import { checkDraft, checkMath, formatAmount, newRunId, parseAmount, parseRate, parseWallet, RUN, runStatus, runSteps, taxOf } from "../src/lib/payroll";

const A = "0x1111111111111111111111111111111111111111";
const base = { status: RUN.CREATED as number, budgetCheckRequested: false, budgetCertified: false, budgetPassed: false };

describe("amounts", () => {
  it("parses and formats without losing a unit", () => {
    expect(parseAmount("1,200.50")).toBe(1_200_500_000n);
    expect(formatAmount(1_200_500_000n)).toBe("1,200.50");
    expect(formatAmount(1_234_567_000_001n)).toBe("1,234,567.000001");
    expect(formatAmount(0n)).toBe("0.00");
  });
  it.each(["", "0", "-5", "1,20", "1.1234567", "1e6", "abc"])("rejects %j", (text) => expect(parseAmount(text)).toBeNull());
  it("rejects gross pay whose tax step would overflow 64 bits", () => {
    expect(parseAmount("1844674407")).not.toBeNull();
    expect(parseAmount("1844674408")).toBeNull();
  });
  it("reads tax rates as basis points", () => {
    expect(parseRate("7.5")).toBe(750);
    expect(parseRate("0")).toBe(0);
    expect(parseRate("100.01")).toBeNull();
    expect(parseRate("")).toBeNull();
  });
});

describe("draft", () => {
  it("rejects bad and repeated wallets", () => {
    const { people, errors } = checkDraft([{ wallet: A, gross: "10", rate: "5" }, { wallet: A, gross: "10", rate: "5" }, { wallet: "0x12", gross: "10", rate: "5" }]);
    expect(people).toHaveLength(1);
    expect(errors[1]?.wallet).toMatch(/already/);
    expect(errors[2]?.wallet).toMatch(/Enter a wallet/);
  });
});

describe("wallets", () => {
  const good = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
  it("accepts a checksummed or lowercase address", () => {
    expect(parseWallet(` ${good} `)).toBe(good);
    expect(parseWallet(good.toLowerCase())).toBe(good);
  });
  it("catches a typo in a checksummed address", () => {
    const typo = good.replace("5aAeb", "5aAec");
    expect(parseWallet(typo)).toBeNull();
    expect(checkDraft([{ wallet: typo, gross: "10", rate: "5" }]).errors[0]?.wallet).toMatch(/typo/);
  });
  it("treats two spellings of one wallet as the same person", () => {
    const rows = [good, good.toLowerCase()].map((wallet) => ({ wallet, gross: "10", rate: "5" }));
    expect(checkDraft(rows).errors[1]?.wallet).toMatch(/already/);
  });
});

describe("run", () => {
  it("counts only payslips whose tax and net are right", () => {
    const gross = 1_000_000_001n;
    const tax = taxOf(gross, 750);
    expect(checkMath([{ gross, tax, net: gross - tax, taxBps: 750 }, { gross, tax: 0n, net: gross, taxBps: 750 }, { gross, tax, net: 0n, taxBps: 750 }])).toBe(1);
  });
  it("shows how far a run has got", () => {
    const at = (over: object) => runSteps({ ...base, ...over }).map((s) => (s.done ? s.name : `(${s.name})`)).join(" ");
    expect(at({})).toBe("Created (Budget check) (Payment)");
    expect(at({ budgetCheckRequested: true })).toBe("Created (Checking budget) (Payment)");
    expect(at({ budgetCertified: true })).toBe("Created (Over cap) (Payment)");
    expect(at({ status: RUN.CERTIFIED, budgetCertified: true, budgetPassed: true })).toBe("Created Under cap (Payment)");
    expect(at({ status: RUN.EXECUTED, budgetCertified: true, budgetPassed: true })).toBe("Created Under cap Payment sent");
    expect(at({ status: RUN.CANCELLED })).toBe("Created Cancelled");
  });
  it("names where a run stands in a list", () => {
    expect(runStatus(base)).toBe("Budget check");
    expect(runStatus({ ...base, budgetCertified: true })).toBe("Over cap");
    expect(runStatus({ ...base, status: RUN.CERTIFIED, budgetCertified: true, budgetPassed: true })).toBe("Ready to pay");
    expect(runStatus({ ...base, status: RUN.EXECUTED })).toBe("Payment sent");
    expect(runStatus({ ...base, status: RUN.CANCELLED })).toBe("Cancelled");
  });
  it("makes a 32 byte id", () => expect(newRunId()).toMatch(/^0x[0-9a-f]{64}$/));
});
