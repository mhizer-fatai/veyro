import { ChevronRight, FileText, LockOpen, Plus, Send } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { Hex } from "viem";
import { useConnection } from "wagmi";
import { invoicePayAbi } from "../generated/abi";
import { hasServer } from "../lib/api";
import { CHAIN_ID, INVOICES } from "../lib/chain";
import { useCompany, useInvoiceBook, useMyInvoiceRecords, useNames } from "../lib/company";
import { dueNote, INVOICE, invoiceApproval, invoiceStatus, MAX_BATCH, type InvoiceRecord } from "../lib/invoices";
import { formatAmount, shorten, toneOf, type Approval } from "../lib/payroll";
import { useAmounts, useFunds, useInvoiceRole, useInvoices, type Invoice } from "../lib/runs";
import { useSession } from "../lib/session";
import { useAction, useSend } from "../lib/tx";
import { Amount, Button, buttonLook, Chip, Group, Page, Problem, Statement, Title, WalletMark } from "../ui";
import { linkLook, LockHead } from "../ui/Access";
import { useGo } from "../ui/motion";
import { Empty, fullDate, ReadError } from "./Runs";

export function NewInvoiceLink({ kind = "primary" }: { kind?: "primary" | "quiet" }) {
  const { link } = useGo();
  return <Link to="/app/invoices/new" onClick={link("/app/invoices/new", "match")} className={buttonLook(kind)}><Plus aria-hidden="true" />New invoice</Link>;
}

type ListProps = {
  title: ReactNode; invoices: readonly Invoice[]; query?: string; action?: ReactNode; footer?: ReactNode;
  /** The reader sent these invoices, so the number leads, not their own name. */
  own?: boolean;
  recordOf?: (id: Hex) => InvoiceRecord | undefined;
  approvalOf?: (id: Hex) => Approval | "off";
  /** Adds the money column. */
  net?: (handle: Hex) => bigint | undefined;
  /** Boxes to tick, for paying several together. */
  picked?: ReadonlySet<Hex>; pick?: (id: Hex) => void;
};

/** Invoices in one group. The company sees the vendor's name and the number. Everyone else sees the wallet. */
export function InvoiceList({ title, invoices, action, footer, recordOf, approvalOf, net, query = net ? "?view=private" : "", picked, pick, own }: ListProps) {
  const nameOf = useNames();
  const { link } = useGo();
  const cols = { "--cols": `10.5rem ${net ? "6.5rem" : "1.25rem"}` } as CSSProperties;
  return (
    <Group title={title} action={action}>
      <div className="cols cols-head" style={cols} aria-hidden="true"><span className={pick ? "pl-9" : ""}>{own ? "Invoice" : "Vendor"}</span><span>Status</span>{net && <span className="text-right">Net, cUSDC</span>}</div>
      <ul>
        {invoices.map((invoice) => {
          const record = recordOf?.(invoice.id), to = `/app/invoices/${invoice.id}${query}`;
          const status = invoiceStatus(invoice.status, approvalOf?.(invoice.id)), due = dueNote(record?.dueDate, invoice.status);
          const name = own ? record?.invoiceNumber ?? "Invoice" : nameOf(invoice.vendor) ?? shorten(invoice.vendor);
          const note = [own ? null : record?.invoiceNumber, due ? null : fullDate(Number(invoice.paidAt || invoice.createdAt))].filter(Boolean).join(", ");
          const late = due?.tone === "red";
          const state = <Chip tone={toneOf(status)}>{status}</Chip>;
          return (
            <li key={invoice.id} data-run={invoice.id} className="flex items-center border-t border-line first:border-0">
              {pick && <label className="-ml-3 grid size-11 shrink-0 cursor-pointer place-items-center"><input type="checkbox" className="size-4.5 accent-brand" checked={picked!.has(invoice.id)} onChange={() => pick(invoice.id)} aria-label={`Pay ${name}${record ? `, ${record.invoiceNumber}` : ""}`} /></label>}
              <Link to={to} onClick={link(to, "match")} className="cols group min-h-18 min-w-0 flex-1 py-3" style={cols}>
                <span data-part="block" className="overflow-hidden rounded-full"><WalletMark address={invoice.vendor} /></span>
                <span className="min-w-0">
                  <span data-part="title" className="block w-fit max-w-full truncate font-medium underline-offset-4 group-hover:underline">{name}</span>
                  <span className="block truncate text-sm text-muted">{note}{due && <>{note && ", "}<span className={late ? "font-medium text-red" : ""}>{note ? due.text.replace(/^D/, "d") : due.text}</span></>}</span>
                  <span className="mt-1.5 block sm:hidden">{state}</span>
                </span>
                <span className="hidden sm:block">{state}</span>
                {net ? <span data-part="net" className="text-right font-medium"><span className="sr-only">Vendor receives </span><Amount value={net(invoice.net)} /></span> : <ChevronRight className="size-5 text-muted" aria-hidden="true" />}
              </Link>
            </li>
          );
        })}
      </ul>
      {footer}
    </Group>
  );
}

export function Invoices() {
  const { address } = useConnection();
  const role = useInvoiceRole(address);
  const { company, isLoading } = useCompany();
  const data = useInvoices();
  if (data.error) return <Page head={<Title>Invoices</Title>}><ReadError error={data.error} retry={data.refetch} /></Page>;
  if (data.isPending || role.isLoading || (isLoading && !role.isOwner)) return <Page head={<Title>Invoices</Title>}><p className="text-muted" role="status">Reading invoices from BNB testnet</p></Page>;
  return role.isOwner || company ? <CompanyInvoices invoices={data.invoices} isOwner={role.isOwner} canCreate={role.canCreate} /> : <OtherInvoices invoices={data.invoices} canCreate={role.canCreate} />;
}

function CompanyInvoices({ invoices, isOwner, canCreate }: { invoices: readonly Invoice[]; isOwner: boolean; canCreate: boolean }) {
  const { address } = useConnection();
  const session = useSession();
  const book = useInvoiceBook(invoices);
  const amounts = useAmounts(isOwner ? invoices.map((invoice) => invoice.net) : [], INVOICES, address, session.unlocked);
  const funds = useFunds(isOwner ? address : undefined, session.unlocked, "invoices");
  const approvalOf = (id: Hex) => { if (!hasServer) return "off" as const; const approval = invoiceApproval(book.recordOf(id)); return approval === "none" && !book.isLoading ? "draft" : approval; };
  const byDue = (a: Invoice, b: Invoice) => (book.recordOf(a.id)?.dueDate ?? "9").localeCompare(book.recordOf(b.id)?.dueDate ?? "9");
  const open = invoices.filter((invoice) => invoice.status === INVOICE.CREATED).sort(byDue);
  const isReady = (invoice: Invoice) => ["approved", "off"].includes(approvalOf(invoice.id));
  const list = { recordOf: book.recordOf, approvalOf, net: isOwner ? amounts.read : undefined };
  const ready = open.filter(isReady), waiting = open.filter((invoice) => !isReady(invoice)), closed = invoices.filter((invoice) => invoice.status !== INVOICE.CREATED);
  const head = <LockHead title="Invoices" canUnlock={isOwner} action={canCreate && <NewInvoiceLink />} />;
  const problem = book.error ?? amounts.error ?? funds.error;

  return (
    <Page head={head} aside={isOwner && <Money funds={funds} />}>
      <div className="grid gap-4">
        {problem && <ReadError error={problem} retry={() => { book.refetch(); amounts.refetch(); funds.refetch(); }} />}
        {invoices.length === 0 && <Group title="No invoices yet"><p className="py-5 text-muted">Add a vendor, then create the invoice they sent you. The amount is encrypted on your device.</p></Group>}
        {ready.length > 0 && (isOwner ? <Payable invoices={ready} list={list} left={funds.left} hidden={funds.hiddenDeposits} /> : <InvoiceList title="Ready to pay" invoices={ready} {...list} />)}
        {waiting.length > 0 && <InvoiceList title="Waiting" invoices={waiting} {...list} />}
        {closed.length > 0 && <Closed invoices={closed} list={list} />}
      </div>
    </Page>
  );
}

function Money({ funds }: { funds: ReturnType<typeof useFunds> }) {
  const { link } = useGo();
  const to = "/app/funds?for=invoices";
  return (
    <div data-card="/app/funds">
      <Statement total="Left for invoices" value={funds.left} facts={[{ name: "Paid to vendors", value: <Amount value={funds.spent} /> }]} action={<Link to={to} onClick={link(to, "match")} className={`${buttonLook("quiet")} mt-3`}><Plus aria-hidden="true" />Add funds</Link>} />
      {funds.hiddenDeposits > 0 && <p className="mt-3 text-sm text-muted">{funds.hiddenDeposits} {funds.hiddenDeposits === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
    </div>
  );
}

/** Approved invoices. The owner ticks the ones to pay and sends them in one transaction. */
function Payable({ invoices, list, left, hidden }: { invoices: Invoice[]; list: Pick<ListProps, "recordOf" | "approvalOf" | "net">; left?: bigint; hidden: number }) {
  const session = useSession();
  const { run, step, error, busy } = useAction();
  const write = useSend();
  const [skipped, setSkipped] = useState<ReadonlySet<Hex>>(new Set());
  const picked = new Set(invoices.filter(({ id }) => !skipped.has(id)).slice(0, MAX_BATCH).map(({ id }) => id));
  const pick = (id: Hex) => {
    const next = new Set(invoices.map((invoice) => invoice.id).filter((one) => (one === id ? picked.has(id) : !picked.has(one))));
    setSkipped(next);
  };
  const chosen = invoices.filter(({ id }) => picked.has(id));
  const total = chosen.reduce<bigint | undefined>((sum, { net }) => { const value = list.net!(net); return sum === undefined || value === undefined ? undefined : sum + value; }, 0n);
  const short = left !== undefined && total !== undefined && total > left ? total - left : 0n;
  const pay = () => {
    if (short && !window.confirm("Pay without a full funds check? If invoice money is short, some vendors receive nothing.")) return;
    void run((s) => { s("Confirm in your wallet"); return write({ address: INVOICES, abi: invoicePayAbi, chainId: CHAIN_ID, functionName: "payInvoiceBatch", args: [chosen.map(({ id }) => id)] }); });
  };
  // The token pays zero without an error when the money is short, so the total has to be known first.
  const blocked = short > 0n && hidden === 0;
  return (
    <InvoiceList title="Ready to pay" invoices={invoices} {...list} picked={picked} pick={pick} footer={
      <div className="border-t border-line py-4">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          <p className="min-w-0 text-sm text-muted">{!session.unlocked ? "Unlock first, so Veyro can check that the money is there."
            : chosen.length === 0 ? "Tick what you want to pay."
            : total === undefined || left === undefined ? <span role="status">Adding up what you picked</span>
            : short ? <span className="font-medium text-red">Short by {formatAmount(short)} cUSDC</span>
            : <>Total <span className="num font-medium text-ink">{formatAmount(total)}</span> cUSDC, in one transaction</>}</p>
          {session.unlocked ? <Button onClick={pay} disabled={busy || chosen.length === 0 || total === undefined || left === undefined || blocked}>{!busy && <Send aria-hidden="true" />}{step ?? (chosen.length === 1 ? "Pay 1 invoice" : `Pay ${chosen.length} invoices`)}</Button>
            : <Button className="max-sm:w-full" onClick={session.unlock} disabled={session.isUnlocking}><LockOpen aria-hidden="true" />Unlock to pay</Button>}
        </div>
        {invoices.length > MAX_BATCH && <p className="mt-3 text-sm text-muted">One transaction pays up to {MAX_BATCH} invoices.</p>}
        {error && <div className="mt-3"><Problem>{error}</Problem></div>}
      </div>
    } />
  );
}

const FEW = 8;
function Closed({ invoices, list }: { invoices: readonly Invoice[]; list: Partial<ListProps> }) {
  const [all, setAll] = useState(false);
  return <InvoiceList title="Closed" invoices={all ? invoices : invoices.slice(0, FEW)} {...list} footer={!all && invoices.length > FEW && <button type="button" onClick={() => setAll(true)} className={`h-13 w-full border-t border-line text-left ${linkLook}`}>Show all {invoices.length}</button>} />;
}

/** A vendor sees the invoices they get paid for, an auditor or a lender what was shared with them, and anyone else what the chain shows to all. */
function OtherInvoices({ invoices, canCreate }: { invoices: readonly Invoice[]; canCreate: boolean }) {
  const { address } = useConnection();
  const session = useSession();
  const amounts = useAmounts(invoices.map((invoice) => invoice.net), INVOICES, address, session.unlocked);
  const { data: records } = useMyInvoiceRecords();
  const isVendor = (invoice: Invoice) => invoice.vendor.toLowerCase() === address?.toLowerCase();
  const mine = invoices.filter(isVendor), shared = invoices.filter((invoice) => !isVendor(invoice) && amounts.readable.handles.includes(invoice.net));
  const recordOf = (id: Hex) => records?.get(id.toLowerCase() as Hex);
  const private_ = mine.length + shared.length > 0;
  const head = <LockHead title="Invoices" canUnlock={private_} action={canCreate && <NewInvoiceLink />} />;
  if (address && amounts.readable.error) return <Page head={head}><ReadError error={amounts.readable.error} retry={amounts.refetch} /></Page>;
  if (address && amounts.readable.isLoading) return <Page head={head}><p className="text-muted" role="status">Looking for your invoices</p></Page>;
  if (invoices.length === 0) return <Page head={head}><Empty title="No invoice has been created yet">Invoices appear here once the company creates one. Anyone can see that it exists. Only the company and the vendor can read the amount.</Empty></Page>;
  return (
    <Page head={head}>
      <div className="grid gap-4">
        {amounts.clear.error && session.unlocked && <ReadError error={amounts.clear.error} retry={amounts.refetch} />}
        {mine.length > 0 && <InvoiceList title="Your invoices" own invoices={mine} query="?view=private" recordOf={recordOf} net={amounts.read} />}
        {shared.length > 0 && <InvoiceList title="Shared with you" invoices={shared} query="?view=private" net={amounts.read} />}
        {!private_ && <InvoiceList title={<span className="inline-flex items-center gap-2"><FileText className="size-5 text-muted" aria-hidden="true" />All invoices</span>} invoices={invoices} />}
      </div>
    </Page>
  );
}
