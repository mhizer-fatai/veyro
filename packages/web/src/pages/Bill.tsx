import { CalendarClock, Check, FileText, LockOpen, Percent, Send, Store, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { isHex, type Hex } from "viem";
import { useConnection } from "wagmi";
import { invoicePayAbi } from "../generated/abi";
import { CHAIN_ID } from "../lib/chain";
import { inks } from "../lib/dashboard";
import { useCompany, useConfirmInvoice, useGetPaid, useInvoiceBook, useNames, useSignIn } from "../lib/account";
import { dueNote, formatDay, INVOICE, invoiceReview, invoiceSteps } from "../lib/invoices";
import { checkMath, formatAmount, formatRate, shorten } from "../lib/payroll";
import { useAmounts, useFunds, useInvoice, useInvoiceOwner, useRunTxs, type Invoice as InvoiceData } from "../lib/runs";
import { useSession } from "../lib/session";
import { LEGACY_VAULT_WARNING, useSolvencyCertifier, useSolvencySupport } from "../lib/solvency";
import { explain, useAction, useSend } from "../lib/tx";
import { useVaults } from "../lib/vaults";
import { Back, dangerLook, Group, Line, Page, Problem, Title, Total, Wallet, WalletMark } from "../ui";
import { AccessNote, linkLook, ViewSwitch, type View } from "../ui/Access";
import { addFunds, NextStep, Proof, Steps, useReview, useJustPaid, type Step } from "../ui/NextStep";
import { useAsk } from "../ui/Ask";
import { MissingDetails } from "./NewBill";
import { fullDate, ReadError } from "./Runs";

export function Bill() {
  const { id = "" } = useParams();
  return isHex(id) && id.length === 66 ? <Loaded key={id} id={id} /> : <Missing />;
}

const Missing = () => (
  <Page head={<Title>Bill not found</Title>}>
    <p className="text-muted">This link does not match a bill on BNB testnet.</p>
    <Link to="/app" className={`mt-6 inline-block ${linkLook}`}>Open Veyro</Link>
  </Page>
);

/** The page stands right away with a locked amount, and fills in when the bill arrives. */
function Loaded({ id }: { id: Hex }) {
  const { invoice, missing, error, refetch } = useInvoice(id);
  const { address } = useConnection();
  const session = useSession();
  const { invoices: invoicePay } = useVaults();
  const owner = useInvoiceOwner();
  const isOwner = !!address && owner.data?.toLowerCase() === address.toLowerCase();
  const nameOf = useNames();
  const [params] = useSearchParams();
  const book = useInvoiceBook(invoice && isOwner ? [invoice] : []);
  const incoming = useGetPaid().data?.find((one) => one.onchainInvoiceId === id.toLowerCase());
  const isSupplier = !!invoice && !isOwner && invoice.vendor.toLowerCase() === address?.toLowerCase();
  const [view, setView] = useState<View>(params.get("view") === "private" ? "private" : "public");
  const open = view === "private" && session.unlocked;
  const amounts = useAmounts(invoice ? [invoice.amount, invoice.wht, invoice.net] : [], invoicePay, address, open);
  const justPaid = useJustPaid(invoice?.status, INVOICE.CREATED, INVOICE.PAID);
  const chainTxs = useRunTxs(id);
  const record = isSupplier ? incoming : book.recordOf(id);
  // Steps come from this vault's events; the saved record also remembers them for shared links.
  const txs = { ...chainTxs, ...(record?.txHashCreated ? { created: record.txHashCreated as Hex } : {}), ...(record?.txHashPaid ? { paid: record.txHashPaid as Hex } : {}), ...(record?.txHashCancelled ? { cancelled: record.txHashCancelled as Hex } : {}) };

  const back = isOwner ? <Back to="/app/bills">Bills</Back> : isSupplier ? <Back to="/app/get-paid">Get paid</Back> : null;
  if (missing) return <Missing />;
  if (error) return <Page head={<>{back}<Title>Bill</Title></>}><ReadError error={error} retry={refetch} /></Page>;

  const review = isSupplier ? "none" : invoiceReview(record);
  const status = invoice?.status ?? INVOICE.CREATED;
  const isOpen = status === INVOICE.CREATED;
  const amount = amounts.read(invoice?.amount), tax = amounts.read(invoice?.wht), net = amounts.read(invoice?.net);
  const adds = amount !== undefined && tax !== undefined && net !== undefined ? checkMath([{ gross: amount, tax, net, taxBps: invoice!.whtBps }]) === 1 : undefined;
  const privateTitle = record?.invoiceNumber ? `Bill ${record.invoiceNumber}` : invoice && !isSupplier ? `Bill from ${nameOf(invoice.vendor) ?? shorten(invoice.vendor)}` : "Bill";
  const title = view === "private" ? privateTitle : "Bill";
  const due = view === "private" ? dueNote(record?.dueDate, status) : null;

  return (
    <Page head={<>{back}<Title part="title">{title}</Title>{invoice ? <Steps steps={invoiceSteps(status, review)} /> : <p role="status" className="mt-2 text-sm text-muted">Reading this bill from BNB testnet</p>}</>} aside={
      <>
        <ViewSwitch view={view} setView={setView} name={isOwner ? "Business view" : isSupplier ? "Business partner view" : "Private view"} />
        <div className="mt-3"><Total name={isSupplier ? "You receive" : "Business partner receives"} value={net} ink={inks.bills} news={justPaid ? "Payment sent" : undefined} parts={[{ name: "Tax withheld", amount: tax, less: true, ink: "var(--color-gold)" }, { name: "Bill total", amount }]} /></div>
        <div className="mt-4 grid min-h-12 content-start gap-2 text-sm text-muted">
          {adds !== undefined && (adds ? <p className="flex items-start gap-2 font-medium text-ink"><Check className="size-5 shrink-0 text-green" aria-hidden="true" />The total equals the payment plus tax.</p> : <Problem>The figures do not add up.</Problem>)}
          <AccessNote view={view} checking={!invoice || owner.isLoading || amounts.readable.isLoading} amounts={amounts} connect="Connect the wallet this bill pays, or the one that pays it." stepUnlocks={isOwner && isOpen && review === "confirmed"} quiet={isOwner && isOpen}
            denied="Only the business that pays and the business partner can read them." />
        </div>
        {invoice && isOpen && isOwner && <Next id={id} invoice={invoice} title={title} book={book} showAmounts={view === "private"} showDetails={view === "private"} onUnlock={() => { setView("private"); void session.unlock(); }} />}
      </>
    }>
      {invoice && (
        <Group title="Details"><dl>
          {view === "private" && isSupplier && incoming && <Line icon={Store} name="Paid by">{incoming.buyerOrgName}</Line>}
          <Line icon={Store} name={isSupplier ? "Paid to" : "Business partner"}><span className="inline-flex items-center gap-2.5"><WalletMark address={invoice.vendor} className="size-7" /><span className="min-w-0">{view === "private" && nameOf(invoice.vendor) && <span className="block">{nameOf(invoice.vendor)}</span>}<span className={view === "private" && nameOf(invoice.vendor) ? "block text-sm font-normal text-muted" : ""}><Wallet address={invoice.vendor} /></span></span></span></Line>
          <Line icon={Percent} name="Withholding tax">{formatRate(invoice.whtBps)}</Line>
          {view === "private" && record?.dueDate && <Line icon={CalendarClock} name="Pay by">{formatDay(record.dueDate)}{due?.tone === "red" && <span className="text-red">, {due.text}</span>}</Line>}
          <Line icon={FileText} name="Created">{fullDate(Number(invoice.createdAt))}</Line>
          {status === INVOICE.PAID && <Line icon={Send} name="Payment sent">{fullDate(Number(invoice.paidAt))}</Line>}
        </dl></Group>
      )}
      <div className="mt-3 flex flex-wrap items-start justify-between gap-x-6 px-1"><Proof txs={txs} />{isOwner && invoice && isOpen && <Cancel id={id} />}</div>
    </Page>
  );
}

function Next({ id, invoice, title, book, showAmounts, showDetails, onUnlock }: { id: Hex; invoice: InvoiceData; title: string; book: ReturnType<typeof useInvoiceBook>; showAmounts: boolean; showDetails: boolean; onUnlock: () => void }) {
  const { address } = useConnection();
  const session = useSession();
  const { company } = useCompany();
  const { invoices: invoicePay } = useVaults();
  const { run, step, error, busy } = useAction();
  const write = useSend();
  const txs = useRunTxs(id);
  const record = book.recordOf(id);
  const { login } = useSignIn();
  const nameOf = useNames();
  const confirm = useConfirmInvoice();
  const review = useReview({
    thing: "bill", book: { ...book, review: invoiceReview(record) },
    add: { isPending: false, error: null, step: { note: "" } }, // the number is missing too, so a form asks for it below
    confirm: { ...confirm, go: () => confirm.mutate(record!.id) },
    summary: showDetails
      ? <p className="font-medium text-ink">{title}, {nameOf(invoice.vendor) ?? shorten(invoice.vendor)}, {record?.dueDate ? `pay by ${formatDay(record.dueDate)}, ` : ""}{formatRate(invoice.whtBps)} tax withheld.</p>
      : <p className="font-medium text-ink">Bill, {shorten(invoice.vendor)}, {formatRate(invoice.whtBps)} tax withheld.</p>,
  });
  const { support } = useSolvencySupport(invoicePay);
  const ask = useAsk();
  const ready = !review.step;
  const funds = useFunds(ready ? address : undefined, session.unlocked, "bills", ready ? [invoice.amount] : []);
  const { left, needed } = funds;
  if (showDetails && login && company && !record && !book.isLoading && !book.error) return <MissingDetails id={id} vendor={invoice.vendor} tx={txs.created} />;

  const certifySolvency = useSolvencyCertifier();
  const pay = () => run(async (s, confirm) => {
    const legacyConfirmed = support !== "legacy" || (await ask({ title: "Pay without the funds proof?", note: LEGACY_VAULT_WARNING, yes: "I checked the funds, pay", no: "Back", danger: true }));
    if (!legacyConfirmed) throw new Error("Nothing was sent.");
    // The contract only pays with a passing solvency certificate that has
    // reserved this bill's gross amount, so a short vault cannot mark it paid.
    await certifySolvency(invoicePay!, invoicePayAbi, id, invoice, s, confirm, "The money for bills does not cover this bill, including tax and money reserved for other bills. Add funds, then pay again.", legacyConfirmed);
    s("Confirm in your wallet");
    return write({ address: invoicePay!, abi: invoicePayAbi, chainId: CHAIN_ID, functionName: "payInvoice", args: [id] });
  });
  const payStep = (): Step => {
    if (!session.unlocked) return { title: session.isUnlocking ? "Sign in your wallet" : "Unlock to pay", icon: <LockOpen aria-hidden="true" />, note: "Before paying, the contract proves the money for bills covers this one and reserves it. If it is short, payment is blocked.", go: onUnlock, wait: session.isUnlocking };
    if (funds.error) return { title: "Try again", note: "Could not check the money for bills. Nothing was sent.", go: funds.refetch };
    if (left === undefined || needed === undefined) return { title: "Checking funds", note: "Adding up the money for bills.", wait: true };
    const sums = showAmounts ? `You have ${formatAmount(left)} for bills. This one needs ${formatAmount(needed)} gross, including tax to reserve.` : "";
    if (left >= needed) return { title: "Pay bill", icon: <Send aria-hidden="true" />, note: support === "legacy" ? `${sums} ${LEGACY_VAULT_WARNING}` : `${sums || "There is enough money for this bill."} The contract proves it and reserves the money; the tax stays reserved too.`, go: pay };
    const lead = showAmounts ? `Short by ${formatAmount(needed - left)} cUSDC` : "Not enough money for this bill";
    if (funds.hiddenDeposits === 0) return { lead, note: `${sums} Add funds before you pay.`, link: addFunds("bills") };
    return { lead, title: "Pay bill", note: support === "legacy" ? `${sums} Another wallet also added funds that you cannot read. ${LEGACY_VAULT_WARNING}` : `${sums} Another wallet also added funds that you cannot read. The contract's funds proof decides: if the money is still short, payment is blocked.`, go: pay, link: addFunds("bills") };
  };
  const next = review.step ?? payStep();
  const problem = error ?? (review.problem ? explain(review.problem) : null) ?? (ready && session.error ? explain(session.error) : null) ?? (ready && session.unlocked && funds.error ? explain(funds.error) : null);
  return <NextStep next={next} step={step} busy={busy} problem={problem} />;
}

function Cancel({ id }: { id: Hex }) {
  const { run, step, error, busy } = useAction();
  const write = useSend();
  const { invoices: invoicePay } = useVaults();
  const ask = useAsk();
  const cancel = async () => await ask({ title: "Cancel this bill?", note: "You cannot undo this. You can create a new one.", yes: "Cancel bill", no: "Keep it", danger: true }) && run((s) => { s("Confirm in your wallet"); return write({ address: invoicePay!, abi: invoicePayAbi, chainId: CHAIN_ID, functionName: "cancelInvoice", args: [id] }); });
  return <div><button type="button" className={dangerLook} onClick={cancel} disabled={busy}><Trash2 aria-hidden="true" />{step ?? "Cancel bill"}</button>{error && <Problem>{error}</Problem>}</div>;
}
