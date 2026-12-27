import { ChevronDown, ChevronRight, Plus } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Link } from "react-router";
import type { Address } from "viem";
import { useConnection } from "wagmi";
import { useAccount, useGetPaid, usePeople, useRecords, useSuppliers } from "../lib/account";
import { byMonth, type Month, type Payment, type Task } from "../lib/dashboard";
import { INVOICE } from "../lib/invoices";
import { RUN, runSteps } from "../lib/payroll";
import { addOrUndefined, useAmounts, useBudgetCapSet, useFunds, useInvoices, useRuns, useRunStates, useTotals, type RunListItem } from "../lib/runs";
import { reviewOf } from "../lib/records";
import { useSession } from "../lib/session";
import { explain } from "../lib/tx";
import { inviteMessage } from "../lib/username";
import { useVaults } from "../lib/vaults";
import { Amount, buttonLook, Group, Page, Problem, Step, Title } from "../ui";
import { linkLook, LockHead } from "../ui/Access";
import { Copy, copyLink } from "../ui/Copy";
import { useGo } from "../ui/motion";
import { Unfold } from "../ui/Unfold";
import { GetPaid } from "./GetPaid";
import { Payables } from "./Payables";
import { Payslips } from "./Payslips";
import { fullDate, NewPayrollLink, ReadError } from "./Runs";
import { VaultSetup } from "./Vaults";

/** The first screen: payslips for an employee, the whole business for its owner, and the vaults step before a business can pay. */
export function Home() {
  const { address } = useConnection();
  const { side, company } = useAccount();
  const { payroll, bills, loading } = useVaults();
  const runs = useRuns();
  const head = <Title>Dashboard</Title>;
  if (side === "employee") return <Payslips />;
  if (loading) return <Page head={head}><p className="text-muted" role="status">Opening your business</p></Page>;
  if (!company) return <GetPaid />;
  if (!payroll && !bills) return <Page head={head}><VaultSetup /></Page>;
  if (!address) return <GetPaid />;
  if (payroll && runs.isError) return <Page head={head}><ReadError error={runs.error} retry={runs.refetch} /></Page>;
  if (payroll && runs.isPending) return <Page head={head}><p className="text-muted" role="status">Reading payroll from BNB testnet</p></Page>;
  return <OwnerView address={address} runs={payroll ? runs.data ?? [] : []} pays={{ payroll, bills }} />;
}

function NewBillLink() {
  const { link } = useGo();
  return <Link to="/app/bills/new" onClick={link("/app/bills/new", "next")} className={`${buttonLook("quiet")} max-sm:hidden`}><Plus aria-hidden="true" />New bill</Link>;
}

function OwnerView({ address, runs, pays }: { address: Address; runs: RunListItem[]; pays: { payroll: boolean; bills: boolean } }) {
  const session = useSession();
  const { vault, invoices: invoicePay } = useVaults();
  // Every shareable link names the vaults it needs, so anyone can open it.
  const query = `?view=private${vault ? `&vault=${vault}` : ""}${invoicePay ? `&bills=${invoicePay}` : ""}`;
  const every = useInvoices();
  const invoices = pays.bills ? every.invoices : [];
  const paid = invoices.filter((invoice) => invoice.status === INVOICE.PAID);
  const bills = useAmounts([...invoices.map((invoice) => invoice.net), ...paid.map((invoice) => invoice.wht)], invoicePay, address, session.unlocked);
  const bank = useFunds(address, session.unlocked, "bills");
  const states = useRunStates(runs.map((run) => run.id));
  const funds = useFunds(address, session.unlocked);
  const totals = useTotals(address, session.unlocked, states ?? []);
  const nets = new Map((states ?? []).map((state) => [state.id as string, totals.read(state.totalNet)]));
  const hidden = funds.hiddenDeposits + bank.hiddenDeposits;
  const failed = [funds, totals, bank, bills].find((one) => one.error);

  // A payroll over the cap can only be cancelled, so it is not money to pay.
  const openRuns = (states ?? []).filter((state) => (state.status === RUN.CREATED || state.status === RUN.CERTIFIED) && !(state.budgetCertified && !state.budgetPassed));
  const openBills = invoices.filter((invoice) => invoice.status === INVOICE.CREATED);
  const owedRuns = session.unlocked && (states || runs.length === 0) ? openRuns.reduce<bigint | undefined>((sum, state) => addOrUndefined(sum, nets.get(state.id)), 0n) : undefined;
  const payments: Payment[] = [
    ...(states ?? []).filter((state) => state.status === RUN.EXECUTED).map((state) => ({ at: Number(state.executedAt || state.createdAt) * 1000, to: "people" as const, net: totals.read(state.totalNet), tax: totals.read(state.totalTax) })),
    ...paid.map((invoice) => ({ at: Number(invoice.paidAt) * 1000, to: "suppliers" as const, net: bills.read(invoice.net), tax: bills.read(invoice.wht) })),
  ];

  const taxOf = (to: Payment["to"]) => session.unlocked ? payments.filter((one) => one.to === to).reduce<bigint | undefined>((sum, one) => addOrUndefined(sum, one.tax), 0n) : undefined;

  return (
    <Page head={<LockHead title="Dashboard" action={<div className="flex gap-2">{pays.bills && <NewBillLink />}{pays.payroll && <NewPayrollLink />}</div>} />}>
      {failed && <div className="mb-5"><ReadError error={failed.error} retry={failed.refetch} /></div>}
      <div className="dash">
        <SetUp pays={pays} funded={funds.count > 0} />
        <Figures accounts={[
          ...(pays.payroll ? [{ name: "Payroll", to: "/app/funds", left: funds.left, owed: owedRuns, tax: taxOf("people") }] : []),
          ...(pays.bills ? [{ name: "Bills", to: "/app/funds?for=bills", left: bank.left, owed: bills.sum(openBills.map((invoice) => invoice.net)), tax: taxOf("suppliers") }] : []),
        ]} />
        <Months payments={payments} />
        <ActivePayroll runs={runs} query={query} net={(id) => nets.get(id)} />
        <Waiting />
        <Incoming />
        <Payables runs={runs} invoices={invoices} query={query} net={{ run: (id) => nets.get(id), invoice: bills.read }} left={{ payroll: funds.left, bills: bank.left }} />
      </div>
      {hidden > 0 && <p className="mt-4 text-sm text-muted">{hidden} {hidden === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
    </Page>
  );
}

type Account = { name: string; to: string; left?: bigint; owed?: bigint; tax?: bigint };

/** What a finance team checks first. Payroll and bills are two accounts that cannot cover for each other, so every total shows both. */
function Figures({ accounts }: { accounts: Account[] }) {
  const { link } = useGo();
  const minus = (a?: bigint, b?: bigint) => (a === undefined || b === undefined ? undefined : a - b);
  const all = accounts.map((one) => ({ ...one, after: minus(one.left, one.owed) }));
  const isShort = all.some((one) => one.after !== undefined && one.after < 0n);
  const cards = [
    { name: "Available", key: "left", ink: "var(--color-ink)" },
    { name: "Open to pay", key: "owed", ink: "var(--color-brand)" },
    { name: "After payment", key: "after", ink: isShort ? "var(--color-red)" : all.every((one) => one.after !== undefined) ? "var(--color-green)" : "var(--color-field)" },
    { name: "Tax withheld", key: "tax", ink: "var(--color-gold)" },
  ] as const;
  return (
    <section className="figures" aria-label="Figures in cUSDC">
      {cards.map(({ name, key, ink }) => (
        <div key={key} className="figure glass">
          <h2><i className="swatch" style={{ "--ink": ink } as CSSProperties} aria-hidden="true" />{name} <span>cUSDC</span></h2>
          <p className="figure-total"><Balance value={all.reduce<bigint | undefined>((sum, one) => addOrUndefined(sum, one[key]), 0n)} /></p>
          <dl>{all.map((one) => <div key={one.name}><dt>{key === "left" ? <Link to={one.to} onClick={link(one.to, "next")} className="underline underline-offset-4">{one.name}</Link> : one.name}</dt><dd><Balance value={one[key]} /></dd></div>)}</dl>
        </div>
      ))}
    </section>
  );
}

/** The oldest payroll that is still open, and how far it has come. */
function ActivePayroll({ runs, query, net }: { runs: RunListItem[]; query: string; net: (id: string) => bigint | undefined }) {
  const states = useRunStates(runs.map((run) => run.id));
  const { data: records } = useRecords();
  const { link } = useGo();
  const open = runs.filter((_, i) => { const status = states?.[i]?.status; return status === RUN.CREATED || status === RUN.CERTIFIED; });
  const run = [...open].sort((a, b) => a.createdAt - b.createdAt)[0], state = states?.find((one) => one.id === run?.id);
  if (!run || !state) return null;
  const steps = runSteps(state, reviewOf(records?.get(run.id))), now = steps.findIndex((step) => !step.done), to = `/app/run/${run.id}${query}`;
  return (
    <Group title="Active payroll" action={<Link to={to} onClick={link(to, "next")} className={`inline-flex h-11 items-center text-[0.9375rem] ${linkLook}`}>Open payroll</Link>}>
      <div className="active-run">
        <div className="min-w-0"><p className="truncate text-lg font-medium">{run.label}</p><p className="text-sm text-muted">Created {fullDate(run.createdAt)}, {run.people} {run.people === 1 ? "person" : "people"}</p></div>
        <ol className="track">{steps.map((step, i) => <li key={step.name} data-done={step.done ? "" : undefined} aria-current={i === now ? "step" : undefined}><Step done={step.done} />{step.name}</li>)}</ol>
        <div className="active-net"><p className="text-sm text-muted">Net pay, cUSDC</p><p className="text-lg font-medium"><Amount value={net(run.id)} /></p></div>
      </div>
    </Group>
  );
}

/** What stays after everything open is paid. Below zero it is red, with a minus. */
function Balance({ value }: { value?: bigint }) {
  if (value === undefined || value >= 0n) return <Amount value={value} />;
  return <span className="text-red"><span aria-hidden="true">−</span><span className="sr-only">Short by </span><Amount value={-value} /></span>;
}

const monthName = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric" });
const parts = [{ key: "people", name: "People", ink: "var(--color-brand)" }, { key: "suppliers", name: "Suppliers", ink: "var(--color-blue)" }, { key: "tax", name: "Tax withheld", ink: "var(--color-gold)" }] as const;

/** What went out each month, and the tax kept back. Folded, it shows the latest month. While amounts are locked every bar is the same, so its shape tells nothing. */
function Months({ payments }: { payments: Payment[] }) {
  const [open, setOpen] = useState(false);
  const months = byMonth(payments).slice(0, 6), latest = months[0];
  const sum = (month: Month) => addOrUndefined(addOrUndefined(month.people, month.suppliers), month.tax);
  const most = Math.max(...months.map((month) => Number(sum(month) ?? 0n)), 1);
  if (!latest) return null;
  return (
    <section className="group-box">
      <h2 className="text-lg">
        <button type="button" aria-expanded={open} aria-controls="months" onClick={() => setOpen(!open)} className="fold-head">
          Paid by month<span className="fold-now">{monthName.format(new Date(`${latest.key}-15`))}<Amount value={sum(latest)} /></span><ChevronDown className="l-more" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </h2>
      <Unfold id="months" open={open}>{() => (
        <div className="group-panel border-t border-line">
          <div className="m-row m-head" aria-hidden="true"><span>Month</span>{parts.map((part) => <span key={part.key}><i className="swatch" style={{ "--ink": part.ink } as CSSProperties} />{part.name}</span>)}<span>Total, cUSDC</span></div>
          {months.map((month) => {
            const total = sum(month);
            return (
              <div key={month.key} className="m-row">
                <span className="m-name font-medium">{monthName.format(new Date(`${month.key}-15`))}</span>
                {parts.map((part) => <span key={part.key} className="m-cell"><span className="m-label"><i className="swatch" style={{ "--ink": part.ink } as CSSProperties} aria-hidden="true" />{part.name}</span><Amount value={month[part.key]} /></span>)}
                <span className="m-cell font-medium"><span className="m-label">Total</span><Amount value={total} /></span>
                <div className="m-bar" aria-hidden="true"><div className="split" style={{ width: total ? `${Math.max(4, (Number(total) / most) * 100)}%` : "100%" }}>{total ? parts.map((part) => month[part.key] ? <i key={part.key} style={{ "--part": Number(month[part.key]), "--ink": part.ink } as CSSProperties} /> : null) : <i style={{ "--part": 1, "--ink": "var(--color-line)" } as CSSProperties} />}</div></div>
              </div>
            );
          })}
        </div>
      )}</Unfold>
    </section>
  );
}

/** Employees the business added who have not linked their wallet yet. Nobody can pay them until they do. */
function Waiting() {
  const [open, setOpen] = useState(false);
  const waiting = usePeople().data?.filter((one) => one.claimStatus !== "CLAIMED") ?? [];
  if (waiting.length === 0) return null;
  return (
    <section className="group-box">
      <h2 className="text-lg">
        <button type="button" aria-expanded={open} aria-controls="waiting" onClick={() => setOpen(!open)} className="fold-head">
          Pending claims<span className="fold-now"><span className="max-sm:hidden">Cannot be paid yet</span><span className="num">{waiting.length}</span></span><ChevronDown className="l-more" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </h2>
      <Unfold id="waiting" open={open}>{() => (
        <ul className="group-panel border-t border-line">{waiting.map((one) => <li key={one.id} className="flex min-h-15 items-center justify-between gap-4 border-t border-line py-2 first:border-0"><span className="min-w-0"><span className="block truncate font-medium">{one.fullName}</span><span className="block truncate text-sm text-muted">@{one.username}</span></span><Copy text={inviteMessage(one.username)} look={copyLink}>Copy invite message</Copy></li>)}</ul>
      )}</Unfold>
    </section>
  );
}

/** The username other businesses pay to, and how many of their bills are still open. */
function Incoming() {
  const { company } = useAccount();
  const { data } = useGetPaid();
  const { link } = useGo();
  if (!company) return null;
  const open = data?.filter((one) => one.status === "APPROVED").length;
  return (
    <section className="group-box incoming">
      <h2 className="text-lg"><Link to="/app/get-paid" onClick={link("/app/get-paid", "next")} className="underline-offset-4 hover:underline">Get paid</Link></h2>
      <p className="min-w-0 truncate text-muted">{open ? `${open} ${open === 1 ? "bill" : "bills"} awaiting payment to you` : "Businesses pay you with this username"}</p>
      <Copy text={`@${company.username}`} look={copyLink}>{`@${company.username}`}</Copy>
    </section>
  );
}

/** The steps before a business can pay anyone. Gone once they are done. */
function SetUp({ pays, funded }: { pays: { payroll: boolean; bills: boolean }; funded: boolean }) {
  const records = useRecords();
  const people = usePeople();
  const suppliers = useSuppliers();
  const cap = useBudgetCapSet();
  const { link } = useGo();
  const steps: Task[] = [
    ...(pays.payroll && people.data?.length === 0 ? [{ key: "people", title: "Add an employee", note: "By username, no wallet needed", to: "/app/employees" }] : []),
    ...(pays.bills && suppliers.data?.length === 0 ? [{ key: "suppliers", title: "Add a supplier", note: "By their business username", to: "/app/suppliers" }] : []),
    ...(!funded ? [{ key: "funds", title: "Add funds", note: "Test money, free", to: "/app/funds" }] : []),
    ...(pays.payroll && cap.isSet === false ? [{ key: "cap", title: "Set a budget cap", note: "Payroll needs one before the first run", to: "/app/new" }] : []),
  ];
  const error = records.error ?? people.error ?? suppliers.error;
  if (!error && steps.length === 0) return null;
  return (
    <Group title="Finish setup">
      {error && <div className="py-4"><Problem>{explain(error)}</Problem></div>}
      {steps.length > 0 && <ul className="setup">{steps.map((step) => <li key={step.key}><Link to={step.to} onClick={link(step.to, "match")} className="task"><span className="min-w-0 flex-1"><span className="task-title block leading-snug font-medium">{step.title}</span><span className="block text-sm text-muted">{step.note}</span></span><ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" /></Link></li>)}</ul>}
    </Group>
  );
}
