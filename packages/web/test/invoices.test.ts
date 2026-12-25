import { expect, it } from "vitest";
import { dueNote, formatDay, inDays, INVOICE, invoiceStatus, invoiceSteps, invoiceTasks, missingInvoicePosts, type InvoiceRecord } from "../src/lib/invoices";
import { toneOf } from "../src/lib/payroll";

const id = (n: number) => `0x${String(n).repeat(64)}` as const;
const record = (status: InvoiceRecord["status"]): InvoiceRecord => ({ id: "r1", vendorId: "v1", onchainInvoiceId: id(1), invoiceNumber: "INV-1", dueDate: null, status, createdBy: null });

it("says where an invoice stands, and gives every state the color it means", () => {
  expect(invoiceStatus(INVOICE.PAID)).toBe("Payment sent");
  expect(invoiceStatus(INVOICE.CREATED, "waiting")).toBe("Waiting for approval");
  expect(invoiceStatus(INVOICE.CREATED, "approved")).toBe("Ready to pay");
  expect(invoiceStatus(INVOICE.CREATED)).toBe("Created");
  expect(["Payment sent", "Waiting for approval", "Ready to pay", "Over cap", "Cancelled"].map(toneOf)).toEqual(["green", "orange", "blue", "red", "sand"]);
});

it("shows the approval as a step only when the company knows about it", () => {
  expect(invoiceSteps(INVOICE.CREATED).map((step) => step.name)).toEqual(["Created", "Payment"]);
  expect(invoiceSteps(INVOICE.PAID, "approved").every((step) => step.done)).toBe(true);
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
  expect(missingInvoicePosts(INVOICE.CANCELLED, record("PENDING_APPROVAL"), { cancelled: id(3) })).toEqual([{ path: "r1/cancel", body: { txHash: id(3) } }]);
  expect(missingInvoicePosts(INVOICE.CREATED, record("APPROVED"), {})).toEqual([]);
});

const item = (n: number, more: object = {}) => ({ id: id(n), name: `INV-${n}`, status: INVOICE.CREATED as number, net: 100_000_000n, approval: "approved" as const, isMine: false, ...more });
const titles = (...args: Parameters<typeof invoiceTasks>) => invoiceTasks(...args).map((task) => task.title);

it("makes one task of the invoices that can be paid together, and asks for money first", () => {
  expect(titles([item(1), item(2)], { isOwner: true, left: 200_000_000n })).toEqual(["Pay 2 invoices"]);
  expect(titles([item(1)], { isOwner: true })).toEqual(["Pay INV-1"]);
  expect(invoiceTasks([item(1), item(2)], { isOwner: true, left: 150_000_000n })[0]).toMatchObject({ title: "Add funds for invoices", note: "Short by 50.00 cUSDC", to: "/app/funds?for=invoices" });
});

it("never asks the person who made an invoice to approve it", () => {
  const waiting = item(1, { approval: "waiting", isMine: true });
  expect(titles([waiting], { isOwner: true, role: "OWNER" })).toEqual([]);
  expect(titles([{ ...waiting, isMine: false }], { isOwner: false, role: "APPROVER" })).toEqual(["Approve INV-1"]);
  expect(titles([{ ...waiting, isMine: false }], { isOwner: false, role: "OPS_ADMIN" })).toEqual([]);
  expect(titles([item(1, { status: INVOICE.PAID })], { isOwner: true, role: "OWNER" })).toEqual([]);
});
