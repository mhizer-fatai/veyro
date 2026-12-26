import { ChevronDown, ChevronRight, KeyRound, Plus } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Link } from "react-router";
import type { Address, Hex } from "viem";
import { useConnection } from "wagmi";
import { hasServer } from "../lib/api";
import { INVOICES, VAULT } from "../lib/chain";
import { useCompany, usePeople, useRecords, useSignIn, useTeam } from "../lib/company";
import { byMonth, type Month, type Payment, type Task } from "../lib/dashboard";
import { INVOICE } from "../lib/invoices";
import { RUN, runSteps } from "../lib/payroll";
import { addOrUndefined, useAmounts, useBudgetCapSet, useCompanyRole, useFunds, useInvoiceRole, useInvoices, useMyRuns, useRuns, useRunStates, useTotals, type Invoice, type RunListItem } from "../lib/runs";
import { approvalOf } from "../lib/records";
import { useSession } from "../lib/session";
import { explain } from "../lib/tx";
import { Amount, Button, buttonLook, Group, Page, Problem, Step, Title } from "../ui";
import { linkLook, LockHead } from "../ui/Access";
import { useGo } from "../ui/motion";
import { Unfold } from "../ui/Unfold";
import { InvoiceList } from "./Invoices";
import { Payables } from "./Payables";
import { Empty, fullDate, NewPayrollLink, ReadError, RunList } from "./Runs";

/** The first screen. The people who run payroll see the company. Everyone else sees the payrolls that concern them. */
export function Dashboard() {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const { company, isLoading } = useCompany();
  const runs = useRuns();
  const head = <Title>Dashboard</Title>;
  if (runs.isError) return <Page head={head}><ReadError error={runs.error} retry={runs.refetch} /></Page>;
  if (runs.isPending || role.isLoading || (isLoading && !role.isOwner)) return <Page head={head}><p className="text-muted" role="status">Reading payroll from BNB testnet</p></Page>;
  const all = runs.data ?? [];
  if (address && role.isOwner) return <OwnerView address={address} runs={all} />;
  if (company) return <TeamView runs={all} />;
  return <GuestView address={address} runs={all} isAuditor={role.isAuditor} />;
}

function NewInvoiceLink() {
  const { link } = useGo();
  return <Link to="/app/invoices/new" onClick={link("/app/invoices/new", "next")} className={`${buttonLook("quiet")} max-sm:hidden`}><Plus aria-hidden="true" />New invoice</Link>;
}

function OwnerView({ address, runs }: { address: Address; runs: RunListItem[] }) {
  const session = useSession();
  const { invoices } = useInvoices();
  const { canCreate } = useInvoiceRole(address);
  const paid = invoices.filter((invoice) => invoice.status === INVOICE.PAID);
  const bills = useAmounts([...invoices.map((invoice) => invoice.net), ...paid.map((invoice) => invoice.wht)], INVOICES, address, session.unlocked);
  const bank = useFunds(address, session.unlocked, "invoices");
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
    ...paid.map((invoice) => ({ at: Number(invoice.paidAt) * 1000, to: "vendors" as const, net: bills.read(invoice.net), tax: bills.read(invoice.wht) })),
  ];

  const taxOf = (to: Payment["to"]) => session.unlocked ? payments.filter((one) => one.to === to).reduce<bigint | undefined>((sum, one) => addOrUndefined(sum, one.tax), 0n) : undefined;

  return (
    <Page head={<LockHead title="Dashboard" action={<div className="flex gap-2">{canCreate && <NewInvoiceLink />}<NewPayrollLink /></div>} />}>
      {failed && <div className="mb-5"><ReadError error={failed.error} retry={failed.refetch} /></div>}
      <div className="dash">
        <SetUp />
        <Figures accounts={[
          { name: "Payroll", to: "/app/funds", left: funds.left, owed: owedRuns, tax: taxOf("people") },
          { name: "Invoices", to: "/app/funds?for=invoices", left: bank.left, owed: bills.sum(openBills.map((invoice) => invoice.net)), tax: taxOf("vendors") },
        ]} />
        <Months payments={payments} />
        <ActivePayroll runs={runs} query="?view=private" net={(id) => nets.get(id)} />
        <Payables runs={runs} invoices={invoices} query="?view=private" net={{ run: (id) => nets.get(id), invoice: bills.read }} left={{ payroll: funds.left, invoices: bank.left }} />
      </div>
      {hidden > 0 && <p className="mt-4 text-sm text-muted">{hidden} {hidden === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
    </Page>
  );
}

type Account = { name: string; to: string; left?: bigint; owed?: bigint; tax?: bigint };

/** What a finance team checks first. Payroll and invoices are two accounts that cannot cover for each other, so every total shows both. */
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
function ActivePayroll({ runs, query = "", net }: { runs: RunListItem[]; query?: string; net?: (id: string) => bigint | undefined }) {
  const states = useRunStates(runs.map((run) => run.id));
  const { data: records } = useRecords();
  const { link } = useGo();
  const open = runs.filter((_, i) => { const status = states?.[i]?.status; return status === RUN.CREATED || status === RUN.CERTIFIED; });
  const run = [...open].sort((a, b) => a.createdAt - b.createdAt)[0], state = states?.find((one) => one.id === run?.id);
  if (!run || !state) return null;
  const steps = runSteps(state, approvalOf(records?.get(run.id))), now = steps.findIndex((step) => !step.done), to = `/app/run/${run.id}${query}`;
  return (
    <Group title="Active payroll" action={<Link to={to} onClick={link(to, "next")} className={`inline-flex h-11 items-center text-[0.9375rem] ${linkLook}`}>Open payroll</Link>}>
      <div className="active-run">
        <div className="min-w-0"><p className="truncate text-lg font-medium">{run.label}</p><p className="text-sm text-muted">Created {fullDate(run.createdAt)}, {run.people} {run.people === 1 ? "person" : "people"}</p></div>
        <ol className="track">{steps.map((step, i) => <li key={step.name} data-done={step.done ? "" : undefined} aria-current={i === now ? "step" : undefined}><Step done={step.done} />{step.name}</li>)}</ol>
        {net && <div className="active-net"><p className="text-sm text-muted">Net pay, cUSDC</p><p className="text-lg font-medium"><Amount value={net(run.id)} /></p></div>}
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
const parts = [{ key: "people", name: "People", ink: "var(--color-brand)" }, { key: "vendors", name: "Vendors", ink: "var(--color-blue)" }, { key: "tax", name: "Tax withheld", ink: "var(--color-gold)" }] as const;

/** What went out each month, and the tax kept back. Folded, it shows the latest month. While amounts are locked every bar is the same, so its shape tells nothing. */
function Months({ payments }: { payments: Payment[] }) {
  const [open, setOpen] = useState(false);
  const months = byMonth(payments).slice(0, 6), latest = months[0];
  const sum = (month: Month) => addOrUndefined(addOrUndefined(month.people, month.vendors), month.tax);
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

/** Approvers and makers. The chain gives them no amounts, so they get the work and no figures. */
function TeamView({ runs }: { runs: RunListItem[] }) {
  const { address } = useConnection();
  const { canCreate } = useCompanyRole(address);
  const bills = useInvoiceRole(address);
  const { invoices } = useInvoices();
  return (
    <Page head={<LockHead title="Dashboard" canUnlock={false} action={(canCreate || bills.canCreate) && <div className="flex gap-2">{bills.canCreate && <NewInvoiceLink />}{canCreate && <NewPayrollLink />}</div>} />}>
      <div className="dash"><SetUp /><ActivePayroll runs={runs} /><Payables runs={runs} invoices={invoices} /></div>
    </Page>
  );
}

/** An auditor sees what was shared with them, a paid person their payslips, a vendor their invoices, and anyone else what the chain shows to all. */
function GuestView({ address, runs, isAuditor }: { address?: Address; runs: RunListItem[]; isAuditor: boolean }) {
  const session = useSession();
  const mine = useMyRuns(address);
  const states = useRunStates(runs.map((run) => run.id));
  const { invoices } = useInvoices();
  const isMine = (invoice: Invoice) => invoice.vendor.toLowerCase() === address?.toLowerCase();
  const pay = useAmounts((states ?? []).map((state) => state.totalNet), VAULT, address, session.unlocked);
  const bills = useAmounts(invoices.map((invoice) => invoice.net), INVOICES, address, session.unlocked);
  const netOf = (id: Hex) => states?.find((state) => state.id === id)?.totalNet;
  const shared = runs.filter((run) => pay.readable.handles.includes(netOf(run.id)!));
  const sharedBills = invoices.filter((invoice) => !isMine(invoice) && bills.readable.handles.includes(invoice.net));
  const sent = invoices.filter(isMine);
  const billList = sent.length > 0 && <InvoiceList title="Your invoices" own invoices={sent} query="?view=private" />;
  const head = <Title>Dashboard</Title>;
  const failed = address && [mine, pay, bills].find((one) => one.error);
  if (failed) return <Page head={head}><ReadError error={failed.error} retry={failed.refetch} /></Page>;
  if (address && (mine.isLoading || (runs.length > 0 && !states) || pay.readable.isLoading || bills.readable.isLoading)) return <Page head={head}><p className="text-muted" role="status">Looking for what concerns this wallet</p></Page>;
  if (shared.length + sharedBills.length > 0) return <Page head={<LockHead title="Dashboard" />}><Payables title="Shared with you" runs={shared} invoices={sharedBills} query="?view=private" net={{ run: (id) => pay.read(netOf(id)), invoice: bills.read }} /></Page>;
  if (isAuditor) return <Page head={head}><Empty title="No payroll is shared with you yet">The company shares each payroll by itself. It appears here once they do.</Empty></Page>;
  if (mine.runs.length + sent.length > 0) return <Page head={head}><div className="dash">{mine.runs.length > 0 && <RunList title="Your payslips" runs={mine.runs} query="?view=private" />}{billList}</div></Page>;
  if (runs.length + invoices.length === 0) return <Page head={head}><Empty title="No payroll has run yet">Runs appear here once the company creates one. Anyone can open a run. Only approved people can read the amounts.</Empty></Page>;
  return <Page head={head}><Payables title="Payrolls and invoices" runs={runs} invoices={invoices} /></Page>;
}

/** The steps before a company can pay anyone. Gone once they are done. */
function SetUp() {
  const { address } = useConnection();
  const { isOwner } = useCompanyRole(address);
  const { login, signIn, isPending, error: signInError } = useSignIn();
  const mine = useCompany();
  const records = useRecords(true);
  const people = usePeople();
  const team = useTeam();
  const cap = useBudgetCapSet();
  const { link } = useGo();
  const steps: Task[] = [
    ...(login && mine.isSuccess && !mine.company ? [{ key: "company", title: "Set up your company", note: "Then a second person can approve payroll", to: "/app/people" }] : []),
    ...(isOwner && cap.isSet === false ? [{ key: "cap", title: "Set a budget cap", note: "Payroll needs one before the first run", to: "/app/new" }] : []),
    ...(people.data?.length === 0 ? [{ key: "people", title: "Add who you pay", note: "Names stay off the blockchain", to: "/app/people" }] : []),
    ...(isOwner && team.data?.length === 1 ? [{ key: "team", title: "Add an approver", note: "Nobody can approve their own payroll", to: "/app/team" }] : []),
  ];
  const error = signInError ?? mine.error ?? records.error;
  const askSignIn = hasServer && !login;
  if (!error && !askSignIn && steps.length === 0) return null;
  return (
    <Group title={askSignIn ? "Approvals" : "Finish setup"}>
      {error && <div className="py-4"><Problem>{explain(error)}</Problem></div>}
      {askSignIn && <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3.5"><p className="text-muted">Sign in to see names, due dates and what waits for approval. One free signature.</p><Button kind="quiet" onClick={signIn} disabled={isPending}><KeyRound aria-hidden="true" />{isPending ? "Sign in your wallet" : "Sign in"}</Button></div>}
      {steps.length > 0 && <ul className="setup">{steps.map((step) => <li key={step.key}><Link to={step.to} onClick={link(step.to, "match")} className="task"><span className="min-w-0 flex-1"><span className="task-title block leading-snug font-medium">{step.title}</span><span className="block text-sm text-muted">{step.note}</span></span><ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" /></Link></li>)}</ul>}
    </Group>
  );
}
