import type { Hex } from "viem";
import { formatAmount, type Approval, type Tone, toneOf } from "./payroll";
import type { Task } from "./dashboard";
import type { RunTxs } from "./runs";

export const INVOICE = { NONE: 0, CREATED: 1, PAID: 2, CANCELLED: 3 } as const;
/** One transaction pays at most this many, so it stays inside the network's limit for encrypted math. */
export const MAX_BATCH = 10;

/** An invoice in the company's records. Its amount is only ever on the chain, encrypted. */
export type InvoiceRecord = {
  id: string;
  vendorId: string;
  onchainInvoiceId: Hex;
  invoiceNumber: string;
  /** Like 2026-12-28. */
  dueDate: string | null;
  status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "PAID" | "CANCELLED";
  createdBy: string | null;
};

export const invoiceApproval = (record?: InvoiceRecord): Approval => (!record ? "none" : record.status === "DRAFT" ? "draft" : record.status === "PENDING_APPROVAL" ? "waiting" : "approved");

/** One phrase for where an invoice stands. Someone outside the company sees no approval, only what the chain shows. */
export function invoiceStatus(status: number, approval: Approval | "off" = "none"): string {
  if (status === INVOICE.PAID) return "Payment sent";
  if (status === INVOICE.CANCELLED) return "Cancelled";
  return approval === "approved" || approval === "off" ? "Ready to pay" : approval === "waiting" ? "Waiting for approval" : approval === "draft" ? "Needs approval" : "Created";
}

export function invoiceSteps(status: number, approval: Approval = "none"): { name: string; done: boolean }[] {
  if (status === INVOICE.CANCELLED) return [{ name: "Created", done: true }, { name: "Cancelled", done: true }];
  const sent = status === INVOICE.PAID;
  return [
    { name: "Created", done: true },
    ...(approval === "none" ? [] : [{ name: approval === "approved" ? "Approved" : approval === "waiting" ? "Waiting for approval" : "Needs approval", done: approval === "approved" }]),
    { name: sent ? "Payment sent" : "Payment", done: sent },
  ];
}

/** A day on this device's calendar, written like the server writes it. */
export const dayOf = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
export const inDays = (days: number, from = new Date()) => dayOf(new Date(from.getFullYear(), from.getMonth(), from.getDate() + days));

const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const long = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const formatDay = (day: string, today = dayOf(new Date())) => (day.slice(0, 4) === today.slice(0, 4) ? short : long).format(Date.parse(day));

/** When an open invoice has to be paid. Null once it is closed or has no date. */
export function dueNote(due: string | null | undefined, status: number, today = dayOf(new Date())): { text: string; tone: Tone } | null {
  if (!due || status !== INVOICE.CREATED) return null;
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 864e5);
  if (days < 0) return { text: `${-days} ${days === -1 ? "day" : "days"} late`, tone: toneOf("Overdue") };
  return { text: days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due ${formatDay(due, today)}`, tone: days <= 1 ? "orange" : "sand" };
}

type Post = { path: string; body: { txHash: Hex } };
/** What the chain knows about an invoice and the records do not yet. Null while the transaction is not readable. */
export function missingInvoicePosts(status: number, record: InvoiceRecord, txs: RunTxs): Post[] | null {
  const [path, txHash] = status === INVOICE.PAID && record.status === "APPROVED" ? ["pay", txs.paid] as const
    : status === INVOICE.CANCELLED && record.status !== "CANCELLED" && record.status !== "PAID" ? ["cancel", txs.cancelled] as const : [];
  return !path ? [] : txHash ? [{ path: `${record.id}/${path}`, body: { txHash } }] : null;
}

type Item = { id: Hex; name: string; status: number; due?: string | null; net?: bigint; approval: Approval | "off"; isMine: boolean };
type Viewer = { isOwner: boolean; role?: "OWNER" | "APPROVER" | "OPS_ADMIN"; left?: bigint };

/** What invoices need from this person now. Invoices that can be paid together make one task. */
export function invoiceTasks(items: Item[], { isOwner, role, left }: Viewer): Task[] {
  const open = items.filter((item) => item.status === INVOICE.CREATED);
  const page = (item: Item) => `/app/invoices/${item.id}${isOwner ? "?view=private" : ""}`;
  const note = (item: Item) => dueNote(item.due, item.status)?.text ?? "No due date";
  const ready = isOwner ? open.filter((item) => item.approval === "approved" || item.approval === "off") : [];
  const need = ready.reduce<bigint | undefined>((sum, item) => (sum === undefined || item.net === undefined ? undefined : sum + item.net), 0n);
  const lacks = left !== undefined && need !== undefined && need > left ? need - left : 0n;
  const [first] = ready;
  return [
    ...(!first ? [] : lacks ? [{ key: "invoice-funds", title: "Add funds for invoices", note: `Short by ${formatAmount(lacks)} cUSDC`, to: "/app/funds?for=invoices", verb: "Add funds" }]
      : ready.length === 1 ? [{ key: first.id, title: `Pay ${first.name}`, note: note(first), to: page(first), verb: "Pay" }]
      : [{ key: "invoice-pay", title: `Pay ${ready.length} invoices`, note: "Approved, and ready to pay together", to: "/app/invoices" }]),
    ...open.flatMap((item): Task[] => {
      if (item.approval === "waiting" && !item.isMine && (role === "OWNER" || role === "APPROVER")) return [{ key: item.id, title: `Approve ${item.name}`, note: note(item), to: page(item), verb: "Approve" }];
      if ((item.approval === "none" || item.approval === "draft") && (isOwner || item.isMine)) return [{ key: item.id, title: `Ask for approval of ${item.name}`, note: "Nobody has approved it yet", to: page(item), verb: "Ask approval" }];
      return [];
    }),
  ];
}
