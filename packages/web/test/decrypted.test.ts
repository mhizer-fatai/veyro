import type { Address, Hex } from "viem";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetDecrypted, lastFigure, rememberAmount, rememberedAmount } from "../src/lib/decrypted";

const TOKEN = "0xbD875FBC6048461f703691793049Da082CeF9e78" as Address;
const VAULT = "0x992fe400609b985f10599f4b1843a464d3c07406" as Address;
const H1 = `0x${"11".repeat(32)}` as Hex;
const H2 = `0x${"22".repeat(32)}` as Hex;

describe("decrypted figures kept in memory", () => {
  beforeEach(() => forgetDecrypted());

  it("remembers what a handle decrypted to, per contract", () => {
    rememberAmount(TOKEN, H1, 1_350_000_000n);
    expect(rememberedAmount(TOKEN, H1)).toBe(1_350_000_000n);
    expect(rememberedAmount(TOKEN.toLowerCase() as Address, H1)).toBe(1_350_000_000n);
    // The same handle id on another contract is not that value.
    expect(rememberedAmount(VAULT, H1)).toBeUndefined();
    expect(rememberedAmount(TOKEN, H2)).toBeUndefined();
    expect(rememberedAmount(undefined, H1)).toBeUndefined();
  });

  it("keeps the last figure on screen while a new value is being decrypted", () => {
    expect(lastFigure("wallet", 1_350_000_000n)).toBe(1_350_000_000n);
    // A deposit gives the balance a new handle: nothing fresh yet, so the last figure stays.
    expect(lastFigure("wallet", undefined)).toBe(1_350_000_000n);
    // The new value replaces it as soon as it is ready.
    expect(lastFigure("wallet", 450_000_000n)).toBe(450_000_000n);
    expect(lastFigure("wallet", undefined)).toBe(450_000_000n);
    expect(lastFigure("other place", undefined)).toBeUndefined();
    // A real zero is a value too.
    expect(lastFigure("wallet", 0n)).toBe(0n);
    expect(lastFigure("wallet", undefined)).toBe(0n);
  });

  it("forgets every figure when the session locks", () => {
    rememberAmount(TOKEN, H1, 7n);
    lastFigure("wallet", 7n);
    forgetDecrypted();
    expect(rememberedAmount(TOKEN, H1)).toBeUndefined();
    expect(lastFigure("wallet", undefined)).toBeUndefined();
  });
});
