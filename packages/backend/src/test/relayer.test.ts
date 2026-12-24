import { afterEach, describe, expect, it } from "vitest";
import { createHarness, RELAYER_ADDRESS, type Harness } from "./harness.js";

const harnesses: Harness[] = [];
async function newHarness(options: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness(options);
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

const ONE_TBNB = 1_000_000_000_000_000_000n;
const DRIP_WEI = 20_000_000_000_000_000n; // 0.02 tBNB — matches DEFAULT_RELAYER_CONFIG
const MIN_BALANCE_WEI = 5_000_000_000_000_000n; // 0.005 tBNB

interface AuditRow {
  action: string;
  actor_wallet: string | null;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, unknown>;
}

async function gasAuditRows(h: Harness): Promise<AuditRow[]> {
  const result = await h.db.query<AuditRow>(
    `SELECT action, actor_wallet, entity_type, entity_id, metadata
     FROM audit_log WHERE action LIKE 'GAS_DRIP_%' ORDER BY created_at ASC, action ASC`,
  );
  return result.rows;
}

describe("Gas Station status", () => {
  it("reports relayer configuration and balance for the authenticated wallet without leaking secrets", async () => {
    const h = await newHarness();
    const owner = await h.signIn("owner");
    if (!h.chain) throw new Error("expected fake chain");

    // Unauthenticated requests are rejected.
    expect((await h.get("/api/v1/relayer/status")).status).toBe(401);
    expect((await h.post("/api/v1/relayer/gas", undefined, {})).status).toBe(401);

    // Fresh wallet, relayer funded with 1 tBNB.
    h.chain.setBalance(RELAYER_ADDRESS, ONE_TBNB);
    const status = await h.get("/api/v1/relayer/status", owner.token);
    expect(status.status).toBe(200);
    expect(status.body).toEqual({
      enabled: true,
      chainId: 97,
      dripWei: DRIP_WEI.toString(),
      minBalanceWei: MIN_BALANCE_WEI.toString(),
      dailyBudgetWei: "200000000000000000",
      cooldownSeconds: 86_400,
      relayerAddress: RELAYER_ADDRESS,
      relayerBalanceWei: ONE_TBNB.toString(),
      lastDrip: null,
      nextEligibleAt: null,
    });
    expect(Object.keys(status.body).sort()).not.toContain("privateKey");
    expect(JSON.stringify(status.body)).not.toMatch(/private/i);
    expect(h.chain.getBalanceCalls).toBe(1);

    // Relayer RPC read failures degrade gracefully to null instead of failing the whole status call.
    h.chain.getBalance = async () => {
      throw new Error("rpc unavailable");
    };
    const degraded = await h.get("/api/v1/relayer/status", owner.token);
    expect(degraded.status).toBe(200);
    expect(degraded.body).toMatchObject({ enabled: true, relayerAddress: RELAYER_ADDRESS, relayerBalanceWei: null });
  });

  it("reports the relayer as disabled when no chain is configured or the feature flag is off", async () => {
    const noChain = await newHarness({ relayerChain: null });
    const owner1 = await noChain.signIn("owner");
    const status1 = await noChain.get("/api/v1/relayer/status", owner1.token);
    expect(status1.body).toMatchObject({
      enabled: false,
      relayerAddress: null,
      relayerBalanceWei: null,
      lastDrip: null,
      nextEligibleAt: null,
    });
    const gas1 = await noChain.post("/api/v1/relayer/gas", owner1.token, {});
    expect(gas1.status).toBe(503);
    expect(gas1.body).toMatchObject({ error: "relayer_disabled", message: "Gas Station relayer is disabled" });

    const flagOff = await newHarness({ relayerConfig: { enabled: false } });
    const owner2 = await flagOff.signIn("owner");
    const status2 = await flagOff.get("/api/v1/relayer/status", owner2.token);
    expect(status2.body).toMatchObject({ enabled: false, relayerAddress: RELAYER_ADDRESS });
    const gas2 = await flagOff.post("/api/v1/relayer/gas", owner2.token, {});
    expect(gas2.status).toBe(503);
    expect(gas2.body.error).toBe("relayer_disabled");
    expect(flagOff.chain?.sent).toEqual([]);
  });
});

describe("Gas Station drips", () => {
  it("returns 'sufficient' without sending when the wallet is already funded above the minimum", async () => {
    const h = await newHarness();
    const owner = await h.signIn("owner");
    if (!h.chain) throw new Error("expected fake chain");
    h.chain.setBalance(RELAYER_ADDRESS, ONE_TBNB);
    h.chain.setBalance(owner.address, MIN_BALANCE_WEI); // exactly at the threshold qualifies

    const res = await h.post("/api/v1/relayer/gas", owner.token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "sufficient", balanceWei: MIN_BALANCE_WEI.toString() });
    expect(h.chain.sent).toEqual([]);
    expect(h.chain.sendCalls).toBe(0);
    expect(await gasAuditRows(h)).toEqual([]);
    expect((await h.db.query("SELECT 1 FROM gas_drips")).rows).toHaveLength(0);
  });

  it("sends one drip, records PENDING → SENT with audit logs, then enforces the cooldown", async () => {
    const h = await newHarness();
    const owner = await h.signIn("owner");
    if (!h.chain) throw new Error("expected fake chain");
    h.chain.setBalance(RELAYER_ADDRESS, ONE_TBNB);
    h.chain.setBalance(owner.address, 0n);

    const res = await h.post("/api/v1/relayer/gas", owner.token);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("sent");
    const drip = res.body.drip;
    expect(drip).toMatchObject({
      walletAddress: owner.address,
      amountWei: DRIP_WEI.toString(),
      status: "SENT",
      reason: "signup",
    });
    expect(drip.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(drip.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(new Date(drip.createdAt).toString()).not.toBe("Invalid Date");

    // Chain interaction: exactly one drip to the caller's wallet.
    expect(h.chain.sent).toEqual([{ to: owner.address, amountWei: DRIP_WEI }]);

    // Persisted row (including the hashed IP; no plaintext IP stored).
    const rows = await h.db.query<{
      status: string;
      amount_wei: string;
      tx_hash: string;
      reason: string;
      ip_hash: string | null;
    }>("SELECT status, amount_wei, tx_hash, reason, ip_hash FROM gas_drips WHERE id = $1", [drip.id]);
    expect(rows.rows[0]).toMatchObject({ status: "SENT", tx_hash: drip.txHash, reason: "signup" });
    expect(String(rows.rows[0]!.amount_wei)).toBe(DRIP_WEI.toString());
    expect(rows.rows[0]!.ip_hash).toMatch(/^[0-9a-f]{64}$/);

    // Audit trail: REQUESTED then SENT, wallet-scoped (org_id null), no secret material.
    const audit = await gasAuditRows(h);
    expect(audit.map((r) => r.action).sort()).toEqual(["GAS_DRIP_REQUESTED", "GAS_DRIP_SENT"]);
    for (const row of audit) {
      expect(row.entity_type).toBe("GAS_DRIP");
      expect(row.entity_id).toBe(drip.id);
      expect(row.actor_wallet).toBe(owner.address);
    }
    expect(audit.find((r) => r.action === "GAS_DRIP_REQUESTED")!.metadata).toEqual({
      amountWei: DRIP_WEI.toString(),
      reason: "signup",
    });
    expect(audit.find((r) => r.action === "GAS_DRIP_SENT")!.metadata).toEqual({
      txHash: drip.txHash,
      amountWei: DRIP_WEI.toString(),
    });

    // Status now reflects last drip + next eligibility.
    const status = await h.get("/api/v1/relayer/status", owner.token);
    expect(status.body.lastDrip).toMatchObject({ id: drip.id, status: "SENT", txHash: drip.txHash });
    const expectedNext = new Date(new Date(drip.createdAt).getTime() + 86_400 * 1000).toISOString();
    expect(status.body.nextEligibleAt).toBe(expectedNext);

    // Second request within the cooldown → 429 with retry metadata; nothing sent or persisted.
    const cooldown = await h.post("/api/v1/relayer/gas", owner.token, { reason: "retry" });
    expect(cooldown.status).toBe(429);
    expect(cooldown.body.error).toBe("rate_limited");
    expect(cooldown.body.message).toBe("Gas drip cooldown is active — try again later");
    expect(cooldown.body.details.nextEligibleAt).toBe(expectedNext);
    expect(cooldown.body.details.retryAfterSeconds).toBeGreaterThan(86_000);
    expect(cooldown.body.details.retryAfterSeconds).toBeLessThanOrEqual(86_400);
    expect(h.chain.sendCalls).toBe(1);
    expect((await h.db.query("SELECT 1 FROM gas_drips")).rows).toHaveLength(1);
    expect((await gasAuditRows(h)).map((r) => r.action)).toEqual(["GAS_DRIP_REQUESTED", "GAS_DRIP_SENT"]);

    // Cooldown is per wallet: a different wallet still gets its own drip.
    const approver = await h.signIn("approver");
    const other = await h.post("/api/v1/relayer/gas", approver.token, { reason: "onboarding" });
    expect(other.status).toBe(200);
    expect(other.body.drip).toMatchObject({ walletAddress: approver.address, reason: "onboarding", status: "SENT" });
    expect(h.chain.sent).toHaveLength(2);

    // A new joiner whose wallet is already funded gets nothing even inside their own cooldown window.
    h.chain.setBalance(approver.address, ONE_TBNB / 10n);
    const alreadyFunded = await h.post("/api/v1/relayer/gas", approver.token);
    expect(alreadyFunded.status).toBe(200);
    expect(alreadyFunded.body.status).toBe("sufficient");
  });

  it("blocks drips when the relayer wallet is underfunded", async () => {
    const h = await newHarness();
    const owner = await h.signIn("owner");
    if (!h.chain) throw new Error("expected fake chain");
    h.chain.setBalance(RELAYER_ADDRESS, DRIP_WEI - 1n);
    h.chain.setBalance(owner.address, 0n);

    const res = await h.post("/api/v1/relayer/gas", owner.token, {});
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      error: "relayer_underfunded",
      message: "Gas Station relayer wallet is underfunded",
    });
    expect(h.chain.sent).toEqual([]);
    expect((await h.db.query("SELECT 1 FROM gas_drips")).rows).toHaveLength(0);
    expect(await gasAuditRows(h)).toEqual([]);
  });

  it("marks a failed send as FAILED, returns 502, and lets the user retry immediately", async () => {
    const h = await newHarness();
    const owner = await h.signIn("owner");
    if (!h.chain) throw new Error("expected fake chain");
    h.chain.setBalance(RELAYER_ADDRESS, ONE_TBNB);
    h.chain.setBalance(owner.address, 0n);
    h.chain.failNext = true;

    const failed = await h.post("/api/v1/relayer/gas", owner.token, { reason: "first attempt" });
    expect(failed.status).toBe(502);
    expect(failed.body).toMatchObject({ error: "upstream_error", message: "Failed to send the tBNB gas drip" });
    expect(h.chain.sendCalls).toBe(1);
    expect(h.chain.sent).toEqual([]);

    const rows = await h.db.query<{ id: string; status: string; tx_hash: string | null; reason: string }>(
      "SELECT id, status, tx_hash, reason FROM gas_drips",
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ status: "FAILED", tx_hash: null, reason: "first attempt" });

    const audit = await gasAuditRows(h);
    expect(audit.map((r) => r.action).sort()).toEqual(["GAS_DRIP_FAILED", "GAS_DRIP_REQUESTED"]);
    const failedAudit = audit.find((r) => r.action === "GAS_DRIP_FAILED")!;
    expect(failedAudit.entity_id).toBe(rows.rows[0]!.id);
    expect(failedAudit.metadata).toEqual({ error: "fake rpc failure" });

    // A FAILED attempt does not start the cooldown: status shows no nextEligibleAt and a retry succeeds.
    const status = await h.get("/api/v1/relayer/status", owner.token);
    expect(status.body.lastDrip).toMatchObject({ id: rows.rows[0]!.id, status: "FAILED" });
    expect(status.body.nextEligibleAt).toBeNull();

    const retry = await h.post("/api/v1/relayer/gas", owner.token, { reason: "retry after failure" });
    expect(retry.status).toBe(200);
    expect(retry.body.drip).toMatchObject({ status: "SENT", reason: "retry after failure" });
    expect(h.chain.sent).toHaveLength(1);

    const finalAudit = await gasAuditRows(h);
    expect(finalAudit.map((r) => r.action)).toEqual([
      "GAS_DRIP_REQUESTED",
      "GAS_DRIP_FAILED",
      "GAS_DRIP_REQUESTED",
      "GAS_DRIP_SENT",
    ]);
  });

  it("enforces the daily budget across wallets and rolls back the pending drip when exhausted", async () => {
    // Daily budget only covers two drips (0.05 / 0.02) and the cooldown is disabled to isolate the budget check.
    const h = await newHarness({
      relayerConfig: { dailyBudgetWei: 50_000_000_000_000_000n, cooldownSeconds: 0 },
    });
    const [owner, approver, ops] = await Promise.all([h.signIn("owner"), h.signIn("approver"), h.signIn("ops")]);
    if (!h.chain) throw new Error("expected fake chain");
    h.chain.setBalance(RELAYER_ADDRESS, ONE_TBNB);
    for (const s of [owner, approver, ops]) h.chain.setBalance(s.address, 0n);

    const first = await h.post("/api/v1/relayer/gas", owner.token, {});
    expect(first.status).toBe(200);
    const second = await h.post("/api/v1/relayer/gas", approver.token, {});
    expect(second.status).toBe(200);

    const third = await h.post("/api/v1/relayer/gas", ops.token, {});
    expect(third.status).toBe(429);
    expect(third.body.error).toBe("rate_limited");
    expect(third.body.message).toBe("Daily Gas Station budget is exhausted");
    expect(third.body.details).toEqual({
      dailyBudgetWei: "50000000000000000",
      spentWei: "40000000000000000",
    });

    // Only the two successful drips exist; the exhausted attempt was rolled back (no PENDING row left behind).
    expect(h.chain.sent).toHaveLength(2);
    const rows = await h.db.query<{ wallet_address: string; status: string }>(
      "SELECT wallet_address, status FROM gas_drips ORDER BY created_at",
    );
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows.map((r) => r.wallet_address)).toEqual([owner.address, approver.address]);
    expect((await gasAuditRows(h)).map((r) => r.action).sort()).toEqual([
      "GAS_DRIP_REQUESTED",
      "GAS_DRIP_REQUESTED",
      "GAS_DRIP_SENT",
      "GAS_DRIP_SENT",
    ]);
    expect((await h.post("/api/v1/relayer/gas", ops.token, {})).status).toBe(429);
  });

  it("applies the per-IP route rate limit to POST /relayer/gas", async () => {
    const h = await newHarness({ rateLimits: { relayerGasMax: 2, timeWindow: "1 minute" } });
    const owner = await h.signIn("owner");
    if (!h.chain) throw new Error("expected fake chain");
    h.chain.setBalance(owner.address, ONE_TBNB); // every request short-circuits as "sufficient"

    const first = await h.post("/api/v1/relayer/gas", owner.token, {});
    const second = await h.post("/api/v1/relayer/gas", owner.token, {});
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const third = await h.post("/api/v1/relayer/gas", owner.token, {});
    expect(third.status).toBe(429);
    expect(third.body.error).toBe("rate_limited");

    // The rate limit is scoped to the gas endpoint: status and other routes keep working.
    expect((await h.get("/api/v1/relayer/status", owner.token)).status).toBe(200);
    expect((await h.get("/api/v1/health")).status).toBe(200);
  });
});
