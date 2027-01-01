import { ChevronRight, LockOpen, Plus, Send } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { Hex } from "viem";
import { useConnection } from "wagmi";
import { invoicePayAbi } from "../generated/abi";
import { CHAIN_ID } from "../lib/chain";
import { useInvoiceBook, useNames } from "../lib/account";
import { against, inks } from "../lib/dashboard";
import { batchSelection, dueNote, INVOICE, invoiceReview, invoiceStatus, MAX_BATCH, toggleBatchSelection, type IncomingRecord, type InvoiceRecord } from "../lib/invoices";
import { formatAmount, shorten, toneOf, type Review } from "../lib/payroll";
import { useAmounts, useFunds, useInvoices, type Invoice } from "../lib/runs";
import { useSession } from "../lib/session";
import { LEGACY_VAULT_WARNING, useSolvencyCertifier, useSolvencySupport } from "../lib/solvency";
import { useAction, useSend } from "../lib/tx";
import { useVaults } from "../lib/vaults";
import { Amount, Button, buttonLook, Chip, Group, Page, Problem, Title, Total, WalletMark } from "../ui";
import { linkLook, LockHead } from "../ui/Access";
import { useAsk } from "../ui/Ask";
import { useGo } from "../ui/motion";
import { fullDate, ReadError } from "./Runs";

export function NewBillLink({ kind = "primary" }: { kind?: "primary" | "quiet" }) {
  const { link } = useGo();
  return <Link to="/app/bills/new" onClick={link("/app/bills/new", "match")} className={buttonLook(kind)}><Plus aria-hidden="true" />New bill</Link>;
}

type ListProps = {
  title: ReactNode; invoices: readonly Invoice[]; query?: string; action?: ReactNode; footer?: ReactNode;
  /** Where each row opens. Defaults to the bill page on this business's bills vault. */
  href?: (invoice: Invoice) => string;
  /** Bills that pay the reader: who pays them stands under the number. */
  incoming?: ReadonlyMap<Hex, IncomingRecord>;
  recordOf?: (id: Hex) => InvoiceRecord | undefined;
  reviewOf?: (id: Hex) => Review;
  /** Adds the money column. */
  net?: (handle: Hex) => bigint | undefined;
  /** Boxes to tick, for paying several together. */
  picked?: ReadonlySet<Hex>; pick?: (id: Hex) => void; pickLimit?: number;
};

/** Bills in one group. A business sees the business partner's name and the number. A business partner sees the number and who pays. */
export function InvoiceList({ title, invoices, action, footer, recordOf, reviewOf, net, query = net ? "?view=private" : "", href, picked, pick, pickLimit, incoming }: ListProps) {
  const nameOf = useNames();
  const { link } = useGo();
  const cols = { "--cols": `10.5rem ${net ? "6.5rem" : "1.25rem"}` } as CSSProperties;
  return (
    <Group title={title} action={action}>
      <div className="cols cols-head" style={cols} aria-hidden="true"><span className={pick ? "pl-9" : ""}>{incoming ? "Bill" : "Business partner"}</span><span>Status</span>{net && <span className="text-right">Net, cUSDC</span>}</div>
      <ul>
        {invoices.map((invoice) => {
          const from = incoming?.get(invoice.id), record = from ?? recordOf?.(invoice.id), to = href ? href(invoice) : `/app/bills/${invoice.id}${query}`;
          const status = from && invoice.status === INVOICE.CREATED ? "Awaiting payment" : invoiceStatus(invoice.status, reviewOf?.(invoice.id)), due = dueNote(record?.dueDate, invoice.status);
          const name = from ? from.invoiceNumber : nameOf(invoice.vendor) ?? shorten(invoice.vendor);
          const note = [from ? `From ${from.buyerOrgName}` : record?.invoiceNumber, due ? null : fullDate(Number(invoice.paidAt || invoice.createdAt))].filter(Boolean).join(", ");
          const late = due?.tone === "red";
          const state = <Chip tone={toneOf(status)}>{status}</Chip>;
          return (
            <li key={invoice.id} data-run={invoice.id} className="flex items-center border-t border-line first:border-0">
              {pick && <label className="-ml-3 grid size-11 shrink-0 cursor-pointer place-items-center"><input type="checkbox" className="size-4.5 accent-brand" checked={picked!.has(invoice.id)} disabled={!picked!.has(invoice.id) && pickLimit !== undefined && picked!.size >= pickLimit} onChange={() => pick(invoice.id)} aria-label={`Pay ${name}${record ? `, ${record.invoiceNumber}` : ""}`} /></label>}
              <Link to={to} onClick={link(to, "match")} className="cols group min-h-18 min-w-0 flex-1 py-3" style={cols}>
                <span data-part="block" className="overflow-hidden rounded-full"><WalletMark address={invoice.vendor} /></span>
                <span className="min-w-0">
                  <span data-part="title" className="block w-fit max-w-full truncate font-medium underline-offset-4 group-hover:underline">{name}</span>
                  <span className="block text-sm wrap-anywhere text-muted">{note}{due && <>{note && ", "}<span className={late ? "font-medium text-red" : ""}>{note ? due.text.replace(/^D/, "d") : due.text}</span></>}</span>
                  <span className="mt-1.5 block sm:hidden">{state}</span>
                </span>
                <span className="hidden sm:block">{state}</span>
                {net ? <span data-part="net" className="text-right font-medium"><span className="sr-only">Net </span><Amount value={net(invoice.net)} /></span> : <ChevronRight className="size-5 text-muted" aria-hidden="true" />}
              </Link>
            </li>
          );
        })}
      </ul>
      {footer}
    </Group>
  );
}

/** Every bill, with what can be paid now on top. */
export function Bills() {
  const { address } = useConnection();
  const session = useSession();
  const { invoices: invoicePay } = useVaults();
  const data = useInvoices();
  const { invoices } = data;
  const book = useInvoiceBook(invoices);
  const amounts = useAmounts(invoices.flatMap((invoice) => [invoice.amount, invoice.net]), invoicePay, address, session.unlocked);
  const funds = useFunds(address, session.unlocked, "bills");
  const query = `?view=private${invoicePay ? `&bills=${invoicePay}` : ""}`;
  if (data.error) return <Page head={<Title>Bills</Title>}><ReadError error={data.error} retry={data.refetch} /></Page>;
  if (data.isPending) return <Page head={<Title>Bills</Title>}><p className="text-muted" role="status">Reading bills from BNB testnet</p></Page>;
  // A bill the records missed cannot be paid either, so it waits with the ones to confirm.
  const reviewOf = (id: Hex): Review => { const review = invoiceReview(book.recordOf(id)); return review === "none" && !book.isLoading ? "draft" : review; };
  const byDue = (a: Invoice, b: Invoice) => (book.recordOf(a.id)?.dueDate ?? "9").localeCompare(book.recordOf(b.id)?.dueDate ?? "9");
  const open = invoices.filter((invoice) => invoice.status === INVOICE.CREATED).sort(byDue);
  const list = { recordOf: book.recordOf, reviewOf, net: amounts.read, gross: amounts.read, query };
  const ready = open.filter((one) => reviewOf(one.id) === "confirmed"), waiting = open.filter((one) => reviewOf(one.id) !== "confirmed"), closed = invoices.filter((one) => one.status !== INVOICE.CREATED);
  const problem = book.error ?? amounts.error ?? funds.error;
  return (
    <Page head={<LockHead title="Bills" action={<NewBillLink />} />}>
      <div className="dash">
        <Money funds={funds} owed={amounts.sum(open.map((invoice) => invoice.amount))} />
        {problem && <ReadError error={problem} retry={() => { book.refetch(); amounts.refetch(); funds.refetch(); }} />}
        {invoices.length === 0 && <Group title="No bills yet"><p className="py-5 text-muted">Add a business partner, then create the bill they sent you. The amount is encrypted on your device.</p></Group>}
        {ready.length > 0 && <Payable invoices={ready} list={list} left={funds.left} hidden={funds.hiddenDeposits} />}
        {waiting.length > 0 && <InvoiceList title="Awaiting confirmation" invoices={waiting} {...list} />}
        {closed.length > 0 && <Closed invoices={closed} list={list} />}
      </div>
    </Page>
  );
}

function Money({ funds, owed }: { funds: ReturnType<typeof useFunds>; owed?: bigint }) {
  const { link } = useGo();
  const to = "/app/funds?for=bills", { covered, free, short } = against(funds.left, owed);
  return (
    <div data-card="/app/funds">
      <Total name="Left for bills" value={funds.left} parts={[{ name: "Bills to pay", ink: inks.bills, amount: owed, size: covered }, { name: "Left after", ink: "var(--color-green)", amount: free }, ...(short ? [{ name: "Short by", amount: short, alert: true }] : [])]}
        action={<Link to={to} onClick={link(to, "match")} className={buttonLook("quiet")}><Plus aria-hidden="true" />Add funds</Link>} />
      {funds.hiddenDeposits > 0 && <p className="mt-3 text-sm text-muted">{funds.hiddenDeposits} {funds.hiddenDeposits === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
    </div>
  );
}

/** Confirmed bills. The owner ticks the ones to pay and sends them in one transaction. */
function Payable({ invoices, list, left, hidden }: { invoices: Invoice[]; list: Pick<ListProps, "recordOf" | "reviewOf" | "net" | "query"> & { gross: (handle: Hex) => bigint | undefined }; left?: bigint; hidden: number }) {
  const session = useSession();
  const { invoices: invoicePay } = useVaults();
  const { run, step, error, busy } = useAction();
  const write = useSend();
  const [selected, setSelected] = useState<ReadonlySet<Hex> | null>(null);
  const ids = invoices.map((invoice) => invoice.id);
  const picked = batchSelection(ids, selected, MAX_BATCH);
  const pick = (id: Hex) => setSelected(toggleBatchSelection(ids, selected, id, MAX_BATCH));
  const chosen = invoices.filter(({ id }) => picked.has(id));
  const total = chosen.reduce<bigint | undefined>((sum, { amount }) => { const value = list.gross(amount); return sum === undefined || value === undefined ? undefined : sum + value; }, 0n);
  const short = left !== undefined && total !== undefined && total > left ? total - left : 0n;
  const certifySolvency = useSolvencyCertifier();
  const { support } = useSolvencySupport(invoicePay);
  const ask = useAsk();
  const pay = () => {
    void run(async (s, confirm) => {
      const legacyConfirmed = support !== "legacy" || (await ask({ title: "Pay without the funds proof?", note: LEGACY_VAULT_WARNING, yes: "I checked the funds, pay", no: "Back", danger: true }));
      if (!legacyConfirmed) throw new Error("Nothing was sent.");
      // Each bill reserves its gross amount via its solvency certificate, so
      // the batch total is reserved before the batch payment can settle.
      for (const invoice of chosen) {
        await certifySolvency(invoicePay!, invoicePayAbi, invoice.id, invoice, s, confirm, "The money for bills does not cover every bill you picked, including tax and reservations. Add funds or pick fewer bills, then pay again.", legacyConfirmed);
      }
      s("Confirm in your wallet");
      return write({ address: invoicePay!, abi: invoicePayAbi, chainId: CHAIN_ID, functionName: "payInvoiceBatch", args: [chosen.map(({ id }) => id)] });
    });
  };
  const blocked = short > 0n && hidden === 0; // known-short with no unread deposits: add funds first
  return (
    <InvoiceList title="Ready to pay" invoices={invoices} {...list} picked={picked} pick={pick} pickLimit={MAX_BATCH} footer={
      <div className="border-t border-line py-4">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          <p className="min-w-0 text-sm text-muted">{!session.unlocked ? "Unlock first, so Veyro can check that the money is there."
            : chosen.length === 0 ? "Tick what you want to pay."
            : total === undefined || left === undefined ? <span role="status">Adding up what you picked</span>
            : short ? <span className="font-medium text-red">Short by {formatAmount(short)} cUSDC</span>
            : <>Total <span className="num font-medium text-ink">{formatAmount(total)}</span> cUSDC gross, including tax to reserve, in one transaction</>}</p>
          {session.unlocked ? <Button onClick={pay} disabled={busy || chosen.length === 0 || total === undefined || left === undefined || blocked}>{!busy && <Send aria-hidden="true" />}{step ?? (chosen.length === 1 ? "Pay 1 bill" : `Pay ${chosen.length} bills`)}</Button>
            : <Button className="max-sm:w-full" onClick={session.unlock} disabled={session.isUnlocking}><LockOpen aria-hidden="true" />Unlock to pay</Button>}
        </div>
        {invoices.length > MAX_BATCH && <p className="mt-3 text-sm text-muted">One transaction pays up to {MAX_BATCH} bills.</p>}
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
