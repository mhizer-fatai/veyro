import { ChevronRight, KeyRound, Plus } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import type { Address, Hex } from "viem";
import { useConnection } from "wagmi";
import { hasServer } from "../lib/api";
import { INVOICES } from "../lib/chain";
import { useCompany, useInvoiceBook, useInvoiceName, usePeople, useRecords, useSignIn, useTeam } from "../lib/company";
import { runTask, type Task } from "../lib/dashboard";
import { INVOICE, invoiceApproval, invoiceTasks } from "../lib/invoices";
import { formatAmount, RUN } from "../lib/payroll";
import { approvalOf } from "../lib/records";
import { addOrUndefined, useAmounts, useBudgetCapSet, useCompanyRole, useFunds, useInvoiceRole, useInvoices, useMyRuns, useReadable, useRuns, useRunStates, useTotals, type RunListItem } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain } from "../lib/tx";
import { Amount, Button, buttonLook, Group, Hero, Page, Problem, Title } from "../ui";
import { linkLook, LockHead } from "../ui/Access";
import { useGo } from "../ui/motion";
import { RecentActivity } from "./Activity";
import { InvoiceList } from "./Invoices";
import { Empty, Latest, ReadError, RunList } from "./Runs";

/** The first screen. The people who run payroll see the company. Everyone else sees the payrolls that concern them. */
export function Dashboard() {
  const { address } = useConnection();
  const role = useCompanyRole(address);
  const { company, isLoading } = useCompany();
  const runs = useRuns();
  const head = <Title>Dashboard</Title>;
  if (runs.isError) return <Page head={head}><ReadError error={runs.error} retry={runs.refetch} /></Page>;
  if (runs.isPending || role.isLoading || (isLoading && !role.isOwner)) return <Page head={head}><Hero name={<span role="status">Reading payroll from BNB testnet</span>}>{null}</Hero></Page>;
  const all = runs.data ?? [];
  if (address && role.isOwner) return <OwnerView address={address} runs={all} />;
  if (company) return <TeamView runs={all} />;
  return <GuestView address={address} runs={all} isAuditor={role.isAuditor} />;
}

const LONG = 6;

/** The newest runs, with the rest one tap away. */
function RunsBox({ runs, net }: { runs: RunListItem[]; net?: (id: string) => bigint | undefined }) {
  const [all, setAll] = useState(false);
  if (runs.length === 0) return <Group title="Payroll"><p className="py-5 text-muted">Each payroll you create appears here.</p></Group>;
  return (
    <RunList title="Payroll" runs={all ? runs : runs.slice(0, LONG)} net={net} action={!all && runs.length > LONG && <button type="button" onClick={() => setAll(true)} className={`h-11 text-[0.9375rem] ${linkLook}`}>Show all {runs.length}</button>} />
  );
}

/** Invoices still to pay, the most urgent first. Paid ones are on the invoices page. */
function InvoicesBox({ net }: { net?: (handle: Hex) => bigint | undefined }) {
  const { address } = useConnection();
  const role = useInvoiceRole(address);
  const { invoices, isPending, error } = useInvoices();
  const book = useInvoiceBook(invoices);
  const { link } = useGo();
  const due = (id: Hex) => book.recordOf(id)?.dueDate ?? "9";
  const open = invoices.filter((invoice) => invoice.status === INVOICE.CREATED).sort((a, b) => due(a.id).localeCompare(due(b.id)));
  if (isPending || error) return null; // the invoices page says what is wrong
  const to = role.canCreate && open.length <= LONG ? "/app/invoices/new" : "/app/invoices";
  const action = <Link to={to} onClick={link(to, "next")} className={`inline-flex h-11 items-center gap-1 text-[0.9375rem] ${linkLook}`}>{to === "/app/invoices" ? invoices.length > 0 && `Show all ${invoices.length}` : <><Plus className="size-4.5" aria-hidden="true" />New invoice</>}</Link>;
  if (open.length === 0) return <Group title="Invoices to pay" action={action}><p className="py-5 text-muted">{invoices.length ? "Every invoice is closed." : "Invoices from your vendors appear here."}</p></Group>;
  return <InvoiceList title="Invoices to pay" action={action} invoices={open.slice(0, LONG)} recordOf={book.recordOf} approvalOf={hasServer ? (id) => { const approval = invoiceApproval(book.recordOf(id)); return approval === "none" && !book.isLoading ? "draft" : approval; } : () => "off"} net={net} />;
}

export function NewPayrollLink() {
  const { link } = useGo();
  return <Link to="/app/new" onClick={link("/app/new", "match")} className={buttonLook()}><Plus aria-hidden="true" />New payroll</Link>;
}

function OwnerView({ address, runs }: { address: Address; runs: RunListItem[] }) {
  const session = useSession();
  const { link } = useGo();
  const { invoices } = useInvoices();
  const paid = invoices.filter((invoice) => invoice.status === INVOICE.PAID);
  const bills = useAmounts([...invoices.map((invoice) => invoice.net), ...paid.map((invoice) => invoice.wht)], INVOICES, address, session.unlocked);
  const bank = useFunds(address, session.unlocked, "invoices");
  const states = useRunStates(runs.map((run) => run.id));
  const funds = useFunds(address, session.unlocked);
  const totals = useTotals(address, session.unlocked, states ?? []);
  const nets = new Map((states ?? []).map((state) => [state.id as string, totals.read(state.totalNet)]));
  const checked = states?.findIndex((state) => state.budgetCertified) ?? -1;
  // The oldest payroll that can still be paid comes next.
  const next = runs.filter((_, i) => { const s = states?.[i]; return s && (s.status === RUN.CREATED || s.status === RUN.CERTIFIED) && !(s.budgetCertified && !s.budgetPassed); }).at(-1);
  const hidden = funds.hiddenDeposits + bank.hiddenDeposits;
  const failed = [funds, totals, bank, bills].find((one) => one.error);

  return (
    <Page head={<LockHead title="Dashboard" action={<NewPayrollLink />} />}>
      {failed && <div className="mb-5"><ReadError error={failed.error} retry={failed.refetch} /></div>}
      <div className="dash">
        <div data-card="/app/funds">
          <Hero name="Left for payroll, cUSDC" facts={[...(next ? [{ name: `${next.label} needs`, value: <Amount value={nets.get(next.id)} /> }] : []), { name: "Left for invoices", value: <Amount value={bank.left} /> }]} action={<Link to="/app/funds" onClick={link("/app/funds", "match")} className={`${buttonLook("light")} mt-3`}><Plus aria-hidden="true" />Add funds</Link>}>
            <p data-part="net" className="hero-figure w-fit" style={{ "--length": funds.left === undefined ? 0 : formatAmount(funds.left).length } as CSSProperties}><Amount value={funds.left} /></p>
          </Hero>
        </div>
        <div className="dash-side"><NeedsYou runs={runs} left={funds.left} nets={nets} billsLeft={bank.left} billNet={bills.read} /><RecentActivity /></div>
        <MoneyOut people={funds.spent} vendors={bank.spent} tax={addOrUndefined(totals.tax, bills.sum(paid.map((invoice) => invoice.wht)))}
          cap={<Figure name="Cap per payroll" note={checked >= 0 ? `Last check: ${states![checked]!.budgetPassed ? "under" : "over"} cap` : undefined}>{totals.capSet === false ? "Not set" : <Amount value={totals.cap} />}</Figure>} />
        <InvoicesBox net={bills.read} />
        <RunsBox runs={runs} net={(id) => nets.get(id)} />
      </div>
      {hidden > 0 && <p className="mt-4 text-sm text-muted">{hidden} {hidden === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
    </Page>
  );
}

/** Where the company's money went, in one bar. While amounts are locked the bar has no parts, so its shape tells nothing. */
function MoneyOut({ people, vendors, tax, cap }: { people?: bigint; vendors?: bigint; tax?: bigint; cap: ReactNode }) {
  const parts = [{ name: "Paid to people", value: people, ink: "var(--color-brand)" }, { name: "Paid to vendors", value: vendors, ink: "var(--color-blue)" }, { name: "Tax withheld", value: tax, ink: "var(--color-gold)" }];
  const known = parts.every((part) => part.value !== undefined) && parts.some((part) => part.value);
  return (
    <Group title="Money out">
      <div className="pt-4.5" aria-hidden="true"><div className="split">{known ? parts.map((part) => part.value ? <i key={part.name} style={{ "--part": Number(part.value), "--ink": part.ink } as CSSProperties} /> : null) : <i style={{ "--part": 1, "--ink": "var(--color-line)" } as CSSProperties} />}</div></div>
      <dl className="figures">{parts.map((part) => <Figure key={part.name} name={part.name} ink={part.ink}><Amount value={part.value} /></Figure>)}{cap}</dl>
    </Group>
  );
}

function Figure({ name, ink, note, children }: { name: string; ink?: string; note?: string; children: ReactNode }) {
  return <div><dt className="text-sm text-muted">{ink && <i className="swatch" style={{ "--ink": ink } as CSSProperties} aria-hidden="true" />}{name}</dt><dd><span className="num block text-xl leading-tight font-medium">{children}</span>{note && <span className="mt-0.5 block text-sm text-muted">{note}</span>}</dd></div>;
}

/** Approvers and payroll makers. The chain gives them no amounts, so they get no figures. */
function TeamView({ runs }: { runs: RunListItem[] }) {
  const { address } = useConnection();
  const { canCreate } = useCompanyRole(address);
  const [latest] = runs;
  return (
    <Page head={<LockHead title="Dashboard" canUnlock={false} action={canCreate && <NewPayrollLink />} />}>
      <div className="dash">
        {latest ? <Latest run={latest} /> : <RunsBox runs={runs} />}
        <div className="dash-side"><NeedsYou runs={runs} /><RecentActivity /></div>
        <InvoicesBox />
        {latest && <RunsBox runs={runs} />}
      </div>
    </Page>
  );
}

/** An auditor sees what was shared with them, a paid person their payslips, and anyone else what the chain shows to all. */
function GuestView({ address, runs, isAuditor }: { address?: Address; runs: RunListItem[]; isAuditor: boolean }) {
  const mine = useMyRuns(address);
  const states = useRunStates(runs.map((run) => run.id));
  const totals = (states ?? []).map((state) => state.totalNet as Hex);
  const readable = useReadable(totals, address);
  const shared = runs.filter((_, i) => totals[i] && readable.handles.includes(totals[i]));
  const { invoices } = useInvoices();
  const bills = invoices.filter((invoice) => invoice.vendor.toLowerCase() === address?.toLowerCase());
  const billList = bills.length > 0 && <InvoiceList title="Your invoices" invoices={bills} query="?view=private" />;
  const head = <Title>Dashboard</Title>;
  const error = mine.error ?? readable.error;
  if (address && error) return <Page head={head}><ReadError error={error} retry={() => (mine.error ? mine.refetch() : readable.refetch())} /></Page>;
  if (address && (mine.isLoading || (runs.length > 0 && !states) || readable.isLoading)) return <Page head={head}><Hero name={<span role="status">Looking for your payrolls</span>}>{null}</Hero></Page>;
  if (isAuditor && shared.length === 0) return <Page head={head}><Empty title="No payroll is shared with you yet">The company shares each payroll by itself. It appears here once they do.</Empty></Page>;
  if (billList && mine.runs.length + shared.length === 0) return <Page head={head}>{billList}</Page>;
  const show = shared.length > 0 ? shared : mine.runs.length > 0 ? mine.runs : runs;
  const [latest, ...earlier] = show;
  if (!latest) return <Page head={head}><Empty title="No payroll has run yet">Runs appear here once the company creates one. Anyone can open a run. Only approved people can read the amounts.</Empty></Page>;
  const query = show === runs ? "" : "?view=private";
  return (
    <Page head={head}>
      <Latest run={latest} query={query} />
      {earlier.length > 0 && <div className="mt-3 lg:mt-4"><RunList title={show === shared ? "Also shared with you" : show === runs ? "Earlier" : "Earlier payslips"} runs={earlier} query={query} /></div>}
      {billList && <div className="mt-3 lg:mt-4">{billList}</div>}
    </Page>
  );
}

/** What waits for this person, most urgent first. Each line opens the page where they do it. */
function NeedsYou({ runs, left, nets, billsLeft, billNet }: { runs: RunListItem[]; left?: bigint; nets?: Map<string, bigint | undefined>; billsLeft?: bigint; billNet?: (handle: Hex) => bigint | undefined }) {
  const { address } = useConnection();
  const { isOwner } = useCompanyRole(address);
  const { login, signIn, isPending, error: signInError } = useSignIn();
  const mine = useCompany();
  const { company } = mine;
  const records = useRecords(true);
  const people = usePeople();
  const team = useTeam();
  const states = useRunStates(runs.map((run) => run.id));
  const cap = useBudgetCapSet();
  const { invoices } = useInvoices();
  const book = useInvoiceBook(invoices);
  const invoiceName = useInvoiceName();
  const paysInvoices = useInvoiceRole(address).isOwner;
  const role = company?.role === "OWNER" || company?.role === "APPROVER" || company?.role === "OPS_ADMIN" ? company.role : undefined;
  const { link } = useGo();

  const knowsApprovals = !hasServer || !!records.data;
  const tasks: Task[] = [
    ...(login && mine.isSuccess && !company ? [{ key: "company", title: "Set up your company", note: "Then a second person can approve payroll", to: "/app/people" }] : []),
    ...(isOwner && cap.isSet === false ? [{ key: "cap", title: "Set a budget cap", note: "Payroll needs one before the first run", to: "/app/new" }] : []),
    ...(people.data?.length === 0 ? [{ key: "people", title: "Add who you pay", note: "Names stay off the blockchain", to: "/app/people" }] : []),
    ...(isOwner && team.data?.length === 1 ? [{ key: "team", title: "Add an approver", note: "Nobody can approve their own payroll", to: "/app/team" }] : []),
    // The oldest payroll waits longest.
    ...(knowsApprovals ? runs.flatMap((run, i) => {
      const state = states?.[i], record = records.data?.get(run.id), need = nets?.get(run.id);
      const task = state && runTask(run, state, { isOwner, role, isMine: !!record && record.createdBy === login?.userId, approval: hasServer ? approvalOf(record) : "off", short: left !== undefined && need !== undefined && need > left ? need - left : undefined });
      return task ? [task] : [];
    }).reverse() : []),
    ...(!hasServer || (company && !book.isLoading && !book.error) ? invoiceTasks(invoices.map((invoice) => {
      const record = book.recordOf(invoice.id);
      return { id: invoice.id, name: invoiceName(invoice), status: invoice.status, due: record?.dueDate, net: billNet?.(invoice.net), approval: hasServer ? invoiceApproval(record) : "off" as const, isMine: book.isMine(invoice.id) };
    }), { isOwner: paysInvoices, role, left: billsLeft }) : []),
  ];
  const error = signInError ?? mine.error ?? records.error ?? book.error;
  const loading = !states && runs.length > 0 || (!!login && (mine.isLoading || (!!company && (records.isPending || book.isLoading))));
  const askSignIn = hasServer && !login;

  return (
    <Group title="Needs you" action={tasks.length > 0 && <span className="num grid h-6.5 min-w-6.5 place-items-center rounded-[0.4375rem] bg-brand px-1.5 text-sm font-medium text-white">{tasks.length}</span>}>
      {error && <div className="py-4"><Problem>{explain(error)}</Problem></div>}
      {askSignIn && <div className="py-4"><p className="text-muted">Sign in to see what waits for approval. One free signature.</p><Button className="mt-3.5" onClick={signIn} disabled={isPending}><KeyRound aria-hidden="true" />{isPending ? "Sign in your wallet" : "Sign in"}</Button></div>}
      {tasks.length > 0 ? (
        <ul>
          {tasks.map((task) => (
            <li key={task.key} className="border-t border-line first:border-0"><Link to={task.to} onClick={link(task.to, "match")} className="task">
              <span className="min-w-0 flex-1"><span className="task-title block leading-snug font-medium wrap-anywhere">{task.title}</span><span className="block text-sm text-muted">{task.note}</span></span>
              <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" />
            </Link></li>
          ))}
        </ul>
      ) : !askSignIn && !error && <p className="py-4 text-muted" role="status">{loading ? "Checking" : "Nothing waits for you."}</p>}
    </Group>
  );
}
