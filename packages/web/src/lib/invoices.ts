import { encodePacked, keccak256, type Address, type Hex } from "viem";
import { formatAmount, reviewStep, toneOf, type Review, type Tone } from "./payroll";
import type { Task } from "./dashboard";
import type { RunTxs } from "./runs";

export const INVOICE = { NONE: 0, CREATED: 1, PAID: 2, CANCELLED: 3 } as const;

/** Domain separator for salted invoice-reference commitments. Keep in sync with the backend verifier. */
export const INVOICE_REFERENCE_DOMAIN = "veyro.invoice-reference.v1";

/** A fresh 256-bit salt for one invoice reference commitment. */
export function newInvoiceReferenceSalt(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `0x${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}` as Hex;
}

/**
 * Salted commitment to private invoice metadata for the public chain.
 * Never hash the invoice number alone: numbers are low-entropy and guessable.
 * The salt is sent only to Veyro's private backend record, never on-chain.
 */
export function invoiceReferenceCommitment(input: {
  salt: Hex;
  vendorWallet: Address;
  invoiceNumber: string;
  dueDate?: string | null;
}): Hex {
  return keccak256(
    encodePacked(
      ["string", "address", "string", "string", "bytes32"],
      [INVOICE_REFERENCE_DOMAIN, input.vendorWallet, input.invoiceNumber.trim(), input.dueDate ?? "", input.salt],
    ),
  );
}
/** One transaction pays at most this many, so it stays inside the network's limit for encrypted math. */
export const MAX_BATCH = 10;

/** The explicit batch selection, defaulting to the first MAX_BATCH ready bills. */
export function batchSelection<T extends string>(ids: readonly T[], selected: ReadonlySet<T> | null, max = MAX_BATCH): Set<T> {
  if (!selected) return new Set(ids.slice(0, max));
  return new Set(ids.filter((id) => selected.has(id)).slice(0, max));
}

/** Toggles one bill without ever exceeding the batch cap or auto-selecting another bill. */
export function toggleBatchSelection<T extends string>(
  ids: readonly T[],
  selected: ReadonlySet<T> | null,
  id: T,
  max = MAX_BATCH,
): Set<T> {
  const next = batchSelection(ids, selected, max);
  if (next.has(id)) next.delete(id);
  else if (ids.includes(id) && next.size < max) next.add(id);
  return next;
}

/** A bill in the business's records. Its amount is only ever on the chain, encrypted. */
export type InvoiceRecord = {
  id: string;
  orgId?: string;
  vendorId: string;
  onchainInvoiceId: Hex;
  invoiceNumber: string;
  /** Like 2026-12-28. */
  dueDate: string | null;
  status: "DRAFT" | "APPROVED" | "PAID" | "CANCELLED";
  createdBy: string | null;
  /** Encrypted references, written when the bill is recorded from the chain. */
  amountHandle?: Hex;
  whtHandle?: Hex;
  netHandle?: Hex;
  referenceHash?: Hex;
  whtBps?: number;
  txHashCreated?: string | null;
  txHashPaid?: string | null;
  txHashCancelled?: string | null;
  createdAt?: string;
  paidAt?: string | null;
};

/** A bill another business has to pay to this one. Its encrypted handles live on the buyer's bills vault. */
export type IncomingRecord = InvoiceRecord & { buyerOrgName: string; buyerOrgUsername: string; buyerInvoicePayAddress: string | null; buyerInvoicePayCreatedBlock?: number | null };

export const invoiceReview = (record?: Pick<InvoiceRecord, "status">): Review => (!record ? "none" : record.status === "DRAFT" ? "draft" : "confirmed");

/** One phrase for where a bill stands. Someone outside the business sees only what the chain shows. */
export function invoiceStatus(status: number, review: Review = "none"): string {
  if (status === INVOICE.PAID) return "Payment sent";
  if (status === INVOICE.CANCELLED) return "Cancelled";
  return review === "confirmed" ? "Ready to pay" : review === "draft" ? "Awaiting confirmation" : "Created";
}

export function invoiceSteps(status: number, review: Review = "none"): { name: string; done: boolean }[] {
  if (status === INVOICE.CANCELLED) return [{ name: "Created", done: true }, { name: "Cancelled", done: true }];
  const sent = status === INVOICE.PAID;
  return [{ name: "Created", done: true }, ...reviewStep(review), { name: sent ? "Payment sent" : "Payment", done: sent }];
}

/** A day on this device's calendar, written like the server writes it. */
export const dayOf = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
export const inDays = (days: number, from = new Date()) => dayOf(new Date(from.getFullYear(), from.getMonth(), from.getDate() + days));

const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const long = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const formatDay = (day: string, today = dayOf(new Date())) => (day.slice(0, 4) === today.slice(0, 4) ? short : long).format(Date.parse(day));

/** When an open bill has to be paid. Null once it is closed or has no date. */
export function dueNote(due: string | null | undefined, status: number, today = dayOf(new Date())): { text: string; tone: Tone } | null {
  if (!due || status !== INVOICE.CREATED) return null;
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 864e5);
  if (days < 0) return { text: `${-days} ${days === -1 ? "day" : "days"} late`, tone: toneOf("Overdue") };
  return { text: days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due ${formatDay(due, today)}`, tone: days <= 1 ? "orange" : "sand" };
}

type Post = { path: string; body: { txHash: Hex } };
/** What the chain knows about a bill and the records do not yet. Null while the transaction is not readable. */
export function missingInvoicePosts(status: number, record: InvoiceRecord, txs: RunTxs): Post[] | null {
  const [path, txHash] = status === INVOICE.PAID && record.status === "APPROVED" ? ["pay", txs.paid] as const
    : status === INVOICE.CANCELLED && record.status !== "CANCELLED" && record.status !== "PAID" ? ["cancel", txs.cancelled] as const : [];
  return !path ? [] : txHash ? [{ path: `${record.id}/${path}`, body: { txHash } }] : null;
}

type Item = { id: Hex; name: string; status: number; due?: string | null; gross?: bigint; review: Review };

/** What bills need from the owner now. Bills that can be paid together make one task. `left` is the money for bills, once amounts are unlocked. */
export function invoiceTasks(items: Item[], left?: bigint): Task[] {
  const open = items.filter((item) => item.status === INVOICE.CREATED);
  const page = (item: Item) => `/app/bills/${item.id}?view=private`;
  const note = (item: Item) => dueNote(item.due, item.status)?.text ?? "No due date";
  const ready = open.filter((item) => item.review === "confirmed");
  const need = ready.reduce<bigint | undefined>((sum, item) => (sum === undefined || item.gross === undefined ? undefined : sum + item.gross), 0n);
  const lacks = left !== undefined && need !== undefined && need > left ? need - left : 0n;
  const [first] = ready;
  return [
    ...(!first ? [] : lacks ? [{ key: "bill-funds", title: "Add funds for bills", note: `Short by ${formatAmount(lacks)} cUSDC`, to: "/app/funds?for=bills", verb: "Add funds" }]
      : ready.length === 1 ? [{ key: first.id, title: `Pay ${first.name}`, note: note(first), to: page(first), verb: "Pay" }]
      : [{ key: "bill-pay", title: `Pay ${ready.length} bills`, note: "Confirmed, and ready to pay together", to: "/app/bills" }]),
    ...open.filter((item) => item.review !== "confirmed").map((item): Task => ({ key: item.id, title: `Review ${item.name}`, note: note(item), to: page(item), verb: "Review" })),
  ];
}
