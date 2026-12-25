import { FileText, Users } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { Hex } from "viem";
import { useConnection } from "wagmi";
import { hasServer } from "../lib/api";
import { useCompany, useInvoiceBook, useNames, useRecords, useSignIn } from "../lib/company";
import { runTask, type Task } from "../lib/dashboard";
import { dueNote, formatDay, INVOICE, invoiceApproval, invoiceStatus, invoiceTasks } from "../lib/invoices";
import { RUN, runStatus, shorten, toneOf } from "../lib/payroll";
import { approvalOf } from "../lib/records";
import { useCompanyRole, useInvoiceRole, useRunStates, type Invoice, type RunListItem } from "../lib/runs";
import { Amount, Chip, Group } from "../ui";
import { linkLook } from "../ui/Access";
import { useGo } from "../ui/motion";
import { fullDate } from "./Runs";

type Row = { id: Hex; kind: "payroll" | "invoice"; to: string; name: string; note: string; open: boolean; date?: string; late?: boolean; sort: string; at: number; status: string; net?: bigint; task?: Task };
type Tab = "open" | "mine" | "closed";
type Props = {
  title?: string;
  runs: readonly RunListItem[];
  invoices: readonly Invoice[];
  /** Adds the amounts, for someone who can read them. */
  net?: { run: (id: Hex) => bigint | undefined; invoice: (handle: Hex) => bigint | undefined };
  /** What is left to pay from, so a payment that cannot go through asks for funds. */
  left?: { payroll?: bigint; invoices?: bigint };
  query?: string;
};

const FEW = 8;

/** Payrolls and invoices in one table: what is open, what waits for this person, and what is closed. */
export function Payables({ title = "Payables", runs, invoices, net, left, query = "" }: Props) {
  const { address } = useConnection();
  const { isOwner } = useCompanyRole(address);
  const paysInvoices = useInvoiceRole(address).isOwner;
  const { login } = useSignIn();
  const { company } = useCompany();
  const records = useRecords(true);
  const states = useRunStates(runs.map((run) => run.id));
  const book = useInvoiceBook(invoices);
  const nameOf = useNames();
  const { link } = useGo();
  const [picked, setPicked] = useState<Tab | null>(null);
  const [all, setAll] = useState(false);
  const role = company?.role === "OWNER" || company?.role === "APPROVER" || company?.role === "OPS_ADMIN" ? company.role : undefined;
  const isCompany = isOwner || paysInvoices || !!role;
  const knowsRuns = !hasServer || !!records.data, knowsInvoices = !hasServer || (!!company && !book.isLoading && !book.error);

  const rows: Row[] = [
    ...runs.flatMap((run, i): Row[] => {
      const state = states?.[i];
      if (!state) return [];
      const record = records.data?.get(run.id), pay = net?.run(run.id);
      const short = left?.payroll !== undefined && pay !== undefined && pay > left.payroll ? pay - left.payroll : undefined;
      const open = state.status === RUN.CREATED || state.status === RUN.CERTIFIED;
      return [{
        id: run.id, kind: "payroll", to: `/app/run/${run.id}${query}`, name: run.label, note: `${run.people} ${run.people === 1 ? "person" : "people"}`, open, sort: "0", at: Number(state.executedAt) || run.createdAt,
        date: state.executedAt ? fullDate(Number(state.executedAt)) : undefined, status: runStatus(state, approvalOf(record)), net: pay,
        task: (isCompany && knowsRuns && runTask(run, state, { isOwner, role, isMine: !!record && record.createdBy === login?.userId, approval: hasServer ? approvalOf(record) : "off", short })) || undefined,
      }];
    }),
    ...invoices.map((invoice): Row => {
      const record = book.recordOf(invoice.id), approval = !hasServer ? "off" as const : invoiceApproval(record), pay = net?.invoice(invoice.net), open = invoice.status === INVOICE.CREATED;
      const name = nameOf(invoice.vendor) ?? shorten(invoice.vendor);
      const item = { id: invoice.id, name: record?.invoiceNumber ? `${record.invoiceNumber}, ${name}` : name, status: invoice.status, due: record?.dueDate, net: pay, approval, isMine: book.isMine(invoice.id) };
      return {
        id: invoice.id, kind: "invoice", to: `/app/invoices/${invoice.id}${query}`, name, note: record?.invoiceNumber ?? "Invoice", open, sort: `1${record?.dueDate ?? "9"}`, at: Number(invoice.paidAt || invoice.createdAt),
        date: open ? record?.dueDate ? formatDay(record.dueDate) : undefined : invoice.paidAt ? fullDate(Number(invoice.paidAt)) : undefined, late: dueNote(record?.dueDate, invoice.status)?.tone === "red",
        status: invoiceStatus(invoice.status, approval === "none" && isCompany && knowsInvoices ? "draft" : approval), net: pay,
        task: isCompany && knowsInvoices ? invoiceTasks([item], { isOwner: paysInvoices, role, left: left?.invoices })[0] : undefined,
      };
    }),
  ];
  const open = rows.filter((row) => row.open).sort((a, b) => Number(!!b.task) - Number(!!a.task) || a.sort.localeCompare(b.sort) || a.at - b.at);
  const lists: Record<Tab, Row[]> = { open, mine: open.filter((row) => row.task), closed: rows.filter((row) => !row.open).sort((a, b) => b.at - a.at) };
  const tab = picked ?? (open.length || !lists.closed.length ? "open" : "closed");
  const tabs: [Tab, string][] = [["open", "Open"], ...(isCompany ? [["mine", "Needs you"] as [Tab, string]] : []), ["closed", "Closed"]];
  const shown = all ? lists[tab] : lists[tab].slice(0, FEW);
  const together = open.filter((row) => row.kind === "invoice" && row.task?.verb === "Pay").length;
  const loading = runs.length > 0 && !states;
  const empty = { open: rows.length ? "Everything is closed." : "Payrolls and invoices appear here once you create them.", mine: "Nothing waits for you.", closed: "Nothing is closed yet." };

  return (
    <Group title={title} action={
      <div className="tabs" role="group" aria-label={`Show ${title.toLowerCase()}`}>
        {tabs.map(([key, name]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setPicked(key); setAll(false); }}>{name}<span className="num">{lists[key].length}</span></button>)}
      </div>
    }>
      {shown.length === 0 ? <p className="py-5 text-muted" role="status">{loading ? "Reading the network" : empty[tab]}</p> : (
        <div className="ledger" data-net={net ? "" : undefined} data-act={lists[tab].some((row) => row.task) ? "" : undefined}>
          <div className="ledger-row ledger-head" aria-hidden="true"><span className="l-name">Payee</span><span className="l-date">{tab === "closed" ? "Paid" : "Due"}</span><span className="l-state">Status</span>{net && <span className="l-net">Net, cUSDC</span>}</div>
          <ul>
            {shown.map((row) => {
              const Icon = row.kind === "payroll" ? Users : FileText;
              return (
                <li key={row.id} data-run={row.id} className="ledger-row group">
                  <span data-part="block" className="l-icon"><Icon className="size-5" strokeWidth={1.75} aria-hidden="true" /></span>
                  <span className="l-name">
                    <Link to={row.to} onClick={link(row.to, "match")} className="l-link"><span data-part="title" className="block w-fit max-w-full truncate font-medium underline-offset-4 group-hover:underline">{row.name}</span></Link>
                    <span className="block truncate text-sm text-muted">{row.kind === "payroll" ? `Payroll, ${row.note}` : row.note}<span className="lg:hidden">{row.date && `, ${row.open ? "due " : ""}${row.date}`}</span></span>
                  </span>
                  <span className={`l-date num ${row.late ? "font-medium text-red" : ""}`}>{row.date ?? <span className="text-muted">–</span>}</span>
                  <span className="l-state"><Chip tone={row.late ? "red" : toneOf(row.status)}>{row.late ? "Overdue" : row.status}</Chip></span>
                  {net && <span data-part="net" className="l-net font-medium"><span className="sr-only">Net </span><Amount value={row.net} /></span>}
                  {row.task && <Link to={row.task.to} onClick={link(row.task.to, row.task.to === "/app/funds" ? "next" : "match")} aria-label={row.task.title} className="l-act">{row.task.verb}</Link>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {(lists[tab].length > shown.length || (together > 1 && tab !== "closed")) && (
        <div className="flex min-h-12 flex-wrap items-center gap-x-6 border-t border-line text-[0.9375rem]">
          {lists[tab].length > shown.length && <button type="button" onClick={() => setAll(true)} className={`h-11 ${linkLook}`}>Show all {lists[tab].length}</button>}
          {together > 1 && tab !== "closed" && <Link to="/app/invoices" onClick={link("/app/invoices", "next")} className={`inline-flex h-11 items-center ${linkLook}`}>Pay {together} invoices together</Link>}
        </div>
      )}
    </Group>
  );
}
