import type { Harness, SignedIn } from "./harness.js";

/** Days from now as an ISO timestamp (for disclosure expiry windows). */
export function isoInDays(days: number, from: number = Date.now()): string {
  return new Date(from + days * 24 * 60 * 60 * 1000).toISOString();
}

export interface OrgFixture {
  owner: SignedIn;
  approver: SignedIn;
  ops: SignedIn;
  employee: SignedIn;
  vendor: SignedIn;
  auditor: SignedIn;
  stranger: SignedIn;
  org: any;
  employeeRec: any;
  vendorRec: any;
}

/**
 * Signs in the standard cast, creates an organization owned by `owner`, adds an
 * APPROVER and an OPS_ADMIN member, and seeds one employee + one vendor (which
 * also creates their WORKER / VENDOR memberships). Everything goes through the
 * real HTTP API so the fixture exercises the same code paths as production.
 */
export async function setupOrg(h: Harness): Promise<OrgFixture> {
  const [owner, approver, ops, employee, vendor, auditor, stranger] = await Promise.all([
    h.signIn("owner"),
    h.signIn("approver"),
    h.signIn("ops"),
    h.signIn("employee"),
    h.signIn("vendor"),
    h.signIn("auditor"),
    h.signIn("stranger"),
  ]);

  const orgRes = await h.post("/api/v1/orgs", owner.token, {
    name: "Acme Nigeria Ltd",
    countryCode: "NG",
    baseCurrency: "USDC",
  });
  if (orgRes.status !== 201) {
    throw new Error(`setupOrg: create org failed (${orgRes.status}): ${JSON.stringify(orgRes.body)}`);
  }
  const org = orgRes.body.organization;

  for (const [member, role] of [
    [approver, "APPROVER"],
    [ops, "OPS_ADMIN"],
  ] as const) {
    const res = await h.post(`/api/v1/orgs/${org.id}/members`, owner.token, {
      walletAddress: member.address,
      role,
    });
    if (res.status !== 201) {
      throw new Error(`setupOrg: add ${role} failed (${res.status}): ${JSON.stringify(res.body)}`);
    }
  }

  const empRes = await h.post(`/api/v1/orgs/${org.id}/employees`, owner.token, {
    walletAddress: employee.address,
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

  const vendRes = await h.post(`/api/v1/orgs/${org.id}/vendors`, owner.token, {
    legalName: "Lagos Cloud Hosting Ltd",
    walletAddress: vendor.address,
    countryCode: "NG",
    taxId: "TIN-0098765",
    whtBps: 500,
    paymentTermsDays: 30,
    contactEmail: "billing@lagoscloud.ng",
  });
  if (vendRes.status !== 201) {
    throw new Error(`setupOrg: create vendor failed (${vendRes.status}): ${JSON.stringify(vendRes.body)}`);
  }

  return {
    owner,
    approver,
    ops,
    employee,
    vendor,
    auditor,
    stranger,
    org,
    employeeRec: empRes.body.employee,
    vendorRec: vendRes.body.vendor,
  };
}

export interface PayslipInputOptions {
  employeeId?: string;
  taxBps?: number;
  walletAddress?: string;
}

/** Builds one payslip entry with freshly generated ciphertext handles. */
export function payslipInput(h: Harness, options: PayslipInputOptions = {}) {
  return {
    ...(options.employeeId ? { employeeId: options.employeeId } : {}),
    walletAddress: options.walletAddress ?? `0x${h.nextHex().slice(2, 42)}`,
    taxBps: options.taxBps ?? 700,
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
    payslips: [payslipInput(h, { employeeId: fx.employeeRec.id, walletAddress: fx.employee.address })],
    ...overrides,
  };
}

/** Builds a create-invoice request body (unique on-chain id, reference and number each call). */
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
 * Drives a fresh payroll run (created by `fx.ops` unless overridden) through
 * submit → approve → budget-check → certify → execute and returns the ids.
 */
export async function runExecutedPayroll(
  h: Harness,
  fx: OrgFixture,
  options: { body?: Record<string, unknown>; maker?: SignedIn; approver?: SignedIn } = {},
) {
  const maker = options.maker ?? fx.ops;
  const approver = options.approver ?? fx.approver;
  const orgId = fx.org.id;

  const createRes = await h.post(
    `/api/v1/orgs/${orgId}/payroll-runs`,
    maker.token,
    options.body ?? payrollRunBody(h, fx),
  );
  if (createRes.status !== 201) {
    throw new Error(`runExecutedPayroll: create failed (${createRes.status}): ${JSON.stringify(createRes.body)}`);
  }
  const run = createRes.body.run;

  const submitRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/submit`, maker.token);
  if (submitRes.status !== 200) {
    throw new Error(`runExecutedPayroll: submit failed (${submitRes.status}): ${JSON.stringify(submitRes.body)}`);
  }
  const approvalId = submitRes.body.approval.id;

  const decideRes = await h.post(`/api/v1/orgs/${orgId}/approvals/${approvalId}/decision`, approver.token, {
    decision: "APPROVE",
    note: "LGTM",
  });
  if (decideRes.status !== 200) {
    throw new Error(`runExecutedPayroll: approve failed (${decideRes.status}): ${JSON.stringify(decideRes.body)}`);
  }

  const budgetRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/budget-check`, maker.token, {
    txHash: h.nextHex(),
  });
  if (budgetRes.status !== 200) {
    throw new Error(`runExecutedPayroll: budget-check failed (${budgetRes.status}): ${JSON.stringify(budgetRes.body)}`);
  }

  const certifyRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/certify`, maker.token, {
    passed: true,
    txHash: h.nextHex(),
  });
  if (certifyRes.status !== 200) {
    throw new Error(`runExecutedPayroll: certify failed (${certifyRes.status}): ${JSON.stringify(certifyRes.body)}`);
  }

  const executeRes = await h.post(`/api/v1/orgs/${orgId}/payroll-runs/${run.id}/execute`, maker.token, {
    txHash: h.nextHex(),
  });
  if (executeRes.status !== 200) {
    throw new Error(`runExecutedPayroll: execute failed (${executeRes.status}): ${JSON.stringify(executeRes.body)}`);
  }

  return {
    run: executeRes.body.run,
    payslips: createRes.body.payslips,
    approvalId,
  };
}

/**
 * Drives a fresh invoice (created by `fx.ops` unless overridden) through
 * submit → approve and returns the invoice, approval id and decision payload.
 */
export async function approvedInvoice(
  h: Harness,
  fx: OrgFixture,
  overrides: Record<string, unknown> = {},
  maker: SignedIn = fx.ops,
) {
  const orgId = fx.org.id;
  const createRes = await h.post(`/api/v1/orgs/${orgId}/invoices`, maker.token, invoiceBody(h, fx, overrides));
  if (createRes.status !== 201) {
    throw new Error(`approvedInvoice: create failed (${createRes.status}): ${JSON.stringify(createRes.body)}`);
  }
  const invoice = createRes.body.invoice;

  const submitRes = await h.post(`/api/v1/orgs/${orgId}/invoices/${invoice.id}/submit`, maker.token);
  if (submitRes.status !== 200) {
    throw new Error(`approvedInvoice: submit failed (${submitRes.status}): ${JSON.stringify(submitRes.body)}`);
  }
  const approvalId = submitRes.body.approval.id;

  const decided = await h.post(`/api/v1/orgs/${orgId}/approvals/${approvalId}/decision`, fx.approver.token, {
    decision: "APPROVE",
    note: "Invoice verified",
  });
  if (decided.status !== 200) {
    throw new Error(`approvedInvoice: approve failed (${decided.status}): ${JSON.stringify(decided.body)}`);
  }

  return { invoice, approvalId, decided: decided.body };
}
