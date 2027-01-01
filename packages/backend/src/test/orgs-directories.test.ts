import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness } from "./harness.js";
import { setupOrg } from "./flows.js";

const harnesses: Harness[] = [];
async function newHarness(): Promise<Harness> {
  const h = await createHarness();
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

function collectKeyNames(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeyNames(item, out);
  } else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out.push(key);
      collectKeyNames(inner, out);
    }
  }
  return out;
}

describe("authentication guard + error envelope", () => {
  it("rejects missing / invalid bearer tokens with a stable envelope", async () => {
    const h = await newHarness();
    const missing = await h.get("/api/v1/orgs");
    expect(missing.status).toBe(401);
    expect(missing.body).toMatchObject({ error: "unauthorized" });

    const invalid = await h.get("/api/v1/orgs", "not-a-jwt");
    expect(invalid.status).toBe(401);
    expect(invalid.body.error).toBe("unauthorized");

    const owner = await h.signIn("owner");
    const malformedId = await h.get("/api/v1/orgs/not-a-uuid", owner.token);
    expect(malformedId.status).toBe(400);
    expect(malformedId.body.error).toBe("bad_request");

    const unknownRoute = await h.get("/api/v1/nope");
    expect(unknownRoute.status).toBe(404);
    expect(unknownRoute.body.error).toBe("not_found");
  });
});

describe("business workspaces and usernames", () => {
  it("creates a workspace with a globally unique business username and lists it only for its owner", async () => {
    const h = await newHarness();
    const [owner, other] = await Promise.all([h.signIn("owner"), h.signIn("stranger")]);

    const created = await h.post("/api/v1/orgs", owner.token, {
      name: "Acme Nigeria Ltd",
      username: "@Acme.NG",
      countryCode: "NG",
      baseCurrency: "USDC",
    });
    expect(created.status).toBe(201);
    expect(created.body.organization).toMatchObject({
      name: "Acme Nigeria Ltd",
      username: "acme.ng",
      countryCode: "NG",
      baseCurrency: "USDC",
      createdBy: owner.userId,
    });
    expect(created.body.organization.role).toBeUndefined();
    const org = created.body.organization;

    // Duplicate usernames are rejected across the registry.
    const dup = await h.post("/api/v1/orgs", other.token, { name: "Copycat Ltd", username: "acme.ng" });
    expect(dup.status).toBe(409);
    expect(dup.body).toMatchObject({
      error: "username_taken",
      message: "Username @acme.ng is already taken",
      details: { username: "acme.ng" },
    });

    for (const bad of ["ab", "bad name", "-leading", "trailing-", "has@sign"]) {
      const res = await h.post("/api/v1/orgs", owner.token, { name: "Bad Handle Ltd", username: bad });
      expect(res.status, `username "${bad}" should be rejected`).toBe(400);
    }
    const missing = await h.post("/api/v1/orgs", owner.token, { name: "No Handle Ltd" });
    expect(missing.status).toBe(400);

    expect((await h.get("/api/v1/orgs", owner.token)).body.organizations.map((o: any) => o.username)).toEqual(["acme.ng"]);
    expect((await h.get("/api/v1/orgs", other.token)).body.organizations).toEqual([]);

    expect((await h.get(`/api/v1/orgs/${org.id}`, owner.token)).body.organization.username).toBe("acme.ng");
    expect((await h.get(`/api/v1/orgs/${org.id}`, other.token)).status).toBe(403);
    expect((await h.patch(`/api/v1/orgs/${org.id}`, other.token, { name: "Hijacked" })).status).toBe(403);
  });

  it("returns the same business when its owner retries the signup, while another wallet still gets username_taken", async () => {
    const h = await newHarness();
    const [owner, other] = await Promise.all([h.signIn("owner"), h.signIn("stranger")]);

    const first = await h.post("/api/v1/orgs", owner.token, { name: "Acme Lagos Ltd", username: "acmelagos" });
    expect(first.status).toBe(201);

    // A retry from the same wallet (e.g. the first reply was lost) is not an error and makes no second business.
    const retry = await h.post("/api/v1/orgs", owner.token, { name: "Acme Lagos Ltd", username: "acmelagos" });
    expect(retry.status).toBe(201);
    expect(retry.body.organization.id).toBe(first.body.organization.id);
    expect((await h.get("/api/v1/orgs", owner.token)).body.organizations).toHaveLength(1);

    const stranger = await h.post("/api/v1/orgs", other.token, { name: "Copycat Ltd", username: "acmelagos" });
    expect(stranger.status).toBe(409);
    expect(stranger.body.error).toBe("username_taken");
  });

  it("lets only the owner update the workspace, renames the business username, and keeps supplier display names in sync", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const { owner, org } = fx;
    const stranger = await h.signIn("approver");

    const renamed = await h.patch(`/api/v1/orgs/${org.id}`, owner.token, {
      name: "Acme Payments Ltd",
      username: "acme.pay",
      kybStatus: "VERIFIED",
      payrollVaultAddress: `0x${"11".repeat(20)}`,
      invoicePayAddress: `0x${"22".repeat(20)}`,
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.organization).toMatchObject({
      name: "Acme Payments Ltd",
      username: "acme.pay",
      kybStatus: "VERIFIED",
      payrollVaultAddress: `0x${"11".repeat(20)}`,
      invoicePayAddress: `0x${"22".repeat(20)}`,
    });

    // The old handle is free again; the new one is reserved.
    const freeRes = await h.post("/api/v1/orgs", stranger.token, { name: "New Co", username: "acme.ng" });
    expect(freeRes.status).toBe(201);
    const takenRes = await h.post("/api/v1/orgs", stranger.token, { name: "New Co 2", username: "acme.pay" });
    expect(takenRes.status).toBe(409);
    expect(takenRes.body.error).toBe("username_taken");

    // Saving with your own current username is idempotent.
    expect((await h.patch(`/api/v1/orgs/${org.id}`, owner.token, { username: "acme.pay" })).status).toBe(200);

    // Renaming a supplier business updates what its buyers see as the supplier name.
    expect((await h.get(`/api/v1/orgs/${org.id}/vendors/${fx.vendorRec.id}`, owner.token)).body.vendor.legalName).toBe(
      "Lagos Cloud Hosting Ltd",
    );
    const supplierRename = await h.patch(`/api/v1/orgs/${fx.supplierOrg.id}`, fx.vendor.token, {
      name: "Lagos Cloud Ltd",
    });
    expect(supplierRename.status).toBe(200);
    const vendorAfter = await h.get(`/api/v1/orgs/${org.id}/vendors/${fx.vendorRec.id}`, owner.token);
    expect(vendorAfter.body.vendor.legalName).toBe("Lagos Cloud Ltd");
    expect(vendorAfter.body.vendor.businessUsername).toBe("lagoscloud.ng");

    // Privileged actions are logged with metadata only (never amount fields).
    const audit = await h.db.query<{ action: string; metadata: Record<string, unknown> }>(
      "SELECT action, metadata FROM audit_log WHERE org_id = $1 ORDER BY id",
      [org.id],
    );
    const actions = new Set(audit.rows.map((row) => row.action));
    expect(actions.has("ORG_CREATED")).toBe(true);
    expect(actions.has("ORG_UPDATED")).toBe(true);
    const keys = collectKeyNames(audit.rows.map((row) => row.metadata));
    expect(keys.some((key) => /amount|gross|netPay|salary|plaintext/i.test(key))).toBe(false);
    expect(keys.some((key) => /username|invoiceNumber|email|taxId|fullName|label/i.test(key))).toBe(false);
  });

  it("retired surfaces (members, approvals, auditors, disclosures, audit log page) are no longer routed", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    for (const [method, path] of [
      ["GET", "members"],
      ["POST", "members"],
      ["GET", "approvals"],
      ["GET", "auditors"],
      ["GET", "disclosure-grants"],
      ["GET", "audit-log"],
      ["GET", "auditor/access"],
    ] as const) {
      const res = await h.call(method, `/api/v1/orgs/${orgId}/${path}`, { token: fx.owner.token });
      expect(res.status, `${method} /${path}`).toBe(404);
    }

    for (const path of ["/api/v1/me/invoices", "/api/v1/me/disclosures"]) {
      const res = await h.get(path, fx.owner.token);
      expect(res.status, path).toBe(404);
    }
  });
});

describe("employees by username: add, claim, release", () => {
  it("adds an employee by username only, rejects duplicates and non-owners, and edits pending details", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const { owner, org } = fx;

    const created = await h.post(`/api/v1/orgs/${org.id}/employees`, owner.token, {
      username: "@Kemi.Ok",
      fullName: "Kemi Okoro",
      email: "kemi@acme.ng",
      department: "Finance",
      taxTemplateCode: "NG_PAYE",
      taxBps: 800,
    });
    expect(created.status).toBe(201);
    expect(created.body.employee).toMatchObject({
      username: "kemi.ok",
      fullName: "Kemi Okoro",
      claimStatus: "PENDING_CLAIM",
      walletAddress: null,
      userId: null,
      claimedAt: null,
      taxBps: 800,
    });
    const kemi = created.body.employee;
    expect(created.body.invite.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(created.body.invite.expiresAt)).toBeGreaterThan(Date.now());
    const storedInvite = await h.db.query<{ token_hash: string }>(
      "SELECT token_hash FROM employee_claim_invites WHERE employee_id = $1",
      [kemi.id],
    );
    expect(storedInvite.rows[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(storedInvite.rows[0]?.token_hash).not.toBe(created.body.invite.token);

    // Duplicate usernames collide with employees and businesses alike (global registry).
    const dupEmp = await h.post(`/api/v1/orgs/${org.id}/employees`, owner.token, {
      username: "kemi.ok",
      fullName: "Kemi Again",
      taxBps: 500,
    });
    expect(dupEmp.status).toBe(409);
    expect(dupEmp.body.error).toBe("username_taken");
    const dupBusiness = await h.post(`/api/v1/orgs/${org.id}/employees`, owner.token, {
      username: "acme.ng",
      fullName: "Not a person",
      taxBps: 500,
    });
    expect(dupBusiness.status).toBe(409);
    expect(dupBusiness.body.error).toBe("username_taken");

    // Only the business owner can use the directory.
    for (const token of [fx.stranger.token, fx.employee.token, fx.vendor.token]) {
      expect(
        (await h.post(`/api/v1/orgs/${org.id}/employees`, token, { username: "nope.one", fullName: "No", taxBps: 0 })).status,
      ).toBe(403);
    }
    expect((await h.get(`/api/v1/orgs/${org.id}/employees`, fx.stranger.token)).status).toBe(403);

    // Search finds the pending employee by username.
    const search = await h.get(`/api/v1/orgs/${org.id}/employees?search=kemi.ok`, owner.token);
    expect(search.status).toBe(200);
    expect(search.body.items.map((e: any) => e.id)).toEqual([kemi.id]);

    // Pending username can be edited; pending details can be edited.
    const renamed = await h.patch(`/api/v1/orgs/${org.id}/employees/${kemi.id}`, owner.token, {
      username: "kemi.ng",
      department: "People",
      taxBps: 750,
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.employee).toMatchObject({ username: "kemi.ng", department: "People", taxBps: 750 });

    const takenRename = await h.patch(`/api/v1/orgs/${org.id}/employees/${kemi.id}`, owner.token, {
      username: "ada.ng",
    });
    expect(takenRename.status).toBe(409);
    expect(takenRename.body.error).toBe("username_taken");

    // Releasing a claim that never happened is a conflict.
    expect((await h.post(`/api/v1/orgs/${org.id}/employees/${kemi.id}/release-claim`, owner.token)).status).toBe(409);
  });

  it("claims a pending employee username with a wallet, is idempotent, and rejects wrong claims", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const kemi = await h.signIn("ops");

    const added = await h.post(`/api/v1/orgs/${fx.org.id}/employees`, fx.owner.token, {
      username: "kemi.ok",
      fullName: "Kemi Okoro",
      taxBps: 750,
    });
    expect(added.status).toBe(201);
    const employee = added.body.employee;

    // Not found / wrong account type / not claimed yet.
    const missing = await h.post("/api/v1/claims/employee", kemi.token, { username: "nobody.here" });
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: "claim_not_found", details: { username: "nobody.here" } });

    const wrongType = await h.post("/api/v1/claims/employee", kemi.token, { username: "acme.ng" });
    expect(wrongType.status).toBe(409);
    expect(wrongType.body).toMatchObject({
      error: "claim_wrong_type",
      details: { username: "acme.ng", accountType: "BUSINESS" },
    });

    expect((await h.get("/api/v1/me/employee", kemi.token)).body.items).toEqual([]);

    // Knowing the username is not enough, and a wrong token does not consume the real invite.
    const usernameOnly = await h.post("/api/v1/claims/employee", fx.stranger.token, { username: "kemi.ok" });
    expect(usernameOnly.status).toBe(403);
    expect(usernameOnly.body.error).toBe("claim_invite_invalid");
    const wrongToken = await h.post("/api/v1/claims/employee", fx.stranger.token, {
      username: "kemi.ok",
      inviteToken: "A".repeat(43),
    });
    expect(wrongToken.status).toBe(403);
    expect(wrongToken.body.error).toBe("claim_invite_invalid");

    // Reissuing revokes the first invite; only the newest token can claim.
    const reissued = await h.post(`/api/v1/orgs/${fx.org.id}/employees/${employee.id}/claim-invite`, fx.owner.token);
    expect(reissued.status).toBe(200);
    expect(reissued.body.invite.token).not.toBe(added.body.invite.token);
    const oldToken = await h.post("/api/v1/claims/employee", kemi.token, {
      username: "kemi.ok",
      inviteToken: added.body.invite.token,
    });
    expect(oldToken.status).toBe(403);
    expect(oldToken.body.error).toBe("claim_invite_invalid");

    const claimed = await h.post("/api/v1/claims/employee", kemi.token, {
      username: "@Kemi.OK",
      inviteToken: reissued.body.invite.token,
    });
    expect(claimed.status).toBe(200);
    expect(claimed.body.organization).toMatchObject({ id: fx.org.id, name: "Acme Nigeria Ltd", username: "acme.ng" });
    expect(claimed.body.employee).toMatchObject({
      id: employee.id,
      username: "kemi.ok",
      claimStatus: "CLAIMED",
      walletAddress: kemi.address,
    });
    // Claim response is minimized: no directory PII or tax details.
    expect(claimed.body.employee).not.toHaveProperty("fullName");
    expect(claimed.body.employee).not.toHaveProperty("email");
    expect(claimed.body.employee).not.toHaveProperty("taxId");
    expect(claimed.body.employee).not.toHaveProperty("department");
    expect(claimed.body.employee).not.toHaveProperty("taxBps");
    expect(claimed.body.employee).not.toHaveProperty("userId");

    // Idempotent when the same wallet claims again; other wallets are blocked.
    const again = await h.post("/api/v1/claims/employee", kemi.token, { username: "kemi.ok" });
    expect(again.status).toBe(200);
    expect(again.body.employee.id).toBe(employee.id);
    const stolen = await h.post("/api/v1/claims/employee", fx.stranger.token, { username: "kemi.ok" });
    expect(stolen.status).toBe(409);
    expect(stolen.body.error).toBe("claim_already_claimed");

    const consumed = await h.post("/api/v1/claims/employee", fx.stranger.token, {
      username: "kemi.ok",
      inviteToken: reissued.body.invite.token,
    });
    expect(consumed.status).toBe(409);
    expect(consumed.body.error).toBe("claim_already_claimed");
    expect((await h.post(`/api/v1/orgs/${fx.org.id}/employees/${employee.id}/claim-invite`, fx.owner.token)).status).toBe(409);

    // The owner sees the claimed state and wallet.
    const listed = await h.get(`/api/v1/orgs/${fx.org.id}/employees/${employee.id}`, fx.owner.token);
    expect(listed.body.employee).toMatchObject({ claimStatus: "CLAIMED", walletAddress: kemi.address });

    // Claimed usernames cannot be renamed.
    const lockedRename = await h.patch(`/api/v1/orgs/${fx.org.id}/employees/${employee.id}`, fx.owner.token, {
      username: "kemi.new",
    });
    expect(lockedRename.status).toBe(409);
    expect(lockedRename.body.error).toBe("conflict");

    // Employee portal identity lists the employment, including the employer's payroll vault.
    const vaultAddr = `0x${"ab".repeat(20)}`;
    expect((await h.patch(`/api/v1/orgs/${fx.org.id}`, fx.owner.token, { payrollVaultAddress: vaultAddr })).status).toBe(200);
    const mine = await h.get("/api/v1/me/employee", kemi.token);
    expect(mine.status).toBe(200);
    expect(mine.body.items).toEqual([
      expect.objectContaining({
        employeeId: employee.id,
        orgName: "Acme Nigeria Ltd",
        username: "kemi.ok",
        payrollVaultAddress: vaultAddr,
      }),
    ]);
  });

  it("releases a claimed username back to PENDING_CLAIM so another wallet can claim it", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const newWallet = await h.signIn("ops2");

    const released = await h.post(`/api/v1/orgs/${fx.org.id}/employees/${fx.employeeRec.id}/release-claim`, fx.owner.token);
    expect(released.status).toBe(200);
    expect(released.body.employee).toMatchObject({
      username: "ada.ng",
      claimStatus: "PENDING_CLAIM",
      walletAddress: null,
      userId: null,
      claimedAt: null,
    });

    // The previous employee wallet no longer lists the employment.
    expect((await h.get("/api/v1/me/employee", fx.employee.token)).body.items).toEqual([]);
    expect((await h.post(`/api/v1/orgs/${fx.org.id}/employees/${fx.employeeRec.id}/release-claim`, fx.employee.token)).status).toBe(403);

    // Release does not reopen username-only claiming: the owner must issue a fresh invite.
    const usernameOnly = await h.post("/api/v1/claims/employee", newWallet.token, { username: "ada.ng" });
    expect(usernameOnly.status).toBe(403);
    expect(usernameOnly.body.error).toBe("claim_invite_invalid");
    const invite = await h.post(`/api/v1/orgs/${fx.org.id}/employees/${fx.employeeRec.id}/claim-invite`, fx.owner.token);
    expect(invite.status).toBe(200);
    const reclaimed = await h.post("/api/v1/claims/employee", newWallet.token, {
      username: "ada.ng",
      inviteToken: invite.body.invite.token,
    });
    expect(reclaimed.status).toBe(200);
    expect(reclaimed.body.employee).toMatchObject({ claimStatus: "CLAIMED", walletAddress: newWallet.address });

    // Inactive employees cannot claim — the owner must reactivate them first.
    const inactiveRes = await h.post(`/api/v1/orgs/${fx.org.id}/employees`, fx.owner.token, {
      username: "inactive.one",
      fullName: "Inactive Person",
      taxBps: 0,
    });
    expect(inactiveRes.status).toBe(201);
    expect(
      (await h.patch(`/api/v1/orgs/${fx.org.id}/employees/${inactiveRes.body.employee.id}`, fx.owner.token, { status: "INACTIVE" }))
        .status,
    ).toBe(200);
    const approver = await h.signIn("approver");
    const inactiveClaim = await h.post("/api/v1/claims/employee", approver.token, { username: "inactive.one", inviteToken: inactiveRes.body.invite.token });
    expect(inactiveClaim.status).toBe(409);
    expect(inactiveClaim.body.message).toMatch(/not active/i);

    // Expired invites fail closed; a reissued invite works.
    const expiringRes = await h.post(`/api/v1/orgs/${fx.org.id}/employees`, fx.owner.token, {
      username: "expiring.one",
      fullName: "Expiring Invite",
      taxBps: 0,
    });
    expect(expiringRes.status).toBe(201);
    await h.db.query(
      "UPDATE employee_claim_invites SET created_at = now() - interval '8 days', expires_at = now() - interval '1 day' WHERE employee_id = $1",
      [expiringRes.body.employee.id],
    );
    const expiredClaim = await h.post("/api/v1/claims/employee", approver.token, {
      username: "expiring.one",
      inviteToken: expiringRes.body.invite.token,
    });
    expect(expiredClaim.status).toBe(403);
    expect(expiredClaim.body.error).toBe("claim_invite_invalid");
    const freshInvite = await h.post(
      `/api/v1/orgs/${fx.org.id}/employees/${expiringRes.body.employee.id}/claim-invite`,
      fx.owner.token,
    );
    expect(freshInvite.status).toBe(200);
    expect(
      (
        await h.post("/api/v1/claims/employee", approver.token, {
          username: "expiring.one",
          inviteToken: freshInvite.body.invite.token,
        })
      ).status,
    ).toBe(200);
  });
});

describe("suppliers by business username", () => {
  it("links another Veyro business as a supplier, validates lookups, and updates terms", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const { owner, org } = fx;

    // setupOrg linked Lagos Cloud Hosting Ltd by @lagoscloud.ng.
    expect(fx.vendorRec).toMatchObject({
      supplierOrgId: fx.supplierOrg.id,
      businessUsername: "lagoscloud.ng",
      legalName: "Lagos Cloud Hosting Ltd",
      walletAddress: fx.vendor.address,
      whtBps: 500,
      paymentTermsDays: 30,
      status: "ACTIVE",
    });

    const duplicate = await h.post(`/api/v1/orgs/${org.id}/vendors`, owner.token, {
      businessUsername: "lagoscloud.ng",
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe("conflict");

    const unknown = await h.post(`/api/v1/orgs/${org.id}/vendors`, owner.token, {
      businessUsername: "nobody.here",
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toMatchObject({ error: "business_not_found", details: { username: "nobody.here" } });

    const self = await h.post(`/api/v1/orgs/${org.id}/vendors`, owner.token, { businessUsername: "acme.ng" });
    expect(self.status).toBe(400);

    // A third business joins and is added by its username.
    const abuja = await h.signIn("auditor");
    const abujaOrgRes = await h.post("/api/v1/orgs", abuja.token, { name: "Abuja Power Ltd", username: "abujapower.ng" });
    expect(abujaOrgRes.status).toBe(201);
    const added = await h.post(`/api/v1/orgs/${org.id}/vendors`, owner.token, {
      businessUsername: "@AbujaPower.NG",
      whtBps: 750,
      paymentTermsDays: 14,
      contactEmail: "ap@abujapower.ng",
    });
    expect(added.status).toBe(201);
    expect(added.body.vendor).toMatchObject({
      supplierOrgId: abujaOrgRes.body.organization.id,
      businessUsername: "abujapower.ng",
      legalName: "Abuja Power Ltd",
      walletAddress: abuja.address,
      whtBps: 750,
      paymentTermsDays: 14,
      status: "ACTIVE",
    });

    // Only the owner manages suppliers.
    for (const token of [fx.stranger.token, fx.employee.token, fx.vendor.token]) {
      expect((await h.get(`/api/v1/orgs/${org.id}/vendors`, token)).status).toBe(403);
      expect((await h.post(`/api/v1/orgs/${org.id}/vendors`, token, { businessUsername: "x.y" })).status).toBe(403);
    }

    const patched = await h.patch(`/api/v1/orgs/${org.id}/vendors/${fx.vendorRec.id}`, owner.token, {
      whtBps: 600,
      paymentTermsDays: 21,
      status: "SUSPENDED",
      contactEmail: "billing@lagoscloud.ng",
    });
    expect(patched.status).toBe(200);
    expect(patched.body.vendor).toMatchObject({ whtBps: 600, paymentTermsDays: 21, status: "SUSPENDED" });

    const search = await h.get(`/api/v1/orgs/${org.id}/vendors?search=lagoscloud`, owner.token);
    expect(search.body.items.map((v: any) => v.id)).toEqual([fx.vendorRec.id]);
    const suspended = await h.get(`/api/v1/orgs/${org.id}/vendors?status=SUSPENDED`, owner.token);
    expect(suspended.body.items.map((v: any) => v.id)).toEqual([fx.vendorRec.id]);
    expect((await h.get(`/api/v1/orgs/${org.id}/vendors/${fx.vendorRec.id}`, owner.token)).status).toBe(200);
    expect((await h.get(`/api/v1/orgs/${org.id}/vendors/${fx.vendorRec.id}`, fx.stranger.token)).status).toBe(403);
  });
});

describe("browser access (CORS)", () => {
  // Locally (development and tests) the web app runs on http://localhost:5173; hosted, only the
  // public website in config/deployment.ts is allowed. A foreign page gets no CORS headers.
  it.each(["GET", "POST", "PATCH", "DELETE"])("lets the local web app call %s, and no foreign page", async (method) => {
    const h = await newHarness();
    const headers = { "access-control-request-method": method, "access-control-request-headers": "authorization,content-type" };
    const allowed = await h.app.inject({
      method: "OPTIONS",
      url: "/api/v1/orgs/00000000-0000-4000-8000-000000000000",
      headers: { origin: "http://localhost:5173", ...headers },
    });
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(allowed.headers["access-control-allow-methods"]).toContain(method);

    const refused = await h.app.inject({
      method: "OPTIONS",
      url: "/api/v1/orgs/00000000-0000-4000-8000-000000000000",
      headers: { origin: "https://app.example", ...headers },
    });
    expect(refused.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
