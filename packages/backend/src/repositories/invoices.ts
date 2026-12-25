import type { DbExecutor } from "../db/types.js";
import { dateOnly, iso } from "./mappers.js";

export type InvoiceStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "PAID" | "CANCELLED";

export interface InvoiceRecord {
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

interface InvoiceRow {
  id: string;
  org_id: string;
  vendor_id: string | null;
  onchain_invoice_id: string;
  reference_hash: string;
  invoice_number: string;
  po_number: string | null;
  due_date: unknown;
  wht_bps: number;
  status: InvoiceStatus;
  amount_handle: string | null;
  wht_handle: string | null;
  net_handle: string | null;
  attachment_sha256: string | null;
  created_by: string | null;
  approved_by: string | null;
  tx_hash_created: string | null;
  tx_hash_paid: string | null;
  tx_hash_cancelled: string | null;
  created_at: unknown;
  paid_at: unknown;
}

const INVOICE_COLUMNS = `id, org_id, vendor_id, onchain_invoice_id, reference_hash, invoice_number, po_number,
  to_char(due_date, 'YYYY-MM-DD') AS due_date, wht_bps, status, amount_handle, wht_handle, net_handle,
  attachment_sha256, created_by, approved_by, tx_hash_created, tx_hash_paid, tx_hash_cancelled,
  created_at, paid_at`;

function mapInvoice(row: InvoiceRow): InvoiceRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    vendorId: row.vendor_id,
    onchainInvoiceId: row.onchain_invoice_id,
    referenceHash: row.reference_hash,
    invoiceNumber: row.invoice_number,
    poNumber: row.po_number,
    dueDate: dateOnly(row.due_date),
    whtBps: row.wht_bps,
    status: row.status,
    amountHandle: row.amount_handle,
    whtHandle: row.wht_handle,
    netHandle: row.net_handle,
    attachmentSha256: row.attachment_sha256,
    createdBy: row.created_by,
    approvedBy: row.approved_by,
    txHashCreated: row.tx_hash_created,
    txHashPaid: row.tx_hash_paid,
    txHashCancelled: row.tx_hash_cancelled,
    createdAt: iso(row.created_at) ?? "",
    paidAt: iso(row.paid_at),
  };
}

export interface CreateInvoiceInput {
  orgId: string;
  vendorId: string;
  onchainInvoiceId: string;
  referenceHash: string;
  invoiceNumber: string;
  poNumber?: string | null;
  dueDate?: string | null;
  whtBps: number;
  createdBy: string;
  amountHandle?: string | null;
  whtHandle?: string | null;
  netHandle?: string | null;
  txHashCreated?: string | null;
  attachmentCiphertext?: Buffer | null;
  attachmentIv?: Buffer | null;
  attachmentSha256?: string | null;
}

export async function createInvoice(db: DbExecutor, input: CreateInvoiceInput): Promise<InvoiceRecord> {
  const result = await db.query<InvoiceRow>(
    `INSERT INTO invoices
       (org_id, vendor_id, onchain_invoice_id, reference_hash, invoice_number, po_number, due_date,
        wht_bps, created_by, amount_handle, wht_handle, net_handle, tx_hash_created,
        attachment_ciphertext, attachment_iv, attachment_sha256)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     RETURNING ${INVOICE_COLUMNS}`,
    [
      input.orgId,
      input.vendorId,
      input.onchainInvoiceId,
      input.referenceHash,
      input.invoiceNumber,
      input.poNumber ?? null,
      input.dueDate ?? null,
      input.whtBps,
      input.createdBy,
      input.amountHandle ?? null,
      input.whtHandle ?? null,
      input.netHandle ?? null,
      input.txHashCreated ?? null,
      input.attachmentCiphertext ?? null,
      input.attachmentIv ?? null,
      input.attachmentSha256 ?? null,
    ],
  );
  return mapInvoice(result.rows[0]!);
}

export async function getInvoice(db: DbExecutor, orgId: string, invoiceId: string): Promise<InvoiceRecord | null> {
  const result = await db.query<InvoiceRow>(
    `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE org_id = $1 AND id = $2`,
    [orgId, invoiceId],
  );
  const row = result.rows[0];
  return row ? mapInvoice(row) : null;
}

export async function findInvoiceByOnchainId(db: DbExecutor, onchainInvoiceId: string): Promise<InvoiceRecord | null> {
  const result = await db.query<InvoiceRow>(`SELECT ${INVOICE_COLUMNS} FROM invoices WHERE onchain_invoice_id = $1`, [
    onchainInvoiceId,
  ]);
  const row = result.rows[0];
  return row ? mapInvoice(row) : null;
}

export interface InvoiceAttachment {
  ciphertextBase64: string;
  ivBase64: string;
  sha256: string | null;
}

export async function getInvoiceAttachment(
  db: DbExecutor,
  orgId: string,
  invoiceId: string,
): Promise<InvoiceAttachment | null> {
  const result = await db.query<{
    attachment_ciphertext: Buffer | Uint8Array | null;
    attachment_iv: Buffer | Uint8Array | null;
    attachment_sha256: string | null;
  }>(
    `SELECT attachment_ciphertext, attachment_iv, attachment_sha256
     FROM invoices WHERE org_id = $1 AND id = $2 AND attachment_ciphertext IS NOT NULL`,
    [orgId, invoiceId],
  );
  const row = result.rows[0];
  if (!row || !row.attachment_ciphertext) return null;
  return {
    ciphertextBase64: Buffer.from(row.attachment_ciphertext).toString("base64"),
    ivBase64: row.attachment_iv ? Buffer.from(row.attachment_iv).toString("base64") : "",
    sha256: row.attachment_sha256,
  };
}

export interface InvoicePatch {
  status?: InvoiceStatus;
  amountHandle?: string | null;
  whtHandle?: string | null;
  netHandle?: string | null;
  approvedBy?: string | null;
  txHashCreated?: string | null;
  txHashPaid?: string | null;
  txHashCancelled?: string | null;
  paidAt?: string | null;
}

export async function updateInvoice(
  db: DbExecutor,
  orgId: string,
  invoiceId: string,
  patch: InvoicePatch,
): Promise<InvoiceRecord | null> {
  const columns: Record<string, unknown> = {};
  if (patch.status !== undefined) columns.status = patch.status;
  if (patch.amountHandle !== undefined) columns.amount_handle = patch.amountHandle;
  if (patch.whtHandle !== undefined) columns.wht_handle = patch.whtHandle;
  if (patch.netHandle !== undefined) columns.net_handle = patch.netHandle;
  if (patch.approvedBy !== undefined) columns.approved_by = patch.approvedBy;
  if (patch.txHashCreated !== undefined) columns.tx_hash_created = patch.txHashCreated;
  if (patch.txHashPaid !== undefined) columns.tx_hash_paid = patch.txHashPaid;
  if (patch.txHashCancelled !== undefined) columns.tx_hash_cancelled = patch.txHashCancelled;
  if (patch.paidAt !== undefined) columns.paid_at = patch.paidAt;

  const sets: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  for (const [column, value] of Object.entries(columns)) {
    sets.push(`${column} = $${index}`);
    values.push(value);
    index += 1;
  }
  if (sets.length === 0) return getInvoice(db, orgId, invoiceId);
  values.push(orgId, invoiceId);

  const result = await db.query<InvoiceRow>(
    `UPDATE invoices SET ${sets.join(", ")} WHERE org_id = $${index} AND id = $${index + 1} RETURNING ${INVOICE_COLUMNS}`,
    values,
  );
  const row = result.rows[0];
  return row ? mapInvoice(row) : null;
}

export async function listInvoices(
  db: DbExecutor,
  orgId: string,
  filters: { status?: InvoiceStatus; vendorId?: string; limit: number; offset: number },
): Promise<{ items: InvoiceRecord[]; total: number }> {
  const where = ["org_id = $1"];
  const values: unknown[] = [orgId];
  let index = 2;
  if (filters.status) {
    where.push(`status = $${index}`);
    values.push(filters.status);
    index += 1;
  }
  if (filters.vendorId) {
    where.push(`vendor_id = $${index}`);
    values.push(filters.vendorId);
    index += 1;
  }
  const totalResult = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM invoices WHERE ${where.join(" AND ")}`,
    values,
  );
  const result = await db.query<InvoiceRow>(
    `SELECT ${INVOICE_COLUMNS} FROM invoices WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC, id DESC LIMIT $${index} OFFSET $${index + 1}`,
    [...values, filters.limit, filters.offset],
  );
  return { total: Number(totalResult.rows[0]?.count ?? "0"), items: result.rows.map(mapInvoice) };
}

export interface VendorInvoiceRecord extends InvoiceRecord {
  orgName: string;
  vendorLegalName: string | null;
}

export async function listInvoicesByVendorWallet(db: DbExecutor, walletAddress: string): Promise<VendorInvoiceRecord[]> {
  const result = await db.query<InvoiceRow & { org_name: string; vendor_legal_name: string | null }>(
    `SELECT i.id, i.org_id, i.vendor_id, i.onchain_invoice_id, i.reference_hash, i.invoice_number, i.po_number,
            to_char(i.due_date, 'YYYY-MM-DD') AS due_date, i.wht_bps, i.status, i.amount_handle, i.wht_handle,
            i.net_handle, i.attachment_sha256, i.created_by, i.approved_by, i.tx_hash_created, i.tx_hash_paid,
            i.tx_hash_cancelled, i.created_at, i.paid_at,
            o.name AS org_name, v.legal_name AS vendor_legal_name
     FROM invoices i
     JOIN organizations o ON o.id = i.org_id
     JOIN vendors v ON v.id = i.vendor_id
     WHERE v.wallet_address = $1
     ORDER BY i.created_at DESC, i.id DESC`,
    [walletAddress],
  );
  return result.rows.map((row) => ({
    ...mapInvoice(row),
    orgName: row.org_name,
    vendorLegalName: row.vendor_legal_name,
  }));
}
