import { ChevronRight, FileText, Plus, Users, type LucideIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Link } from "react-router";
import type { Address, Hex } from "viem";
import { useConnection } from "wagmi";
import { useAccount, useGetPaid, useNames, usePeople, useRecords, useSuppliers } from "../lib/account";
import { byMonth, type Payment, type Task } from "../lib/dashboard";
import { INVOICE } from "../lib/invoices";
import { formatAmount, RUN, runSteps, shorten } from "../lib/payroll";
import { addOrUndefined, useAmounts, useBudgetCapSet, useFunds, useInvoices, useRuns, useRunStates, useTotals, type Invoice, type RunListItem } from "../lib/runs";
import { reviewOf } from "../lib/records";
import { useSession } from "../lib/session";
import { explain } from "../lib/tx";
import { useVaults } from "../lib/vaults";
import { Amount, buttonLook, Chip, Group, Page, Problem, Step, Title } from "../ui";
import { linkLook, LockHead } from "../ui/Access";
import { useGo } from "../ui/motion";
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
  const { link } = useGo();
  const [picked, setPicked] = useState<Account["key"]>("payroll");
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

  const accounts: Account[] = [
    ...(pays.payroll ? [{ key: "payroll", pays: "people", name: "Payroll", icon: Users, to: "/app/funds", left: funds.left, owed: owedRuns, open: openRuns.length } as const] : []),
    ...(pays.bills ? [{ key: "bills", pays: "suppliers", name: "Bills", icon: FileText, to: "/app/funds?for=bills", left: bank.left, owed: bills.sum(openBills.map((invoice) => invoice.net)), open: openBills.length } as const] : []),
  ];
  const account = accounts.find((one) => one.key === picked) ?? accounts[0]!;

  return (
    <Page head={<LockHead title="Dashboard" action={<div className="flex gap-2">{pays.bills && <NewBillLink />}{pays.payroll && <NewPayrollLink />}</div>} />}>
      {failed && <div className="mb-5"><ReadError error={failed.error} retry={failed.refetch} /></div>}
      <div className="dash">
        <SetUp pays={pays} funded={funds.count > 0} />
        <Total accounts={accounts} />
        <section className="tray">
          <div className="tray-head"><h2>Accounts</h2><Incoming /></div>
          <div className="accounts" role="group" aria-label="Pick an account">
            {accounts.map((one) => <AccountCard key={one.key} account={one} picked={one.key === account.key} pick={() => setPicked(one.key)} />)}
          </div>
        </section>
        <section className="tray" aria-label={`${account.name} account`}>
          <div className="tray-head"><h2>{account.name}</h2><Link to={account.to} onClick={link(account.to, "next")} className={`inline-flex h-11 items-center text-[0.9375rem] ${linkLook}`}>Add funds</Link></div>
          <div key={account.key} className="detail" style={{ "--account": inks[account.key] } as CSSProperties}>
            <Months payments={payments.filter((one) => one.to === account.pays)} />
            {account.key === "payroll" ? <NextPayroll runs={runs} query={query} /> : <Owed bills={openBills} read={bills.read} />}
          </div>
        </section>
        <Payables runs={runs} invoices={invoices} query={query} net={{ run: (id) => nets.get(id), invoice: bills.read }} left={{ payroll: funds.left, bills: bank.left }} />
      </div>
      {hidden > 0 && <p className="mt-4 text-sm text-muted">{hidden} {hidden === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
    </Page>
  );
}

type Account = { key: "payroll" | "bills"; pays: Payment["to"]; name: string; icon: LucideIcon; to: string; left?: bigint; owed?: bigint; open: number };

/** Each account keeps its color, in the bar and in its months. */
const inks = { payroll: "var(--color-brand)", bills: "var(--color-blue)" };

/** What is missing in an account for everything open. Payroll and bills cannot cover for each other. */
const shortOf = ({ left, owed }: Account) => (left === undefined || owed === undefined ? undefined : owed > left ? owed - left : 0n);

/** All the money in one figure, and under it what that money is already meant for. While amounts are locked the bar is one plain color, so its shape tells nothing. */
function Total({ accounts }: { accounts: Account[] }) {
  const all = (pick: (one: Account) => bigint | undefined) => accounts.reduce<bigint | undefined>((sum, one) => addOrUndefined(sum, pick(one)), 0n);
  const left = all((one) => one.left), short = all(shortOf);
  const covered = (one: Account) => (one.left === undefined || one.owed === undefined ? undefined : one.owed < one.left ? one.owed : one.left);
  const free = all((one) => { const used = covered(one); return used === undefined || one.left === undefined ? undefined : one.left - used; });
  const pieces = [...accounts.map((one) => ({ name: `${one.name} to pay`, ink: inks[one.key], value: one.owed, size: covered(one) })), { name: "Left after", ink: "var(--color-green)", value: free, size: free }];
  const known = left !== undefined && left > 0n && pieces.every((one) => one.size !== undefined);
  return (
    <section className="total" data-part="block">
      <div className="total-card glass">
        <h2>Available, cUSDC</h2>
        <p className="total-figure" style={{ "--length": left === undefined ? 0 : formatAmount(left).length } as CSSProperties}><Amount value={left} /></p>
        <div className="ticks" aria-hidden="true">{known ? pieces.map((one) => one.size ? <i key={one.name} style={{ "--part": Number(one.size), "--ink": one.ink } as CSSProperties} /> : null) : <i style={{ "--part": 1, "--ink": "var(--color-field)" } as CSSProperties} />}</div>
        <dl className="total-parts">
          {pieces.map((one) => <div key={one.name}><dt><i className="swatch" style={{ "--ink": known ? one.ink : "var(--color-field)" } as CSSProperties} aria-hidden="true" />{one.name}</dt><dd><Amount value={one.value} /></dd></div>)}
          {!!short && <div className="text-red"><dt><i className="swatch" style={{ "--ink": "currentColor" } as CSSProperties} aria-hidden="true" />Short by</dt><dd><Amount value={short} /></dd></div>}
        </dl>
      </div>
    </section>
  );
}

/** One account. Picking it turns the part below to it. */
function AccountCard({ account, picked, pick }: { account: Account; picked: boolean; pick: () => void }) {
  const { icon: Icon, name, left, open, key } = account, short = shortOf(account);
  const thing = key === "payroll" ? "payroll" : "bill";
  return (
    <button type="button" className="account" aria-pressed={picked} onClick={pick}>
      <span className="account-top"><Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />{name}{open > 0 && short !== undefined && <Chip tone={short ? "red" : "green"}>{short ? "Short" : "Covered"}</Chip>}</span>
      <span className="account-left"><Amount value={left} /></span>
      <span className="text-sm text-muted">{open ? `${open} open ${open === 1 ? thing : `${thing}s`}` : `No open ${thing}s`}</span>
    </button>
  );
}

const monthShort = new Intl.DateTimeFormat("en-GB", { month: "short" });
const monthLong = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });
const BLOCKS = 10;

/** The last six months of an account in blocks: what people or suppliers received, with the tax kept back on top. Picking a month shows its figures. */
function Months({ payments }: { payments: Payment[] }) {
  const paid = new Map(byMonth(payments).map((month) => [month.key, month]));
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const day = new Date(now.getFullYear(), now.getMonth() - 5 + i, 15), key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
    const month = paid.get(key) ?? { key, people: 0n, suppliers: 0n, tax: 0n };
    return { key, day, net: addOrUndefined(month.people, month.suppliers), tax: month.tax, count: paid.has(key) };
  });
  const latest = months.map((month) => month.count).lastIndexOf(true);
  const [picked, setPicked] = useState<number | null>(null);
  const at = picked ?? (latest < 0 ? 5 : latest), month = months[at]!;
  const sum = (one: (typeof months)[number]) => Number(addOrUndefined(one.net, one.tax) ?? 0n);
  const most = Math.max(...months.map(sum), 1);
  const facts = [{ name: "Paid out", ink: "var(--account)", value: month.net }, { name: "Tax withheld", ink: "var(--color-gold)", value: month.tax }];
  return (
    <div className="months">
      <h3>{monthLong.format(month.day)}</h3>
      <dl className="months-facts">{facts.map((one) => <div key={one.name}><dt><i className="swatch" style={{ "--ink": one.ink } as CSSProperties} aria-hidden="true" />{one.name}</dt><dd><Amount value={one.value} /></dd></div>)}</dl>
      <div className="months-bars" role="group" aria-label="Pick a month">
        {months.map((one, i) => {
          const high = sum(one) ? Math.max(1, Math.round((sum(one) / most) * BLOCKS)) : 0;
          const tax = high > 1 && one.tax ? Math.max(1, Math.round((Number(one.tax) / sum(one)) * high)) : 0;
          return (
            <button key={one.key} type="button" aria-pressed={i === at} aria-label={monthLong.format(one.day)} onClick={() => setPicked(i)}>
              <span className="blocks" aria-hidden="true">{Array.from({ length: BLOCKS }, (_, b) => <i key={b} data-ink={b < high - tax ? "net" : b < high ? "tax" : undefined} />)}</span>
              {monthShort.format(one.day)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The oldest payroll that is still open, how far it has come, and who cannot be in one yet. */
function NextPayroll({ runs, query }: { runs: RunListItem[]; query: string }) {
  const states = useRunStates(runs.map((run) => run.id));
  const { data: records } = useRecords();
  const waiting = usePeople().data?.filter((one) => one.claimStatus !== "CLAIMED").length ?? 0;
  const { link } = useGo();
  const open = runs.filter((_, i) => { const status = states?.[i]?.status; return status === RUN.CREATED || status === RUN.CERTIFIED; });
  const run = [...open].sort((a, b) => a.createdAt - b.createdAt)[0], state = states?.find((one) => one.id === run?.id);
  const steps = run && state ? runSteps(state, reviewOf(records?.get(run.id))) : [], now = steps.findIndex((step) => !step.done), to = `/app/run/${run?.id}${query}`;
  return (
    <div className="next">
      <h3>Next payroll</h3>
      {run && state ? (
        <>
          <p className="mt-1 truncate text-lg font-medium"><Link to={to} onClick={link(to, "match")} className="underline-offset-4 hover:underline">{run.label}</Link></p>
          <p className="text-sm text-muted">Created {fullDate(run.createdAt)}, {run.people} {run.people === 1 ? "person" : "people"}</p>
          <ol className="track">{steps.map((step, i) => <li key={step.name} data-done={step.done ? "" : undefined} aria-current={i === now ? "step" : undefined}><Step done={step.done} />{step.name}</li>)}</ol>
        </>
      ) : <p className="mt-1 text-muted">{runs.length > 0 && !states ? "Reading the network" : "No open payroll."}</p>}
      {waiting > 0 && <p className="next-foot"><Link to="/app/employees" onClick={link("/app/employees", "next")} className={linkLook}>{waiting} pending {waiting === 1 ? "claim" : "claims"}</Link>, cannot be paid yet</p>}
    </div>
  );
}

/** What each supplier is still owed, over all its open bills. */
function Owed({ bills, read }: { bills: Invoice[]; read: (handle: Hex) => bigint | undefined }) {
  const nameOf = useNames();
  const { link } = useGo();
  const owed = new Map<Address, { count: number; net?: bigint }>();
  for (const bill of bills) {
    const one = owed.get(bill.vendor) ?? { count: 0, net: 0n };
    owed.set(bill.vendor, { count: one.count + 1, net: addOrUndefined(one.net, read(bill.net)) });
  }
  const list = [...owed], shown = list.slice(0, 4);
  return (
    <div className="next">
      <h3>Owed to suppliers</h3>
      {list.length === 0 ? <p className="mt-1 text-muted">No open bills.</p> : (
        <dl className="owed">{shown.map(([vendor, one]) => <div key={vendor}><dt><span className="block truncate font-medium">{nameOf(vendor) ?? shorten(vendor)}</span><span className="block text-sm text-muted">{one.count} {one.count === 1 ? "bill" : "bills"}</span></dt><dd><Amount value={one.net} /></dd></div>)}</dl>
      )}
      <p className="next-foot"><Link to="/app/bills" onClick={link("/app/bills", "next")} className={linkLook}>Open bills</Link>{list.length > shown.length && `, ${list.length - shown.length} more ${list.length - shown.length === 1 ? "supplier" : "suppliers"}`}</p>
    </div>
  );
}

/** Shows only while another business still has to pay this one. */
function Incoming() {
  const { data } = useGetPaid();
  const { link } = useGo();
  const open = data?.filter((one) => one.status === "APPROVED").length;
  if (!open) return null;
  return <Link to="/app/get-paid" onClick={link("/app/get-paid", "next")} className={`inline-flex h-11 items-center text-[0.9375rem] ${linkLook}`}>{open} incoming {open === 1 ? "bill" : "bills"}</Link>;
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
