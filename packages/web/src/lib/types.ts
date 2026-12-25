export type OrgRole = "OWNER" | "APPROVER" | "OPS_ADMIN" | "WORKER" | "VENDOR" | "AUDITOR";
export type MemberStatus = "ACTIVE" | "INVITED" | "REVOKED";
export type PayrollRunStatus =
  | "DRAFT"
  | "PENDING_BUDGET_CHECK"
  | "AWAITING_APPROVAL"
  | "CERTIFIED"
  | "EXECUTED"
  | "CANCELLED";
export type InvoiceStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "PAID" | "CANCELLED";
export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";
export type ApprovalEntity = "PAYROLL_RUN" | "INVOICE";
export type DisclosureEntity = "PAYSLIP" | "INVOICE";
export type TaxTemplateCode = "NG_PAYE" | "KE_PAYE" | "GH_PAYE" | "CONTRACTOR_0";

export interface User {
  id: string;
  walletAddress: string;
  email?: string | null;
  displayName?: string | null;
  createdAt?: string;
}

export interface NonceResponse {
  nonce: string;
  message: string;
  expiresAt: string;
}

export interface VerifyResponse {
  token: string;
  tokenType: string;
  expiresIn: number;
  user: User;
}

export interface Organization {
  id: string;
  name: string;
  countryCode: string;
  kybStatus: string;
  baseCurrency: string;
  payrollVaultAddress: string | null;
  invoicePayAddress: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  role: OrgRole;
}

export interface Member {
  orgId: string;
  userId: string;
  walletAddress: string;
  email: string | null;
  displayName: string | null;
  role: OrgRole;
  status: MemberStatus;
  invitedBy: string | null;
  createdAt: string;
}

export interface Employee {
  id: string;
  orgId: string;
  userId: string | null;
  walletAddress: string;
  fullName: string;
  email: string | null;
  countryCode: string;
  taxId: string | null;
  department: string | null;
  taxTemplateCode: TaxTemplateCode;
  taxBps: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface Vendor {
  id: string;
  orgId: string;
  legalName: string;
  walletAddress: string;
  countryCode: string;
  taxId: string | null;
  whtBps: number;
  paymentTermsDays: number;
  contactEmail: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface PayrollRun {
  id: string;
  orgId: string;
  onchainRunId: string;
  label: string;
  periodStart: string | null;
  periodEnd: string | null;
  status: PayrollRunStatus;
  totalGrossHandle: string | null;
  totalTaxHandle: string | null;
  totalNetHandle: string | null;
  withinBudgetHandle: string | null;
  budgetPassed: boolean | null;
  taxEscrowHandle: string | null;
  createdBy: string | null;
  approvedBy: string | null;
  txHashCreated: string | null;
  txHashBudgetRequested: string | null;
  txHashBudgetCertified: string | null;
  txHashExecuted: string | null;
  txHashCancelled: string | null;
  createdAt: string;
  updatedAt: string;
  executedAt: string | null;
}

export interface Payslip {
  id: string;
  runId: string;
  employeeId: string | null;
  walletAddress: string;
  position: number;
  taxBps: number;
  grossHandle: string;
  taxHandle: string;
  netHandle: string;
  createdAt: string;
}

export interface PayrollRunDetail {
  run: PayrollRun;
  payslips: Payslip[];
}

export interface Invoice {
  id: string;
  orgId: string;
  vendorId: string | null;
  onchainInvoiceId: string;
  referenceHash: string;
  invoiceNumber: string;
  poNumber: string | null;
  dueDate: string | null;
  whtBps: number;
  status: InvoiceStatus;
  amountHandle: string | null;
  whtHandle: string | null;
  netHandle: string | null;
  attachmentSha256: string | null;
  createdBy: string | null;
  approvedBy: string | null;
  txHashCreated: string | null;
  txHashPaid: string | null;
  txHashCancelled: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface InvoiceAttachment {
  ciphertextBase64?: string;
  ivBase64?: string;
  sha256?: string;
  [key: string]: unknown;
}

export interface InvoiceDetail extends Invoice {
  attachment?: InvoiceAttachment | null;
}

export interface Approval {
  id: string;
  orgId: string;
  entityType: ApprovalEntity;
  entityId: string;
  step: number;
  requiredRole: OrgRole;
  status: ApprovalStatus;
  approverUserId: string | null;
  note: string | null;
  decidedAt: string | null;
  createdAt: string;
  entity?: {
    label: string;
    status: string;
    onchainId: string;
    createdBy: string | null;
  } | null;
}

export interface Auditor {
  orgId: string;
  auditorWallet: string;
  displayName: string | null;
  firm: string | null;
  approved: boolean;
  txHashSet: string | null;
  txHashGranted: string | null;
  createdAt: string;
}

export interface AuditorGrant {
  id: string;
  orgId: string;
  entityType: ApprovalEntity;
  entityId: string;
  auditorWallet: string;
  txHash: string;
  createdAt: string;
}

export interface Disclosure {
  id: string;
  orgId: string;
  onchainGrantId: string;
  entityType: DisclosureEntity;
  entityId: string;
  grantorWallet: string;
  viewerWallet: string;
  label: string | null;
  expiresAt: string;
  revokedAt: string | null;
  txHashGranted: string | null;
  txHashRevoked: string | null;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  orgId: string | null;
  actorUserId: string | null;
  actorWallet: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WorkerPayslip extends Payslip {
  run: {
    id: string;
    orgId: string;
    orgName: string;
    onchainRunId: string;
    label: string;
    periodStart: string | null;
    periodEnd: string | null;
    status: PayrollRunStatus;
    executedAt: string | null;
  };
}

export interface VendorInvoice extends Invoice {
  orgName: string;
  vendorLegalName: string | null;
}

export interface AuditorAccessView {
  orgId: string;
  auditorWallet: string;
  payrollRuns: Array<PayrollRun & { payslips: Payslip[] }>;
  invoices: Invoice[];
}

export interface GasDrip {
  id: string;
  walletAddress: string;
  amountWei: string;
  txHash: string | null;
  status: string;
  reason: string;
  createdAt: string;
}

export interface RelayerStatus {
  enabled: boolean;
  chainId: number;
  dripWei: string;
  minBalanceWei: string;
  dailyBudgetWei: string;
  cooldownSeconds: number;
  relayerAddress: string | null;
  relayerBalanceWei: string | null;
  lastDrip: GasDrip | null;
  nextEligibleAt: string | null;
}

export type DripResult =
  | { status: "sufficient"; balanceWei: string }
  | { status: "sent"; drip: GasDrip };

export interface Paged<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface CreateOrgInput {
  name: string;
  countryCode?: string;
  baseCurrency?: string;
}

export interface UpdateOrgInput {
  name?: string;
  countryCode?: string;
  kybStatus?: string;
  baseCurrency?: string;
  payrollVaultAddress?: string | null;
  invoicePayAddress?: string | null;
}
