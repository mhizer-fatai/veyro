import type { Harness, SignedIn } from "./harness.js";

export interface OrgFixture {
  /** Owner of the buyer business (Acme Nigeria Ltd). */
  owner: SignedIn;
  /** Employee of Acme — claims @ada.ng. */
  employee: SignedIn;
  /** Owner of the supplier business (Lagos Cloud Hosting Ltd). */
  vendor: SignedIn;
  /** Wallet with no relationship to either business. */
  stranger: SignedIn;
  org: any;
  supplierOrg: any;
  employeeRec: any;
  vendorRec: any;
}

/**
 * Signs in the cast, creates the buyer business (@acme.ng), adds + claims one
 * employee (@ada.ng), creates a second business (@lagoscloud.ng) and links it
 * as a supplier by business username. Everything goes through the real API.
 */
export async function setupOrg(h: Harness): Promise<OrgFixture> {
  const [owner, employee, vendor, stranger] = await Promise.all([
    h.signIn("owner"),
    h.signIn("employee"),
    h.signIn("vendor"),
    h.signIn("stranger"),
  ]);

  const orgRes = await h.post("/api/v1/orgs", owner.token, {
    name: "Acme Nigeria Ltd",
    username: "acme.ng",
    countryCode: "NG",
    baseCurrency: "USDC",
  });
  if (orgRes.status !== 201) {
    throw new Error(`setupOrg: create buyer org failed (${orgRes.status}): ${JSON.stringify(orgRes.body)}`);
  }
  const org = orgRes.body.organization;

  // Every business has its own payroll vault and bills vault (normally created via VeyroVaults).
  const vaultsRes = await h.patch(`/api/v1/orgs/${org.id}`, owner.token, {
    payrollVaultAddress: `0x${"11".repeat(20)}`,
    invoicePayAddress: `0x${"22".repeat(20)}`,
  });
  if (vaultsRes.status !== 200) {
    throw new Error(`setupOrg: link vaults failed (${vaultsRes.status}): ${JSON.stringify(vaultsRes.body)}`);
  }
  org.payrollVaultAddress = `0x${"11".repeat(20)}`;
  org.invoicePayAddress = `0x${"22".repeat(20)}`;

  const empRes = await h.post(`/api/v1/orgs/${org.id}/employees`, owner.token, {
    username: "ada.ng",
    fullName: "Ada Obi",
    email: "ada.obi@acme.ng",
    countryCode: "NG",
    taxId: "TIN-0012345",
    department: "Engineering",
    taxTemplateCode: "NG_PAYE",
    taxBps: 700,
  });
  if (empRes.status !== 201) {
    throw new Error(`setupOrg: create employee failed (${empRes.status}): ${JSON.stringify(empRes.body)}`);
  }

  const claimRes = await h.post("/api/v1/claims/employee", employee.token, { username: "ada.ng", inviteToken: empRes.body.invite.token });
  if (claimRes.status !== 200) {
    throw new Error(`setupOrg: claim employee failed (${claimRes.status}): ${JSON.stringify(claimRes.body)}`);
  }

  const supplierRes = await h.post("/api/v1/orgs", vendor.token, {
    name: "Lagos Cloud Hosting Ltd",
    username: "lagoscloud.ng",
    countryCode: "NG",
    baseCurrency: "USDC",
  });
  if (supplierRes.status !== 201) {
    throw new Error(`setupOrg: create supplier org failed (${supplierRes.status}): ${JSON.stringify(supplierRes.body)}`);
  }
  const supplierOrg = supplierRes.body.organization;
  const supplierVaults = await h.patch(`/api/v1/orgs/${supplierOrg.id}`, vendor.token, {
    payrollVaultAddress: `0x${"33".repeat(20)}`,
    invoicePayAddress: `0x${"44".repeat(20)}`,
  });
  if (supplierVaults.status !== 200) {
    throw new Error(`setupOrg: link supplier vaults failed (${supplierVaults.status}): ${JSON.stringify(supplierVaults.body)}`);
  }
  supplierOrg.payrollVaultAddress = `0x${"33".repeat(20)}`;
  supplierOrg.invoicePayAddress = `0x${"44".repeat(20)}`;

  const vendorRes = await h.post(`/api/v1/orgs/${org.id}/vendors`, owner.token, {
    businessUsername: "lagoscloud.ng",
    whtBps: 500,
    paymentTermsDays: 30,
    contactEmail: "billing@lagoscloud.ng",
  });
  if (vendorRes.status !== 201) {
    throw new Error(`setupOrg: add supplier failed (${vendorRes.status}): ${JSON.stringify(vendorRes.body)}`);
  }

  return {
    owner,
    employee,
    vendor,
    stranger,
    org,
    supplierOrg,
    employeeRec: claimRes.body.employee,
    vendorRec: vendorRes.body.vendor,
  };
}

/** Builds one payslip entry (employee id + three fresh ciphertext handles). */
export function payslipInput(h: Harness, employeeId: string) {
  return {
    employeeId,
    grossHandle: h.nextHex(),
    taxHandle: h.nextHex(),
    netHandle: h.nextHex(),
  };
}

/** Builds a create-payroll-run request body (unique on-chain id each call). */
export function payrollRunBody(
  h: Harness,
  fx: OrgFixture,
  overrides: Record<string, unknown> = {},
) {
  return {
    onchainRunId: h.nextHex(),
    label: "January 2027 payroll",
    periodStart: "2027-01-01",
    periodEnd: "2027-01-31",
    payslips: [payslipInput(h, fx.employeeRec.id)],
    ...overrides,
  };
}

/** Builds a create-invoice (bill) request body (unique ids and number each call). */
export function invoiceBody(
  h: Harness,
  fx: OrgFixture,
  overrides: Record<string, unknown> = {},
) {
  const seq = Number.parseInt(h.nextHex().slice(-6), 16);
  return {
    onchainInvoiceId: h.nextHex(),
    referenceHash: h.nextHex(),
    invoiceNumber: `INV-2027-${seq}`,
    vendorId: fx.vendorRec.id,
    poNumber: "PO-2027-01",
    dueDate: "2027-02-15",
    whtBps: 500,
    amountHandle: h.nextHex(),
    whtHandle: h.nextHex(),
    netHandle: h.nextHex(),
    ...overrides,
  };
}

/**
 * Drives a fresh payroll run through the single-owner flow:
 * create → confirm → budget-check → certify(passed) → execute.
 */
export async function runExecutedPayroll(
  h: Harness,
  fx: OrgFixture,
  options: { body?: Record<string, unknown>; owner?: SignedIn } = {},
) {
  const owner = options.owner ?? fx.owner;
  const orgId = fx.org.id;

  const createRes = await h.post(
    `/api/v1/orgs/${orgId}/payroll-runs`,
    owner.token,
    options.body ?? payrollRunBody(h, fx),
  );
  if (createRes.status !== 201) {
    throw new Error(`runExecutedPayroll: create failed (${createRes.status}): ${JSON.stringify(createRes.body)}`);
  }
  const run = createRes.body.run;
  const payslips = createRes.body.payslips;

  const confirmRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/confirm`, owner.token);
  if (confirmRes.status !== 200) {
    throw new Error(`runExecutedPayroll: confirm failed (${confirmRes.status}): ${JSON.stringify(confirmRes.body)}`);
  }

  const budgetRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/budget-check`, owner.token, {
    txHash: h.nextHex(),
  });
  if (budgetRes.status !== 200) {
    throw new Error(`runExecutedPayroll: budget-check failed (${budgetRes.status}): ${JSON.stringify(budgetRes.body)}`);
  }

  const certifyRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/certify`, owner.token, {
    passed: true,
    txHash: h.nextHex(),
  });
  if (certifyRes.status !== 200) {
    throw new Error(`runExecutedPayroll: certify failed (${certifyRes.status}): ${JSON.stringify(certifyRes.body)}`);
  }

  const executeRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/execute`, owner.token, {
    txHash: h.nextHex(),
  });
  if (executeRes.status !== 200) {
    throw new Error(`runExecutedPayroll: execute failed (${executeRes.status}): ${JSON.stringify(executeRes.body)}`);
  }

  return { run: executeRes.body.run, payslips };
}

/**
 * Creates a bill and confirms it (single-owner Review & confirm):
 * DRAFT → APPROVED ("Ready to pay").
 */
export async function approvedInvoice(
  h: Harness,
  fx: OrgFixture,
  overrides: Record<string, unknown> = {},
  owner: SignedIn = fx.owner,
) {
  const orgId = fx.org.id;
  const createRes = await h.post(`/api/v1/orgs/${orgId}/invoices`, owner.token, invoiceBody(h, fx, overrides));
  if (createRes.status !== 201) {
    throw new Error(`approvedInvoice: create failed (${createRes.status}): ${JSON.stringify(createRes.body)}`);
  }
  const created = createRes.body.invoice;

  const confirmRes = await h.post(`/api/v1/orgs/${orgId}/invoices/${created.id}/confirm`, owner.token);
  if (confirmRes.status !== 200) {
    throw new Error(`approvedInvoice: confirm failed (${confirmRes.status}): ${JSON.stringify(confirmRes.body)}`);
  }

  return { invoice: confirmRes.body.invoice, created };
}
