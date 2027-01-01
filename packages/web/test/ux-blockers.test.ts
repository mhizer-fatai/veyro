import { decodeFunctionResult, encodeAbiParameters } from "viem";
import { describe, expect, it } from "vitest";
import { invoicePayAbi, payrollVaultAbi } from "../src/generated/abi";
import { resolveSponsorship } from "../src/lib/privy";
import { classifySolvencyProbe, legacyPaymentDecision, legacyVaultAbi, withSolvencyDefaults } from "../src/lib/solvency";
import { activeWalletKind, chooseActiveWallet, delegationTarget, sponsoredFallback } from "../src/lib/wallet-choice";

describe("sponsorship policy gating", () => {
  it("sponsors only with app ID, key and policy", () => {
    expect(resolveSponsorship({ privyAppId: "app", pimlicoApiKey: "key", pimlicoPolicyId: "sp_1" })).toEqual({ sponsored: true, configError: null });
  });
  it("never sponsors uncapped when the policy is missing", () => {
    const result = resolveSponsorship({ privyAppId: "app", pimlicoApiKey: "key", pimlicoPolicyId: "" });
    expect(result.sponsored).toBe(false);
    expect(result.configError).toMatch(/VITE_PIMLICO_SPONSORSHIP_POLICY_ID is missing/);
  });
  it("reports a policy without a key, and stays quiet with no Privy", () => {
    expect(resolveSponsorship({ privyAppId: "app", pimlicoApiKey: "", pimlicoPolicyId: "sp_1" }).configError).toMatch(/VITE_PIMLICO_API_KEY is missing/);
    expect(resolveSponsorship({ privyAppId: "", pimlicoApiKey: "", pimlicoPolicyId: "" })).toEqual({ sponsored: false, configError: null });
  });
});

describe("wallet selection", () => {
  const embedded = { address: "0xAAA", walletClientType: "privy" };
  const external = { address: "0xBBB", walletClientType: "metamask" };
  it("keeps the explicitly chosen wallet active", () => {
    expect(chooseActiveWallet([embedded, external], "external")).toBe(external);
    expect(chooseActiveWallet([external, embedded], "passkey")).toBe(embedded);
    expect(chooseActiveWallet([external], "passkey")).toBeUndefined();
  });
  it("prefers the passkey wallet with no choice yet", () => {
    expect(chooseActiveWallet([external, embedded], null)).toBe(embedded);
    expect(chooseActiveWallet([external], null)).toBe(external);
  });
  it("names the active kind by address", () => {
    expect(activeWalletKind([embedded, external], "0xbbb")).toBe("external");
    expect(activeWalletKind([embedded, external], "0xaaa")).toBe("passkey");
    expect(activeWalletKind([embedded], "0xccc")).toBeUndefined();
  });
});

describe("7702 delegation target", () => {
  it("reads the delegation address and rejects anything else", () => {
    expect(delegationTarget(`0xef0100${"AB".repeat(20)}`)).toBe(`0x${"ab".repeat(20)}`);
    expect(delegationTarget("0xef0100")).toBeNull();
    expect(delegationTarget("0x60806040")).toBeNull();
    expect(delegationTarget(undefined)).toBeNull();
  });
});

describe("sponsored fallback", () => {
  it("self-pays only when not submitted and funded", () => {
    expect(sponsoredFallback("not-submitted", 10n, 3n)).toBe("self-pay");
    expect(sponsoredFallback("not-submitted", 2n, 3n)).toBe("needs-funds");
    expect(sponsoredFallback("not-submitted", undefined, 3n)).toBe("needs-funds");
  });
  it("never resends an ambiguous or reverted operation", () => {
    expect(sponsoredFallback("ambiguous", 10n, 3n)).toBe("do-not-resend");
    expect(sponsoredFallback("reverted", 10n, 3n)).toBe("do-not-resend");
  });
});

describe("legacy vault detection", () => {
  it("classifies success, revert and RPC failure", () => {
    expect(classifySolvencyProbe({ ok: true })).toBe("supported");
    expect(classifySolvencyProbe({ ok: false, error: new Error("execution reverted") })).toBe("legacy");
    const nested = Object.assign(new Error("call failed"), { cause: Object.assign(new Error("x"), { name: "ContractFunctionRevertedError" }) });
    expect(classifySolvencyProbe({ ok: false, error: nested })).toBe("legacy");
    expect(classifySolvencyProbe({ ok: false, error: new Error("HTTP request failed") })).toBe("unknown");
  });
  it("requires explicit confirmation for legacy, never pays on unknown", () => {
    expect(legacyPaymentDecision("supported", false)).toBe("certify");
    expect(legacyPaymentDecision("legacy", false)).toBe("needs-confirmation");
    expect(legacyPaymentDecision("legacy", true)).toBe("legacy-confirmed");
    expect(legacyPaymentDecision("unknown", true)).toBe("unknown");
    expect(legacyPaymentDecision(undefined, true)).toBe("unknown");
  });
  it("legacy ABI decodes pre-solvency structs that the current ABI cannot", () => {
    for (const [abi, name] of [[payrollVaultAbi, "getRun"], [invoicePayAbi, "getInvoice"]] as const) {
      const legacy = legacyVaultAbi(abi);
      const legacyFn = legacy.find((item) => item.type === "function" && item.name === name) as { outputs: readonly { type: string; components?: { name: string; type: string }[] }[] };
      const components = legacyFn.outputs[0]!.components!;
      expect(components.some((c) => c.name.startsWith("solvency") || c.name === "reservationActive" || c.name === "totalGross128")).toBe(false);
      const value = Object.fromEntries(components.map((c) => [c.name, c.type === "bool" ? false : c.type === "address" ? `0x${"11".repeat(20)}` : c.type === "bytes32" ? `0x${"22".repeat(32)}` : c.type === "string" ? "x" : 0n]));
      const data = encodeAbiParameters(legacyFn.outputs as never, [value] as never);
      const decoded = (decodeFunctionResult as (args: unknown) => Record<string, unknown>)({ abi: legacy, functionName: name, data });
      expect(decoded.id).toBe(value.id);
      expect(() => (decodeFunctionResult as (args: unknown) => unknown)({ abi, functionName: name, data })).toThrow();
      expect(withSolvencyDefaults(decoded).reservationActive).toBe(false);
    }
  });
});
