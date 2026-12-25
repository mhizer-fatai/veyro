import { APP_CONFIG } from "./config";
import type {
  Approval,
  ApprovalEntity,
  ApprovalStatus,
  Auditor,
  AuditorAccessView,
  AuditorGrant,
  AuditEntry,
  Disclosure,
  DisclosureEntity,
  DripResult,
  Employee,
  Invoice,
  InvoiceDetail,
  Member,
  NonceResponse,
  Organization,
  Paged,
  PayrollRun,
  PayrollRunDetail,
  RelayerStatus,
  UpdateOrgInput,
  User,
  Vendor,
  VendorInvoice,
  VerifyResponse,
  WorkerPayslip,
  CreateOrgInput,
} from "./types";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong. Please try again.";
}

let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

interface RequestOptions {
  body?: unknown;
  auth?: boolean;
  token?: string | null;
  signal?: AbortSignal;
}

async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const useAuth = options.auth !== false;
  const token = options.token !== undefined ? options.token : authToken;

  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (useAuth && token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${APP_CONFIG.apiBaseUrl}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch {
    throw new ApiError(0, "network_error", "Cannot reach the Veyro API. Check your connection and try again.");
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const body = (payload ?? {}) as { error?: string; message?: string; details?: unknown };
    const apiError = new ApiError(
      response.status,
      body.error ?? "request_failed",
      body.message ?? (typeof payload === "string" && payload ? payload : `Request failed (${response.status})`),
      body.details,
    );
    if (response.status === 401 && useAuth && token && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw apiError;
  }

  return payload as T;
}

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `?${query}` : "";
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export const api = {
  auth: {
    getNonce: (address: string) =>
      request<NonceResponse>("GET", `/auth/nonce${qs({ address })}`, { auth: false }),
    verify: (message: string, signature: string) =>
      request<VerifyResponse>("POST", "/auth/verify", { auth: false, body: { message, signature } }),
    me: () => request<{ user: User }>("GET", "/auth/me"),
  },

  // -------------------------------------------------------------------------
  // Organizations & members
  // -------------------------------------------------------------------------

  orgs: {
    list: () => request<{ organizations: Organization[] }>("GET", "/orgs"),
    create: (input: CreateOrgInput) =>
      request<{ organization: Organization }>("POST", "/orgs", { body: input }),
    get: (orgId: string) => request<{ organization: Organization }>("GET", `/orgs/${orgId}`),
    update: (orgId: string, patch: UpdateOrgInput) =>
      request<{ organization: Organization }>("PATCH", `/orgs/${orgId}`, { body: patch }),
    listMembers: (orgId: string) => request<{ members: Member[] }>("GET", `/orgs/${orgId}/members`),
    addMember: (orgId: string, input: { walletAddress: string; role: string }) =>
      request<{ member: Member }>("POST", `/orgs/${orgId}/members`, { body: input }),
    updateMember: (orgId: string, userId: string, patch: { role?: string; status?: string }) =>
      request<{ member: Member }>("PATCH", `/orgs/${orgId}/members/${userId}`, { body: patch }),
    revokeMember: (orgId: string, userId: string) =>
      request<{ member: Member }>("DELETE", `/orgs/${orgId}/members/${userId}`),
  },

  // -------------------------------------------------------------------------
  // Directories
  // -------------------------------------------------------------------------

  employees: {
    list: (orgId: string, params: { status?: string; search?: string; limit?: number; offset?: number } = {}) =>
      request<Paged<Employee>>("GET", `/orgs/${orgId}/employees${qs(params)}`),
    get: (orgId: string, employeeId: string) =>
      request<{ employee: Employee }>("GET", `/orgs/${orgId}/employees/${employeeId}`),
    create: (orgId: string, input: Record<string, unknown>) =>
      request<{ employee: Employee }>("POST", `/orgs/${orgId}/employees`, { body: input }),
    update: (orgId: string, employeeId: string, patch: Record<string, unknown>) =>
      request<{ employee: Employee }>("PATCH", `/orgs/${orgId}/employees/${employeeId}`, { body: patch }),
  },

  vendors: {
    list: (orgId: string, params: { status?: string; search?: string; limit?: number; offset?: number } = {}) =>
      request<Paged<Vendor>>("GET", `/orgs/${orgId}/vendors${qs(params)}`),
    get: (orgId: string, vendorId: string) =>
      request<{ vendor: Vendor }>("GET", `/orgs/${orgId}/vendors/${vendorId}`),
    create: (orgId: string, input: Record<string, unknown>) =>
      request<{ vendor: Vendor }>("POST", `/orgs/${orgId}/vendors`, { body: input }),
    update: (orgId: string, vendorId: string, patch: Record<string, unknown>) =>
      request<{ vendor: Vendor }>("PATCH", `/orgs/${orgId}/vendors/${vendorId}`, { body: patch }),
  },

  // -------------------------------------------------------------------------
  // Payroll
  // -------------------------------------------------------------------------

  payroll: {
    list: (orgId: string, params: { status?: string; limit?: number; offset?: number } = {}) =>
      request<Paged<PayrollRun>>("GET", `/orgs/${orgId}/payroll-runs${qs(params)}`),
    get: (orgId: string, runId: string) =>
      request<PayrollRunDetail>("GET", `/orgs/${orgId}/payroll-runs/${runId}`),
    submit: (orgId: string, runId: string) =>
      request<{ run: PayrollRun; approval: Approval }>("POST", `/orgs/${orgId}/payroll-runs/${runId}/submit`),
    cancel: (orgId: string, runId: string, txHash?: string) =>
      request<{ run: PayrollRun }>("POST", `/orgs/${orgId}/payroll-runs/${runId}/cancel`, {
        body: txHash ? { txHash } : {},
      }),
    budgetCheck: (orgId: string, runId: string, txHash: string) =>
      request<{ run: PayrollRun }>("POST", `/orgs/${orgId}/payroll-runs/${runId}/budget-check`, {
        body: { txHash },
      }),
    certify: (
      orgId: string,
      runId: string,
      input: { passed: boolean; txHash: string; withinBudgetHandle?: string },
    ) =>
      request<{ run: PayrollRun }>("POST", `/orgs/${orgId}/payroll-runs/${runId}/certify`, {
        body: input,
      }),
    execute: (
      orgId: string,
      runId: string,
      input: { txHash: string; taxEscrowHandle?: string; totalNetHandle?: string; totalTaxHandle?: string },
    ) =>
      request<{ run: PayrollRun }>("POST", `/orgs/${orgId}/payroll-runs/${runId}/execute`, {
        body: input,
      }),
    grantAuditor: (orgId: string, runId: string, input: { auditorWallet: string; txHash: string }) =>
      request<{ grant: AuditorGrant }>("POST", `/orgs/${orgId}/payroll-runs/${runId}/auditor-grants`, {
        body: input,
      }),
    createPayslipDisclosure: (
      orgId: string,
      runId: string,
      position: number,
      input: { onchainGrantId: string; viewerWallet: string; label?: string; expiresAt: string; txHashGranted?: string },
    ) =>
      request<{ disclosure: Disclosure }>(
        "POST",
        `/orgs/${orgId}/payroll-runs/${runId}/payslips/${position}/disclosures`,
        { body: input },
      ),
    listMyPayslips: () => request<{ items: WorkerPayslip[] }>("GET", "/me/payslips"),
    listDisclosures: (orgId: string, runId: string) =>
      request<Paged<Disclosure>>("GET", `/orgs/${orgId}/payroll-runs/${runId}/disclosures`),
  },

  // -------------------------------------------------------------------------
  // Invoices
  // -------------------------------------------------------------------------

  invoices: {
    list: (orgId: string, params: { status?: string; vendorId?: string; limit?: number; offset?: number } = {}) =>
      request<Paged<Invoice>>("GET", `/orgs/${orgId}/invoices${qs(params)}`),
    get: (orgId: string, invoiceId: string) =>
      request<{ invoice: InvoiceDetail }>("GET", `/orgs/${orgId}/invoices/${invoiceId}`),
    submit: (orgId: string, invoiceId: string) =>
      request<{ invoice: Invoice; approval: Approval }>("POST", `/orgs/${orgId}/invoices/${invoiceId}/submit`),
    pay: (orgId: string, invoiceId: string, txHash: string) =>
      request<{ invoice: Invoice }>("POST", `/orgs/${orgId}/invoices/${invoiceId}/pay`, {
        body: { txHash },
      }),
    batchPay: (orgId: string, invoiceIds: string[], txHash: string) =>
      request<{ invoices: Invoice[] }>("POST", `/orgs/${orgId}/invoices/batch-pay`, {
        body: { invoiceIds, txHash },
      }),
    cancel: (orgId: string, invoiceId: string, txHash?: string) =>
      request<{ invoice: Invoice }>("POST", `/orgs/${orgId}/invoices/${invoiceId}/cancel`, {
        body: txHash ? { txHash } : {},
      }),
    grantAuditor: (orgId: string, invoiceId: string, input: { auditorWallet: string; txHash: string }) =>
      request<{ grant: AuditorGrant }>("POST", `/orgs/${orgId}/invoices/${invoiceId}/auditor-grants`, {
        body: input,
      }),
    createDisclosure: (
      orgId: string,
      invoiceId: string,
      input: { onchainGrantId: string; viewerWallet: string; label?: string; expiresAt: string; txHashGranted?: string },
    ) =>
      request<{ disclosure: Disclosure }>("POST", `/orgs/${orgId}/invoices/${invoiceId}/disclosures`, {
        body: input,
      }),
    listMyInvoices: () => request<{ items: VendorInvoice[] }>("GET", "/me/invoices"),
    listDisclosures: (orgId: string, invoiceId: string, params: { limit?: number; offset?: number } = {}) =>
      request<Paged<Disclosure>>("GET", `/orgs/${orgId}/invoices/${invoiceId}/disclosures${qs(params)}`),
  },

  // -------------------------------------------------------------------------
  // Approvals
  // -------------------------------------------------------------------------

  approvals: {
    list: (
      orgId: string,
      params: { status?: ApprovalStatus; entityType?: ApprovalEntity; entityId?: string; limit?: number; offset?: number } = {},
    ) => request<Paged<Approval>>("GET", `/orgs/${orgId}/approvals${qs(params)}`),
    decide: (orgId: string, approvalId: string, decision: "APPROVE" | "REJECT", note?: string) =>
      request<{ approval: Approval; entityType: ApprovalEntity; entityId: string; entityStatus: string }>(
        "POST",
        `/orgs/${orgId}/approvals/${approvalId}/decision`,
        { body: { decision, ...(note?.trim() ? { note: note.trim() } : {}) } },
      ),
  },

  // -------------------------------------------------------------------------
  // Compliance
  // -------------------------------------------------------------------------

  compliance: {
    listAuditors: (orgId: string) => request<{ auditors: Auditor[] }>("GET", `/orgs/${orgId}/auditors`),
    addAuditor: (
      orgId: string,
      input: { auditorWallet: string; displayName?: string; firm?: string; txHashSet?: string },
    ) => request<{ auditor: Auditor }>("POST", `/orgs/${orgId}/auditors`, { body: input }),
    updateAuditor: (
      orgId: string,
      wallet: string,
      patch: { approved?: boolean; displayName?: string; firm?: string; txHashSet?: string },
    ) => request<{ auditor: Auditor }>("PATCH", `/orgs/${orgId}/auditors/${wallet}`, { body: patch }),
    listGrants: (orgId: string, params: { auditorWallet?: string; entityType?: string; entityId?: string } = {}) =>
      request<{ grants: AuditorGrant[] }>("GET", `/orgs/${orgId}/auditor-grants${qs(params)}`),
    getAuditorAccess: (orgId: string) =>
      request<AuditorAccessView>("GET", `/orgs/${orgId}/auditor/access`),
    listDisclosures: (
      orgId: string,
      params: { entityType?: DisclosureEntity; entityId?: string; limit?: number; offset?: number } = {},
    ) => request<Paged<Disclosure>>("GET", `/orgs/${orgId}/disclosures${qs(params)}`),
    revokeDisclosure: (orgId: string, disclosureId: string, txHashRevoked?: string) =>
      request<{ disclosure: Disclosure }>("POST", `/orgs/${orgId}/disclosures/${disclosureId}/revoke`, {
        body: txHashRevoked ? { txHashRevoked } : {},
      }),
    listMyDisclosures: () => request<{ granted: Disclosure[]; shared: Disclosure[] }>("GET", "/me/disclosures"),
  },

  // -------------------------------------------------------------------------
  // Audit log & Gas Station
  // -------------------------------------------------------------------------

  audit: {
    list: (
      orgId: string,
      params: { action?: string; entityType?: string; entityId?: string; limit?: number; offset?: number } = {},
    ) => request<Paged<AuditEntry>>("GET", `/orgs/${orgId}/audit-log${qs(params)}`),
  },

  relayer: {
    status: () => request<RelayerStatus>("GET", "/relayer/status"),
    requestGas: (reason?: string) =>
      request<DripResult>("POST", "/relayer/gas", { body: reason ? { reason } : {} }),
  },
};
