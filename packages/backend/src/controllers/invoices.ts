import type { AuthContext } from "../auth/guard.js";
import type { MembershipContext } from "../services/organizations.js";
import type { InvoicesService, CreateInvoiceInput } from "../services/invoices.js";
import type { InvoiceStatus } from "../repositories/invoices.js";

export async function createInvoice(
  service: InvoicesService,
  auth: AuthContext,
  membership: MembershipContext,
  body: CreateInvoiceInput,
) {
  return { invoice: await service.createInvoice(auth, membership, body) };
}

export async function listInvoices(
  service: InvoicesService,
  orgId: string,
  query: { status?: InvoiceStatus; vendorId?: string; limit: number; offset: number },
) {
  const { items, total } = await service.listInvoices(orgId, query);
  return { items, total, limit: query.limit, offset: query.offset };
}

export async function getInvoice(service: InvoicesService, orgId: string, invoiceId: string) {
  return { invoice: await service.getInvoice(orgId, invoiceId, true) };
}

export async function submitInvoice(
  service: InvoicesService,
  auth: AuthContext,
  membership: MembershipContext,
  invoiceId: string,
) {
  return service.submitInvoice(auth, membership, invoiceId);
}

export async function payInvoice(
  service: InvoicesService,
  auth: AuthContext,
  orgId: string,
  invoiceId: string,
  body: { txHash: string },
) {
  return { invoice: await service.recordPay(auth, orgId, invoiceId, body) };
}

export async function payInvoicesBatch(
  service: InvoicesService,
  auth: AuthContext,
  orgId: string,
  body: { invoiceIds: string[]; txHash: string },
) {
  return { invoices: await service.recordBatchPay(auth, orgId, body) };
}

export async function cancelInvoice(
  service: InvoicesService,
  auth: AuthContext,
  membership: MembershipContext,
  invoiceId: string,
  body: { txHash?: string },
) {
  return { invoice: await service.recordCancel(auth, membership, invoiceId, body) };
}

export async function listMyInvoices(service: InvoicesService, auth: AuthContext) {
  return { items: await service.listInvoicesForVendorWallet(auth.walletAddress) };
}
