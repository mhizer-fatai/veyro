import { CalendarClock, Check, FileText, LockOpen, Percent, Send, Share2, Store, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { isHex, type Hex } from "viem";
import { useConnection } from "wagmi";
import { invoicePayAbi } from "../generated/abi";
import { hasServer } from "../lib/api";
import { CHAIN_ID, INVOICES } from "../lib/chain";
import { useAskInvoiceApproval, useCompany, useDecideInvoice, useInvoiceBook, useMyInvoiceRecords, useNames } from "../lib/company";
import { dueNote, formatDay, INVOICE, invoiceApproval, invoiceSteps, type InvoiceRecord } from "../lib/invoices";
import { checkMath, formatAmount, formatRate, parseWallet, shorten } from "../lib/payroll";
import { useAmounts, useFunds, useInvoice, useInvoiceRole, useRunTxs, useShares, type Invoice as InvoiceData } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain, useAction, useSend } from "../lib/tx";
import { Amount, Back, Box, Button, dangerLook, field, FieldError, Group, Line, Page, Problem, Statement, Title, Wallet, WalletMark } from "../ui";
import { AccessNote, linkLook, ViewSwitch, type View } from "../ui/Access";
import { addFunds, NextStep, Proof, Steps, useApproval, useJustPaid, type Step } from "../ui/NextStep";
import { MissingDetails } from "./NewInvoice";
import { walletProblem } from "./People";
import { fullDate, ReadError } from "./Runs";

const call = { address: INVOICES, abi: invoicePayAbi, chainId: CHAIN_ID } as const;

export function Invoice() {
  const { id = "" } = useParams();
  return isHex(id) && id.length === 66 ? <Loaded key={id} id={id} /> : <Missing />;
}

const Missing = () => (
  <Page head={<Title>Invoice not found</Title>}>
    <p className="text-muted">This link does not match an invoice on BNB testnet.</p>
    <Link to="/app/invoices" className={`mt-6 inline-block ${linkLook}`}>Open invoices</Link>
  </Page>
);

/** The page stands right away with a locked amount, and fills in when the invoice arrives. */
function Loaded({ id }: { id: Hex }) {
  const { invoice, missing, error, refetch } = useInvoice(id);
  const { address } = useConnection();
  const session = useSession();
  const role = useInvoiceRole(address);
  const { company } = useCompany();
  const nameOf = useNames();
  const [params] = useSearchParams();
  const book = useInvoiceBook(invoice ? [invoice] : []);
  const { data: mine } = useMyInvoiceRecords();
  const isVendor = !!invoice && invoice.vendor.toLowerCase() === address?.toLowerCase();
  const inCompany = role.isOwner || !!company;
  const [view, setView] = useState<View>(params.get("view") === "private" ? "private" : "public");
  const open = view === "private" && session.unlocked;
  const amounts = useAmounts(invoice ? [invoice.amount, invoice.wht, invoice.net] : [], INVOICES, address, open);
  const justPaid = useJustPaid(invoice?.status, INVOICE.CREATED, INVOICE.PAID);
  const txs = useRunTxs(id);

  const back = <Back to="/app/invoices">Invoices</Back>;
  if (missing) return <Missing />;
  if (error) return <Page head={<>{back}<Title>Invoice</Title></>}><ReadError error={error} retry={refetch} /></Page>;

  const record = book.recordOf(id) ?? (isVendor ? mine?.get(id.toLowerCase() as Hex) : undefined);
  const approval = company ? invoiceApproval(book.recordOf(id)) : "none";
  const status = invoice?.status ?? INVOICE.CREATED;
  const isOpen = status === INVOICE.CREATED;
  const amount = amounts.read(invoice?.amount), tax = amounts.read(invoice?.wht), net = amounts.read(invoice?.net);
  const adds = amount !== undefined && tax !== undefined && net !== undefined ? checkMath([{ gross: amount, tax, net, taxBps: invoice!.whtBps }]) === 1 : undefined;
  const vendorName = invoice && (isVendor ? "your wallet" : nameOf(invoice.vendor) ?? shorten(invoice.vendor));
  const title = record?.invoiceNumber ? `Invoice ${record.invoiceNumber}` : invoice ? `Invoice from ${vendorName}` : "Invoice";
  const due = dueNote(record?.dueDate, status);

  return (
    <Page head={<>{back}<Title part="title">{title}</Title>{invoice ? <Steps steps={invoiceSteps(status, approval)} /> : <p role="status" className="mt-2 text-sm text-muted">Reading this invoice from BNB testnet</p>}</>} aside={
      <>
        <ViewSwitch view={view} setView={setView} name={inCompany ? "Company view" : isVendor ? "Vendor view" : amounts.readable.handles.length > 0 ? "Shared with you" : "Private view"} />
        <div className="mt-3"><Statement total="Vendor receives" value={net} news={justPaid ? "Payment sent" : undefined} facts={[{ name: "Invoice total", value: <Amount value={amount} /> }, { name: "Tax withheld", value: <>{!!tax && "− "}<Amount value={tax} /></> }]} /></div>
        <div className="mt-4 grid min-h-12 content-start gap-2 text-sm text-muted">
          {adds !== undefined && (adds ? <p className="flex items-start gap-2 font-medium text-ink"><Check className="size-5 shrink-0 text-green" aria-hidden="true" />The total equals the payment plus tax.</p> : <Problem>The figures do not add up.</Problem>)}
          <AccessNote view={view} checking={!invoice || role.isLoading || amounts.readable.isLoading} amounts={amounts} connect="Connect the wallet this invoice pays, or the company's." stepUnlocks={role.isOwner && isOpen && (approval === "approved" || !hasServer)} quiet={role.isOwner && isOpen}
            denied="Only the company's owner, the vendor and whoever they share it with can read them." />
        </div>
        {invoice && isOpen && inCompany && <Next id={id} invoice={invoice} isOwner={role.isOwner} book={book} showAmounts={view === "private"} onUnlock={() => { setView("private"); void session.unlock(); }} />}
      </>
    }>
      {invoice && (
        <Group title="Details"><dl>
          <Line icon={Store} name="Vendor"><span className="inline-flex items-center gap-2.5"><WalletMark address={invoice.vendor} className="size-7" /><span className="min-w-0">{nameOf(invoice.vendor) && <span className="block">{nameOf(invoice.vendor)}</span>}<span className={nameOf(invoice.vendor) ? "block text-sm font-normal text-muted" : ""}><Wallet address={invoice.vendor} /></span></span></span></Line>
          <Line icon={Percent} name="Withholding tax">{formatRate(invoice.whtBps)}</Line>
          {record?.dueDate && <Line icon={CalendarClock} name="Pay by">{formatDay(record.dueDate)}{due?.tone === "red" && <span className="text-red">, {due.text}</span>}</Line>}
          <Line icon={FileText} name="Created">{fullDate(Number(invoice.createdAt))}</Line>
          {status === INVOICE.PAID && <Line icon={Send} name="Payment sent">{fullDate(Number(invoice.paidAt))}</Line>}
        </dl></Group>
      )}
      <div className="mt-3 flex flex-wrap items-start justify-between gap-x-6 px-1"><Proof txs={txs} />{role.isOwner && invoice && isOpen && <Cancel id={id} />}</div>
      {isVendor && status === INVOICE.PAID && <ShareProof id={id} />}
    </Page>
  );
}

function Next({ id, invoice, isOwner, book, showAmounts, onUnlock }: { id: Hex; invoice: InvoiceData; isOwner: boolean; book: ReturnType<typeof useInvoiceBook>; showAmounts: boolean; onUnlock: () => void }) {
  const { address } = useConnection();
  const session = useSession();
  const { company } = useCompany();
  const { run, step, error, busy } = useAction();
  const write = useSend();
  const txs = useRunTxs(id);
  const record: InvoiceRecord | undefined = book.recordOf(id);
  const ask = useAskInvoiceApproval(), decide = useDecideInvoice();
  const approval = useApproval({
    thing: "invoice", isOwner, book: { ...book, isMine: book.isMine(id), approval: invoiceApproval(record) },
    ask: { ...ask, go: () => ask.mutate(record!) }, decide: { ...decide, go: (decision) => decide.mutate({ record: record!, decision }) },
    add: { isPending: false, error: null, step: { note: "" } }, // the number is missing too, so a form asks for it below
    check: "Check the vendor, the number and the tax rate. Only the owner and the vendor can read the amount.",
  });
  const ready = !approval.step;
  const funds = useFunds(isOwner && ready ? address : undefined, session.unlocked, "invoices", isOwner && ready ? [invoice.net] : []);
  const { left, needed } = funds;
  if (hasServer && company && company.role !== "APPROVER" && !record && !book.isLoading && !book.error) return <MissingDetails id={id} vendor={invoice.vendor} tx={txs.created} />;

  const pay = () => run((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "payInvoice", args: [id] }); });
  // The token pays zero without an error when the money is short, so check it before offering to pay.
  const payStep = (): Step => {
    if (!session.unlocked) return { title: session.isUnlocking ? "Sign in your wallet" : "Unlock to pay", icon: <LockOpen aria-hidden="true" />, note: "Veyro checks that the money for invoices covers this one. If it is short, the vendor receives nothing and the chain does not say so.", go: onUnlock, wait: session.isUnlocking };
    if (funds.error) return { title: "Try again", note: "Could not check the money for invoices. Nothing was sent.", go: funds.refetch };
    if (left === undefined || needed === undefined) return { title: "Checking funds", note: "Adding up the money for invoices.", wait: true };
    const sums = showAmounts ? `You have ${formatAmount(left)} for invoices. This one needs ${formatAmount(needed)}.` : "";
    if (left >= needed) return { title: "Pay invoice", icon: <Send aria-hidden="true" />, note: `${sums || "There is enough money for this invoice."} The tax stays in the contract.`, go: pay };
    const lead = showAmounts ? `Short by ${formatAmount(needed - left)} cUSDC` : "Not enough money for this invoice";
    if (funds.hiddenDeposits === 0) return { lead, note: `${sums} Add funds before you pay.`, link: addFunds("invoices") };
    return { lead, title: "Pay invoice", note: `${sums} Another wallet also added funds that you cannot read. Pay only if you know they cover the rest.`, go: () => window.confirm("Pay without a full funds check? If the money is short, the vendor receives nothing.") && pay(), link: addFunds("invoices") };
  };
  const next = approval.step ?? (isOwner ? payStep() : { note: "The owner pays this invoice." });
  const problem = error ?? (approval.problem ? explain(approval.problem) : null) ?? (isOwner && ready && session.error ? explain(session.error) : null) ?? (isOwner && ready && session.unlocked && funds.error ? explain(funds.error) : null);
  return <NextStep next={next} step={step} busy={busy} problem={problem} />;
}

/** A vendor can show a paid invoice to a lender or a tax office, without asking the company. */
function ShareProof({ id }: { id: Hex }) {
  const { address } = useConnection();
  const shares = useShares(id);
  const { run, step, error, busy } = useAction();
  const write = useSend();
  const [wallet, setWallet] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const viewer = parseWallet(wallet);
    const wrong = !viewer ? walletProblem(wallet) : viewer.toLowerCase() === address?.toLowerCase() ? "This is your own wallet. It already reads this" : shares.some((one) => one.toLowerCase() === viewer.toLowerCase()) ? "You already shared it with this wallet" : null;
    setProblem(wrong);
    if (wrong || !viewer) return;
    // The contract wants an end date of a year at most. It cannot take back what was read, so the page does not promise that.
    const until = BigInt(Math.floor(Date.now() / 1000) + 364 * 86_400);
    if (await run((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "grantInvoiceDisclosure", args: [id, viewer, until] }); })) setWallet("");
  };
  return (
    <Box className="mt-4 py-6">
      <h2 className="text-lg">Show this invoice to someone</h2>
      <p className="mt-1 max-w-md text-muted">A lender or a tax office can then read the total, the tax and what you received. You cannot take it back.</p>
      <form onSubmit={submit} noValidate className="mt-4">
        <label htmlFor="viewer" className="text-sm font-medium">Their wallet address</label>
        <div className="mt-1 flex flex-col gap-3 sm:flex-row">
          <input id="viewer" className={field} value={wallet} autoComplete="off" spellCheck={false} disabled={busy} aria-invalid={!!problem} aria-describedby={problem ? "viewer-error" : undefined} onChange={(e) => { setWallet(e.target.value); setProblem(null); }} />
          <Button type="submit" className="h-12" disabled={busy}>{!busy && <Share2 aria-hidden="true" />}{step ?? "Share invoice"}</Button>
        </div>
        {problem && <FieldError id="viewer-error">{problem}</FieldError>}
        {error && <div className="mt-3"><Problem>{error}</Problem></div>}
      </form>
      {shares.length > 0 && <ul className="mt-4 border-t border-line">{shares.map((viewer) => <li key={viewer} className="flex min-h-14 items-center gap-3 border-b border-line last:border-0"><WalletMark address={viewer} className="size-8" /><span className="flex-1 font-medium"><Wallet address={viewer} /></span><span className="flex items-center gap-1.5 text-sm font-medium"><Check className="size-4.5 text-green" aria-hidden="true" />Can read it</span></li>)}</ul>}
    </Box>
  );
}

function Cancel({ id }: { id: Hex }) {
  const { run, step, error, busy } = useAction();
  const write = useSend();
  const cancel = () => window.confirm("Cancel this invoice? You cannot undo this.") && run((s) => { s("Confirm in your wallet"); return write({ ...call, functionName: "cancelInvoice", args: [id] }); });
  return <div><button type="button" className={dangerLook} onClick={cancel} disabled={busy}><Trash2 aria-hidden="true" />{step ?? "Cancel invoice"}</button>{error && <Problem>{error}</Problem>}</div>;
}
