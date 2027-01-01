import { QueryClient, dehydrate } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { CACHE_KEY, CACHE_VERSION, clearPersistedCache, createCachePersister, deserializeCache, isPersistedQuery, serializeCache, shouldPersistQuery } from "../src/lib/cache";

describe("query cache persistence", () => {
  it("keeps only plain contract reads, never company directory or records", () => {
    for (const key of [
      ["company", "mine", "user-1"],
      ["company", "jobs", "user-1"],
      ["company", "org-1", "people"],
      ["company", "org-1", "vendors"],
      ["company", "org-1", "runs"],
      ["company", "org-1", "invoices"],
      ["company", "org-1", "get-paid"],
    ]) expect(isPersistedQuery(key)).toBe(false);
    expect(isPersistedQuery(["readContract", { address: "0x1", functionName: "getRun" }])).toBe(true);
    expect(isPersistedQuery(["readContracts", { contracts: [] }])).toBe(true);
    expect(isPersistedQuery(["balance", { address: "0x1" }])).toBe(true);
  });

  it("never keeps decrypted amounts, log scans, catch-up posts or gas status", () => {
    expect(isPersistedQuery(["zama.decryption", { encryptedValue: "0x1" }])).toBe(false);
    expect(isPersistedQuery(["zama.confidentialBalance", { tokenAddress: "0x1" }])).toBe(false);
    expect(isPersistedQuery(["zama.hasPermit", { contractAddresses: [] }])).toBe(false);
    expect(isPersistedQuery(["activity", "payroll", "0xVault"])).toBe(false);
    expect(isPersistedQuery(["activity", "invoices", "0xBills"])).toBe(false);
    expect(isPersistedQuery(["company", "org-1", "catch-up", "runs", "CERTIFIED:true:", ["run-1/certify"]])).toBe(false);
    expect(isPersistedQuery(["company", "gas", "user-1"])).toBe(false);
    expect(isPersistedQuery([42])).toBe(false);
  });

  it("round-trips contract reads with bigint and record lists with Map", () => {
    const runs = new Map<string, unknown>([["0xabc", { status: "EXECUTED", payslipCount: 2n, holds: new Map([["tax", 5600n]]) }]]);
    const original = { company: null, runs, amount: 10n ** 18n, list: [1n, "two", { three: 3n }] };
    const restored = deserializeCache(serializeCache(original)) as typeof original;
    expect(restored.amount).toBe(10n ** 18n);
    expect(restored.company).toBeNull();
    expect(restored.list[0]).toBe(1n);
    expect(restored.runs).toBeInstanceOf(Map);
    const run = restored.runs.get("0xabc") as { status: string; payslipCount: bigint; holds: Map<string, bigint> };
    expect(run.status).toBe("EXECUTED");
    expect(run.payslipCount).toBe(2n);
    expect(run.holds).toBeInstanceOf(Map);
    expect(run.holds.get("tax")).toBe(5600n);
  });

  it("saves only the queries meant to be kept, and restores them intact", () => {
    const client = new QueryClient();
    client.setQueryData(["company", "org-1", "people"], [{ username: "ada", email: "ada@example.test", fullName: "Ada Obi" }]);
    client.setQueryData(["company", "org-1", "invoices"], [{ invoiceNumber: "INV-PRIVATE-1", dueDate: "2027-02-01" }]);
    client.setQueryData(["company", "org-1", "runs"], new Map([["0xabc", { status: "EXECUTED" }]]));
    client.setQueryData(["readContract", { address: "0x1", functionName: "getBudgetCap" }], 10n ** 21n);
    client.setQueryData(["zama.decryption", { encryptedValue: "0x1" }], { "0x1": 46500n });
    client.setQueryData(["activity", "payroll", "0xVault"], { runs: [], txs: new Map() });
    client.setQueryData(["company", "gas", "user-1"], { enabled: true });

    const saved = dehydrate(client, { shouldDehydrateQuery: shouldPersistQuery });
    expect(saved.queries.map((query) => query.queryKey[0])).toEqual(["readContract"]);
    expect(saved.queries).toHaveLength(1);

    const text = serializeCache(saved);
    expect(text).not.toContain("zama.decryption");
    expect(text).not.toContain("46500");
    expect(text).not.toContain("0xVault");
    expect(text).not.toContain("ada@example.test");
    expect(text).not.toContain("Ada Obi");
    expect(text).not.toContain("INV-PRIVATE-1");

    const restored = deserializeCache(text) as { queries: { queryKey: unknown[]; state: { data: unknown } }[] };
    const cap = restored.queries.find((query) => query.queryKey[0] === "readContract");
    expect(cap?.state.data).toBe(10n ** 21n);
  });

  it("writes to storage under its own key and restores from it", async () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    } as Storage;
    const client = new QueryClient();
    client.setQueryData(["readContract", { address: "0x1", functionName: "owner" }], "0xabc");
    const saved = { timestamp: Date.now(), buster: CACHE_VERSION, clientState: dehydrate(client, { shouldDehydrateQuery: shouldPersistQuery }) };
    const persister = createCachePersister(storage);
    persister.persistClient(saved);
    await new Promise((resolve) => setTimeout(resolve, 900)); // the persister throttles saves
    expect(data.has(CACHE_KEY)).toBe(true);
    const restored = await persister.restoreClient();
    expect(restored?.clientState.queries[0]?.state.data).toBe("0xabc");
    await persister.removeClient();
    expect(data.has(CACHE_KEY)).toBe(false);
  });

  it("clears persisted query and activity data on sign-out or wallet change", () => {
    const data = new Map<string, string>([
      [CACHE_KEY, "cached"],
      ["veyro.activity.v1:97:payroll:0xabc", "scan"],
      ["veyro.activity.v1:97:bills:0xdef", "scan"],
      ["veyro.side", "business"],
    ]);
    const storage = {
      get length() { return data.size; },
      key: (index: number) => [...data.keys()][index] ?? null,
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    } as Storage;
    clearPersistedCache(storage);
    expect([...data.keys()]).toEqual(["veyro.side"]);
  });
});
