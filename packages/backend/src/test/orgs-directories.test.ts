import { afterEach, describe, expect, it } from "vitest";
import { createHarness, type Harness, bytes32 } from "./harness.js";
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

const RANDOM_UUID = "00000000-0000-4000-8000-000000000000";

describe("authentication guard + error envelope", () => {
  it("rejects missing / invalid bearer tokens with a stable envelope", async () => {
    const h = await newHarness();

    const missing = await h.get("/api/v1/orgs");
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: "unauthorized", message: "Missing Bearer token" });

    const invalid = await h.get("/api/v1/orgs", "not-a-jwt");
    expect(invalid.status).toBe(401);
    expect(invalid.body.error).toBe("unauthorized");

    // Wallet-scoped routes are protected too.
    for (const path of ["/api/v1/me/payslips", "/api/v1/me/invoices", "/api/v1/me/disclosures"]) {
      const res = await h.get(path);
      expect(res.status).toBe(401);
    }
  });

  it("returns a JSON 404 for unknown routes and 400 for malformed ids", async () => {
    const h = await newHarness();
    const owner = await h.signIn("owner");

    const notFound = await h.get("/api/v1/does-not-exist", owner.token);
    expect(notFound.status).toBe(404);
    expect(notFound.body.error).toBe("not_found");

    const badUuid = await h.get("/api/v1/orgs/not-a-uuid", owner.token);
    expect(badUuid.status).toBe(400);
    expect(badUuid.body.error).toBe("bad_request");
  });
});

describe("organizations and members", () => {
  it("creates an organization with the caller as OWNER and lists it only for active members", async () => {
    const h = await newHarness();
    const owner = await h.signIn("owner");
    const approver = await h.signIn("approver");
    const stranger = await h.signIn("stranger");

    const created = await h.post("/api/v1/orgs", owner.token, {
      name: "Acme Nigeria Ltd",
      countryCode: "ng",
      baseCurrency: "USDC",
    });
    expect(created.status).toBe(201);
    const org = created.body.organization;
    expect(org).toMatchObject({
      name: "Acme Nigeria Ltd",
      countryCode: "NG",
      baseCurrency: "USDC",
      kybStatus: "UNVERIFIED",
      role: "OWNER",
      createdBy: owner.userId,
    });
    expect(org.id).toMatch(/^[0-9a-f-]{36}$/);

    // Owner sees the org; others do not.
    const ownerList = await h.get("/api/v1/orgs", owner.token);
    expect(ownerList.status).toBe(200);
    expect(ownerList.body.organizations).toHaveLength(1);
    expect(ownerList.body.organizations[0]).toMatchObject({ id: org.id, role: "OWNER" });

    const approverListBefore = await h.get("/api/v1/orgs", approver.token);
    expect(approverListBefore.body.organizations).toEqual([]);
    expect((await h.get(`/api/v1/orgs/${org.id}`, stranger.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${org.id}`, approver.token)).status).toBe(403);

    // Owner adds approver by checksummed address → stored lowercase, ACTIVE.
    const added = await h.post(`/api/v1/orgs/${org.id}/members`, owner.token, {
      walletAddress: approver.account.address,
      role: "APPROVER",
    });
    expect(added.status).toBe(201);
    expect(added.body.member).toMatchObject({
      orgId: org.id,
      userId: approver.userId,
      walletAddress: approver.address,
      role: "APPROVER",
      status: "ACTIVE",
      invitedBy: owner.userId,
    });

    // Duplicate active member is rejected.
    const dup = await h.post(`/api/v1/orgs/${org.id}/members`, owner.token, {
      walletAddress: approver.address,
      role: "APPROVER",
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("conflict");

    const approverListAfter = await h.get("/api/v1/orgs", approver.token);
    expect(approverListAfter.body.organizations).toHaveLength(1);
    expect(approverListAfter.body.organizations[0]).toMatchObject({ id: org.id, role: "APPROVER" });

    const got = await h.get(`/api/v1/orgs/${org.id}`, approver.token);
    expect(got.status).toBe(200);
    expect(got.body.organization.id).toBe(org.id);
    expect(got.body.organization).not.toHaveProperty("role");
  });

  it("enforces OWNER-only updates and protects the last active OWNER", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // Non-owners cannot update the org or manage members.
    const approverPatchOrg = await h.patch(`/api/v1/orgs/${orgId}`, fx.approver.token, { name: "Hijacked" });
    expect(approverPatchOrg.status).toBe(403);
    expect(approverPatchOrg.body).toMatchObject({
      error: "forbidden",
      message: "This action requires one of roles: OWNER",
    });
    expect(
      (await h.patch(`/api/v1/orgs/${orgId}/members/${fx.ops.userId}`, fx.approver.token, { role: "OWNER" })).status,
    ).toBe(403);
    expect((await h.del(`/api/v1/orgs/${orgId}/members/${fx.ops.userId}`, fx.approver.token)).status).toBe(403);

    // Owner updates org profile + contract addresses (normalised lowercase).
    const patched = await h.patch(`/api/v1/orgs/${orgId}`, fx.owner.token, {
      name: "Acme NG Ltd",
      kybStatus: "VERIFIED",
      payrollVaultAddress: "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01",
      invoicePayAddress: "0xCb20C1bb396Fb79577442E2F2E531359C2c20BE0",
    });
    expect(patched.status).toBe(200);
    expect(patched.body.organization).toMatchObject({
      name: "Acme NG Ltd",
      kybStatus: "VERIFIED",
      payrollVaultAddress: "0xabcdef0123456789abcdef0123456789abcdef01",
      invoicePayAddress: "0xcb20c1bb396fb79577442e2f2e531359c2c20be0",
    });

    // Empty patch fails validation.
    const emptyPatch = await h.patch(`/api/v1/orgs/${orgId}`, fx.owner.token, {});
    expect(emptyPatch.status).toBe(400);
    expect(emptyPatch.body.error).toBe("bad_request");

    // Member list is visible to any member.
    const members = await h.get(`/api/v1/orgs/${orgId}/members`, fx.approver.token);
    expect(members.status).toBe(200);
    expect(members.body.members).toHaveLength(5); // owner, approver, ops, worker (employee), vendor
    const byRole = Object.fromEntries(members.body.members.map((m: any) => [m.walletAddress, m.role]));
    expect(byRole[fx.owner.address]).toBe("OWNER");
    expect(byRole[fx.employee.address]).toBe("WORKER");
    expect(byRole[fx.vendor.address]).toBe("VENDOR");

    // Role change in place.
    const promoted = await h.patch(`/api/v1/orgs/${orgId}/members/${fx.ops.userId}`, fx.owner.token, {
      role: "WORKER",
    });
    expect(promoted.status).toBe(200);
    expect(promoted.body.member.role).toBe("WORKER");

    // Revoke → access disappears immediately; re-add reactivates the same membership.
    const revoked = await h.del(`/api/v1/orgs/${orgId}/members/${fx.ops.userId}`, fx.owner.token);
    expect(revoked.status).toBe(200);
    expect(revoked.body.member.status).toBe("REVOKED");
    expect((await h.get(`/api/v1/orgs/${orgId}`, fx.ops.token)).status).toBe(403);
    expect((await h.get("/api/v1/orgs", fx.ops.token)).body.organizations).toEqual([]);

    const reactivated = await h.post(`/api/v1/orgs/${orgId}/members`, fx.owner.token, {
      walletAddress: fx.ops.address,
      role: "OPS_ADMIN",
    });
    expect(reactivated.status).toBe(201);
    expect(reactivated.body.member).toMatchObject({ role: "OPS_ADMIN", status: "ACTIVE" });
    expect((await h.get(`/api/v1/orgs/${orgId}`, fx.ops.token)).status).toBe(200);

    // Last-OWNER protection: cannot demote, revoke or delete the only active OWNER.
    const demoteSelf = await h.patch(`/api/v1/orgs/${orgId}/members/${fx.owner.userId}`, fx.owner.token, {
      role: "APPROVER",
    });
    expect(demoteSelf.status).toBe(409);
    expect(demoteSelf.body.message).toBe("Organization must keep at least one active OWNER");
    expect((await h.del(`/api/v1/orgs/${orgId}/members/${fx.owner.userId}`, fx.owner.token)).status).toBe(409);
    expect(
      (await h.patch(`/api/v1/orgs/${orgId}/members/${fx.owner.userId}`, fx.owner.token, { status: "REVOKED" })).status,
    ).toBe(409);

    // With a second OWNER, one owner can step down.
    const secondOwner = await h.post(`/api/v1/orgs/${orgId}/members`, fx.owner.token, {
      walletAddress: fx.stranger.address,
      role: "OWNER",
    });
    expect(secondOwner.status).toBe(201);
    const stepDown = await h.patch(`/api/v1/orgs/${orgId}/members/${fx.owner.userId}`, fx.owner.token, {
      role: "APPROVER",
    });
    expect(stepDown.status).toBe(200);
    expect(stepDown.body.member.role).toBe("APPROVER");

    // Unknown member → 404.
    expect(
      (await h.patch(`/api/v1/orgs/${orgId}/members/${RANDOM_UUID}`, fx.stranger.token, { role: "WORKER" })).status,
    ).toBe(404);
  });

  it("validates member input", async () => {
    const h = await newHarness();
    const owner = await h.signIn("owner");
    const org = (
      await h.post("/api/v1/orgs", owner.token, { name: "Validation Ltd" })
    ).body.organization;

    const badRole = await h.post(`/api/v1/orgs/${org.id}/members`, owner.token, {
      walletAddress: "0x1111111111111111111111111111111111111111",
      role: "SUPERADMIN",
    });
    expect(badRole.status).toBe(400);
    expect(badRole.body.error).toBe("bad_request");

    const badWallet = await h.post(`/api/v1/orgs/${org.id}/members`, owner.token, {
      walletAddress: "0x1234",
      role: "APPROVER",
    });
    expect(badWallet.status).toBe(400);

    const empty = await h.post("/api/v1/orgs", owner.token, { name: "   " });
    expect(empty.status).toBe(400);
  });
});

describe("employee and vendor directories", () => {
  it("enforces directory roles, auto-provisions worker/vendor memberships and isolates organizations", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // Approver can read but not write.
    expect((await h.get(`/api/v1/orgs/${orgId}/employees`, fx.approver.token)).status).toBe(200);
    const approverWrite = await h.post(`/api/v1/orgs/${orgId}/employees`, fx.approver.token, {
      walletAddress: "0x2222222222222222222222222222222222222222",
      fullName: "Blocked Person",
      taxBps: 500,
    });
    expect(approverWrite.status).toBe(403);
    expect(approverWrite.body.message).toContain("OWNER, OPS_ADMIN");

    // Worker (auto-provisioned by directory) can see the org but nothing operational.
    expect((await h.get(`/api/v1/orgs/${orgId}`, fx.employee.token)).status).toBe(200);
    expect((await h.get(`/api/v1/orgs/${orgId}/employees`, fx.employee.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/payroll-runs`, fx.employee.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/audit-log`, fx.employee.token)).status).toBe(403);

    // Vendor (auto-provisioned) gets the wallet-scoped /me views only.
    expect((await h.get(`/api/v1/orgs/${orgId}`, fx.vendor.token)).status).toBe(200);
    expect((await h.get(`/api/v1/orgs/${orgId}/vendors`, fx.vendor.token)).status).toBe(403);
    const vendorMe = await h.get("/api/v1/me/invoices", fx.vendor.token);
    expect(vendorMe.status).toBe(200);
    expect(vendorMe.body.items).toEqual([]);

    // Created records are normalised and complete.
    const employee = fx.employeeRec;
    expect(employee).toMatchObject({
      orgId,
      userId: fx.employee.userId,
      walletAddress: fx.employee.address,
      fullName: "Ada Obi",
      email: "ada.obi@acme.ng",
      countryCode: "NG",
      taxId: "TIN-0012345",
      department: "Engineering",
      taxTemplateCode: "NG_PAYE",
      taxBps: 700,
      status: "ACTIVE",
    });

    // Duplicates → 409.
    const dupEmployee = await h.post(`/api/v1/orgs/${orgId}/employees`, fx.ops.token, {
      walletAddress: fx.employee.address,
      fullName: "Ada Clone",
      taxBps: 500,
    });
    expect(dupEmployee.status).toBe(409);
    expect(dupEmployee.body.error).toBe("conflict");

    // Validation.
    for (const bad of [
      { walletAddress: fx.employee.address, fullName: "X", taxBps: 10001 },
      { walletAddress: "nope", fullName: "X", taxBps: 500 },
      { walletAddress: "0x3333333333333333333333333333333333333333", fullName: "X", taxBps: 500, email: "not-an-email" },
      { walletAddress: "0x3333333333333333333333333333333333333333", fullName: "X", taxBps: 500, countryCode: "NGA" },
    ]) {
      const res = await h.post(`/api/v1/orgs/${orgId}/employees`, fx.ops.token, bad);
      expect(res.status).toBe(400);
    }

    // Search / status filters.
    expect((await h.get(`/api/v1/orgs/${orgId}/employees?search=Ada`, fx.approver.token)).body.total).toBe(1);
    expect((await h.get(`/api/v1/orgs/${orgId}/employees?search=Nobody`, fx.approver.token)).body.total).toBe(0);
    expect((await h.get(`/api/v1/orgs/${orgId}/employees?status=INACTIVE`, fx.approver.token)).body.total).toBe(0);

    // OPS_ADMIN updates employee.
    const updated = await h.patch(`/api/v1/orgs/${orgId}/employees/${employee.id}`, fx.ops.token, {
      department: "Platform",
      taxBps: 800,
      status: "INACTIVE",
    });
    expect(updated.status).toBe(200);
    expect(updated.body.employee).toMatchObject({ department: "Platform", taxBps: 800, status: "INACTIVE" });
    expect((await h.get(`/api/v1/orgs/${orgId}/employees?status=INACTIVE`, fx.owner.token)).body.total).toBe(1);
    expect(
      (await h.patch(`/api/v1/orgs/${orgId}/employees/${employee.id}`, fx.approver.token, { department: "X" })).status,
    ).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/employees/${RANDOM_UUID}`, fx.owner.token)).status).toBe(404);

    // Cross-organization isolation: same owner, second org cannot read org 1's employee.
    const org2 = (await h.post("/api/v1/orgs", fx.owner.token, { name: "Second Org" })).body.organization;
    expect((await h.get(`/api/v1/orgs/${org2.id}/employees/${employee.id}`, fx.owner.token)).status).toBe(404);
    expect((await h.get(`/api/v1/orgs/${org2.id}/employees`, fx.owner.token)).body.total).toBe(0);

    // Vendor directory.
    const vendor = fx.vendorRec;
    expect(vendor).toMatchObject({
      orgId,
      walletAddress: fx.vendor.address,
      legalName: "Lagos Cloud Hosting Ltd",
      countryCode: "NG",
      taxId: "TIN-0098765",
      whtBps: 500,
      paymentTermsDays: 30,
      contactEmail: "billing@lagoscloud.ng",
      status: "ACTIVE",
    });

    const dupVendor = await h.post(`/api/v1/orgs/${orgId}/vendors`, fx.owner.token, {
      legalName: "Lagos Cloud Clone",
      walletAddress: fx.vendor.address,
    });
    expect(dupVendor.status).toBe(409);

    // Defaults when optional fields are omitted.
    const minimalVendor = await h.post(`/api/v1/orgs/${orgId}/vendors`, fx.owner.token, {
      legalName: "Kigali Freight Ltd",
      walletAddress: "0x4444444444444444444444444444444444444444",
    });
    expect(minimalVendor.status).toBe(201);
    expect(minimalVendor.body.vendor).toMatchObject({
      countryCode: "NG",
      whtBps: 500,
      paymentTermsDays: 30,
      status: "ACTIVE",
    });

    for (const bad of [
      { legalName: "Bad", walletAddress: "0x4444444444444444444444444444444444444444", whtBps: 10001 },
      { legalName: "Bad", walletAddress: "0x4444444444444444444444444444444444444444", paymentTermsDays: 400 },
      { legalName: "", walletAddress: "0x4444444444444444444444444444444444444444" },
    ]) {
      expect((await h.post(`/api/v1/orgs/${orgId}/vendors`, fx.owner.token, bad)).status).toBe(400);
    }

    // Filters + update.
    expect((await h.get(`/api/v1/orgs/${orgId}/vendors?search=Lagos`, fx.approver.token)).body.total).toBe(1);
    expect((await h.get(`/api/v1/orgs/${orgId}/vendors`, fx.approver.token)).body.total).toBe(2);
    expect(
      (await h.patch(`/api/v1/orgs/${orgId}/vendors/${vendor.id}`, fx.approver.token, { status: "SUSPENDED" })).status,
    ).toBe(403);
    const vendorUpdated = await h.patch(`/api/v1/orgs/${orgId}/vendors/${vendor.id}`, fx.ops.token, {
      status: "SUSPENDED",
      whtBps: 750,
    });
    expect(vendorUpdated.status).toBe(200);
    expect(vendorUpdated.body.vendor).toMatchObject({ status: "SUSPENDED", whtBps: 750 });
    expect((await h.get(`/api/v1/orgs/${orgId}/vendors?status=SUSPENDED`, fx.owner.token)).body.total).toBe(1);
    expect((await h.get(`/api/v1/orgs/${orgId}/vendors/${RANDOM_UUID}`, fx.owner.token)).status).toBe(404);
  });
});

describe("append-only audit log + wallet-scoped views", () => {
  it("records privileged actions and lets only directory roles read them", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);
    const orgId = fx.org.id;

    // setupOrg performed: ORG_CREATED, 2× MEMBER_ADDED, EMPLOYEE_CREATED, VENDOR_CREATED.
    await h.patch(`/api/v1/orgs/${orgId}`, fx.owner.token, { kybStatus: "VERIFIED" });
    await h.patch(`/api/v1/orgs/${orgId}/employees/${fx.employeeRec.id}`, fx.ops.token, { department: "Platform" });
    await h.patch(`/api/v1/orgs/${orgId}/members/${fx.ops.userId}`, fx.owner.token, { role: "APPROVER" });
    await h.del(`/api/v1/orgs/${orgId}/members/${fx.ops.userId}`, fx.owner.token);

    const log = await h.get(`/api/v1/orgs/${orgId}/audit-log`, fx.owner.token);
    expect(log.status).toBe(200);
    expect(log.body.total).toBe(9);
    expect(log.body.limit).toBe(50);
    const actions = log.body.items.map((item: any) => item.action).sort();
    expect(actions).toEqual(
      [
        "EMPLOYEE_CREATED",
        "EMPLOYEE_UPDATED",
        "MEMBER_ADDED",
        "MEMBER_ADDED",
        "MEMBER_UPDATED",
        "MEMBER_UPDATED",
        "ORG_CREATED",
        "ORG_UPDATED",
        "VENDOR_CREATED",
      ].sort(),
    );
    for (const item of log.body.items) {
      expect(item.orgId).toBe(orgId);
      expect(item.actorWallet).toBeTruthy();
      expect(typeof item.createdAt).toBe("string");
      const keys = Object.keys(item.metadata ?? {});
      for (const forbidden of ["amount", "salary", "gross", "net", "grossAmount", "netAmount"]) {
        expect(keys).not.toContain(forbidden);
      }
    }

    // Filters + pagination.
    const byAction = await h.get(`/api/v1/orgs/${orgId}/audit-log?action=ORG_CREATED`, fx.approver.token);
    expect(byAction.status).toBe(200);
    expect(byAction.body.total).toBe(1);
    expect(byAction.body.items[0]).toMatchObject({
      action: "ORG_CREATED",
      entityType: "ORGANIZATION",
      entityId: orgId,
      actorUserId: fx.owner.userId,
      actorWallet: fx.owner.address,
    });

    const byEntity = await h.get(`/api/v1/orgs/${orgId}/audit-log?entityType=EMPLOYEE&entityId=${fx.employeeRec.id}`, fx.owner.token);
    expect(byEntity.body.total).toBe(2);

    const page1 = await h.get(`/api/v1/orgs/${orgId}/audit-log?limit=3&offset=0`, fx.owner.token);
    const page2 = await h.get(`/api/v1/orgs/${orgId}/audit-log?limit=3&offset=3`, fx.owner.token);
    expect(page1.body.items).toHaveLength(3);
    expect(page2.body.items).toHaveLength(3);
    expect(page1.body.items[0].id).not.toBe(page2.body.items[0].id);

    expect((await h.get(`/api/v1/orgs/${orgId}/audit-log?limit=500`, fx.owner.token)).status).toBe(400);
    expect((await h.get(`/api/v1/orgs/${orgId}/audit-log`, fx.employee.token)).status).toBe(403);
    expect((await h.get(`/api/v1/orgs/${orgId}/audit-log`, fx.stranger.token)).status).toBe(403);
  });

  it("serves empty wallet-scoped views with shape for fresh wallets", async () => {
    const h = await newHarness();
    const fx = await setupOrg(h);

    const payslips = await h.get("/api/v1/me/payslips", fx.employee.token);
    expect(payslips.status).toBe(200);
    expect(payslips.body.items).toEqual([]);

    const invoices = await h.get("/api/v1/me/invoices", fx.vendor.token);
    expect(invoices.status).toBe(200);
    expect(invoices.body.items).toEqual([]);

    const disclosures = await h.get("/api/v1/me/disclosures", fx.employee.token);
    expect(disclosures.status).toBe(200);
    expect(disclosures.body).toEqual({ granted: [], shared: [] });

    // Helper sanity: bytes32() produces handles accepted by the API schema.
    expect(bytes32(1)).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("browser access (CORS)", () => {
  it.each(["GET", "POST", "PATCH", "DELETE"])("lets a web app on another origin call %s", async (method) => {
    const h = await newHarness();
    const res = await h.app.inject({
      method: "OPTIONS",
      url: `/api/v1/orgs/${RANDOM_UUID}`,
      headers: { origin: "https://app.example", "access-control-request-method": method, "access-control-request-headers": "authorization,content-type" },
    });
    expect(res.headers["access-control-allow-methods"]).toContain(method);
  });
});
