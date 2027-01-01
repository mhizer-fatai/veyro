import { expect, it } from "vitest";
import { batchSelection, dueNote, formatDay, inDays, INVOICE, invoiceReferenceCommitment, invoiceStatus, invoiceSteps, invoiceTasks, MAX_BATCH, missingInvoicePosts, newInvoiceReferenceSalt, toggleBatchSelection, type InvoiceRecord } from "../src/lib/invoices";
import { toneOf } from "../src/lib/payroll";

const id = (n: number) => `0x${String(n).repeat(64)}` as const;
const record = (status: InvoiceRecord["status"]): InvoiceRecord => ({ id: "r1", vendorId: "v1", onchainInvoiceId: id(1), invoiceNumber: "INV-1", dueDate: null, status, createdBy: null });

it("says where a bill stands, and gives every state the color it means", () => {
  expect(invoiceStatus(INVOICE.PAID)).toBe("Payment sent");
  expect(invoiceStatus(INVOICE.CREATED, "draft")).toBe("Awaiting confirmation");
  expect(invoiceStatus(INVOICE.CREATED, "confirmed")).toBe("Ready to pay");
  expect(invoiceStatus(INVOICE.CREATED)).toBe("Created");
  expect(["Payment sent", "Awaiting confirmation", "Ready to pay", "Over cap", "Cancelled"].map(toneOf)).toEqual(["green", "orange", "blue", "red", "sand"]);
});

it("shows the confirmation as a step only when the business knows about it", () => {
  expect(invoiceSteps(INVOICE.CREATED).map((step) => step.name)).toEqual(["Created", "Payment"]);
  expect(invoiceSteps(INVOICE.PAID, "confirmed").every((step) => step.done)).toBe(true);
});

it("counts days to the due date by the calendar, also over a change of the clock", () => {
  expect(dueNote("2026-12-28", INVOICE.CREATED, "2026-12-25")).toEqual({ text: "Due 28 Dec", tone: "sand" });
  expect(dueNote("2026-12-26", INVOICE.CREATED, "2026-12-25")?.text).toBe("Due tomorrow");
  expect(dueNote("2026-12-25", INVOICE.CREATED, "2026-12-25")).toEqual({ text: "Due today", tone: "orange" });
  expect(dueNote("2026-12-24", INVOICE.CREATED, "2026-12-25")).toEqual({ text: "1 day late", tone: "red" });
  expect(dueNote("2026-04-01", INVOICE.CREATED, "2026-03-20")?.text).toBe("Due 1 Apr");
  expect(dueNote("2026-12-24", INVOICE.PAID, "2026-12-25")).toBeNull();
  expect(formatDay("2027-01-05", "2026-12-25")).toBe("5 Jan 2027");
  expect(inDays(30, new Date(2026, 11, 25, 23, 50))).toBe("2027-01-24");
});

it("reports only the steps the records miss", () => {
  expect(missingInvoicePosts(INVOICE.PAID, record("APPROVED"), { paid: id(2) })).toEqual([{ path: "r1/pay", body: { txHash: id(2) } }]);
  expect(missingInvoicePosts(INVOICE.PAID, record("APPROVED"), {})).toBeNull();
  expect(missingInvoicePosts(INVOICE.PAID, record("PAID"), { paid: id(2) })).toEqual([]);
  expect(missingInvoicePosts(INVOICE.CANCELLED, record("DRAFT"), { cancelled: id(3) })).toEqual([{ path: "r1/cancel", body: { txHash: id(3) } }]);
  expect(missingInvoicePosts(INVOICE.CREATED, record("APPROVED"), {})).toEqual([]);
});

const item = (n: number, more: object = {}) => ({ id: id(n), name: `INV-${n}`, status: INVOICE.CREATED as number, gross: 100_000_000n, review: "confirmed" as const, ...more });
const titles = (...args: Parameters<typeof invoiceTasks>) => invoiceTasks(...args).map((task) => task.title);

it("makes one task of the bills that can be paid together, and asks for money first", () => {
  expect(titles([item(1), item(2)], 200_000_000n)).toEqual(["Pay 2 bills"]);
  expect(titles([item(1)])).toEqual(["Pay INV-1"]);
  expect(invoiceTasks([item(1), item(2)], 150_000_000n)[0]).toMatchObject({ title: "Add funds for bills", note: "Short by 50.00 cUSDC", to: "/app/funds?for=bills" });
});

it("never offers payment before the owner confirmed the bill", () => {
  expect(titles([item(1, { review: "draft" }), item(2, { review: "none" })])).toEqual(["Review INV-1", "Review INV-2"]);
  expect(titles([item(1, { status: INVOICE.PAID })])).toEqual([]);
});

it("makes salted invoice reference commitments that are not guessable from the number", () => {
  const vendorWallet = "0x1111111111111111111111111111111111111111" as const;
  const saltA = `0x${"11".repeat(32)}` as const;
  const saltB = `0x${"22".repeat(32)}` as const;
  const a = invoiceReferenceCommitment({ salt: saltA, vendorWallet, invoiceNumber: "INV-2027-001", dueDate: "2027-02-15" });
  const b = invoiceReferenceCommitment({ salt: saltB, vendorWallet, invoiceNumber: "INV-2027-001", dueDate: "2027-02-15" });
  expect(a).toMatch(/^0x[0-9a-f]{64}$/);
  expect(a).not.toBe(b);
  expect(newInvoiceReferenceSalt()).toMatch(/^0x[0-9a-f]{64}$/);
});

it("never selects more than the batch cap and does not auto-select on uncheck", () => {
  const ids = Array.from({ length: 12 }, (_, i) => id(i + 1));
  const first = batchSelection(ids, null);
  expect(first.size).toBe(MAX_BATCH);
  expect(toggleBatchSelection(ids, null, ids[10]!).size).toBe(MAX_BATCH);
  const unchecked = toggleBatchSelection(ids, null, ids[0]!);
  expect(unchecked.size).toBe(MAX_BATCH - 1);
  expect(unchecked.has(ids[10]!)).toBe(false);
  const checked = toggleBatchSelection(ids, unchecked, ids[10]!);
  expect(checked.size).toBe(MAX_BATCH);
  expect(toggleBatchSelection(ids, checked, ids[11]!).size).toBe(MAX_BATCH);
});
