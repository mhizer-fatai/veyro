import { ChevronRight, KeyRound, LockOpen, Plus } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import { getAddress, type Address, type Hex } from "viem";
import { useConnection } from "wagmi";
import { hasServer } from "../lib/api";
import { roleNames, useCompany, useLog, useNames, usePeople, useRecords, useSignIn, useTeam } from "../lib/company";
import { joinNews, logNews, runTask, type News, type Task } from "../lib/dashboard";
import { formatAmount, RUN, shorten } from "../lib/payroll";
import { approvalOf } from "../lib/records";
import { useBudgetCapSet, useChainNews, useCompanyRole, useFunds, useMyRuns, useReadable, useRuns, useRunStates, useTotals, type RunListItem } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain } from "../lib/tx";
import { Amount, Box, Button, buttonLook, Countdown, Hero, Page, Problem, Title } from "../ui";
import { useGo } from "../ui/motion";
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
  if (runs.length === 0) return <Box className="py-5"><h2 className="text-lg">Payroll runs</h2><p className="mt-1 text-muted">Each payroll you create appears here.</p></Box>;
  return (
    <div>
      <RunList title="Payroll runs" runs={all ? runs : runs.slice(0, LONG)} net={net} />
      {!all && runs.length > LONG && <button type="button" onClick={() => setAll(true)} className="mt-1 h-11 px-5 font-semibold text-brand underline-offset-4 hover:underline sm:px-6">Show all {runs.length}</button>}
    </div>
  );
}

function OwnerView({ address, runs }: { address: Address; runs: RunListItem[] }) {
  const session = useSession();
  const { link } = useGo();
  const states = useRunStates(runs.map((run) => run.id));
  const funds = useFunds(address, session.unlocked);
  const totals = useTotals(address, session.unlocked, states ?? []);
  const nets = new Map((states ?? []).map((state) => [state.id as string, totals.read(state.totalNet)]));
  const checked = states?.findIndex((state) => state.budgetCertified) ?? -1;
  // The oldest payroll that can still be paid comes next.
  const next = runs.filter((_, i) => { const s = states?.[i]; return s && (s.status === RUN.CREATED || s.status === RUN.CERTIFIED) && !(s.budgetCertified && !s.budgetPassed); }).at(-1);
  const failed = funds.error ? funds : totals.error ? totals : null;

  return (
    <Page head={
      <>
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <Title>Dashboard</Title>
          {session.unlocked ? <p className="flex h-11 items-center gap-3 text-sm text-muted"><span>Locks in <Countdown endsAt={session.endsAt} /></span><button type="button" className="h-11 font-semibold text-brand underline-offset-4 hover:underline" onClick={session.lock}>Lock now</button></p>
            : <Button kind="quiet" onClick={session.unlock} disabled={session.isUnlocking}>{session.isUnlocking ? "Sign in your wallet" : <><LockOpen aria-hidden="true" />Unlock amounts</>}</Button>}
        </div>
        {session.error && <div className="mt-3"><Problem>{explain(session.error)}</Problem></div>}
      </>
    }>
      {failed && <div className="mb-5"><ReadError error={failed.error} retry={failed.refetch} /></div>}
      <div className="dash">
        <div data-card="/app/funds">
          <Hero name="Left for payroll, cUSDC" facts={next && [{ name: `${next.label} needs`, value: <Amount value={nets.get(next.id)} /> }]} action={<Link to="/app/funds" onClick={link("/app/funds", "match")} className={`${buttonLook("light")} mt-3`}><Plus aria-hidden="true" />Add funds</Link>}>
            <p data-part="net" className="hero-figure w-fit" style={{ "--length": funds.left === undefined ? 0 : formatAmount(funds.left).length } as CSSProperties}><Amount value={funds.left} /></p>
          </Hero>
        </div>
        <div className="dash-side"><NeedsYou runs={runs} left={funds.left} nets={nets} /><Activity /></div>
        <Box>
          <dl className="figures">
            <Figure name="Paid to people"><Amount value={funds.spent} /></Figure>
            <Figure name="Tax withheld"><Amount value={totals.tax} /></Figure>
            <Figure name="Cap per payroll" note={checked >= 0 ? `Last check: ${states![checked]!.budgetPassed ? "under" : "over"} cap` : undefined}>{totals.capSet === false ? "Not set" : <Amount value={totals.cap} />}</Figure>
          </dl>
        </Box>
        <RunsBox runs={runs} net={(id) => nets.get(id)} />
      </div>
      {funds.hiddenDeposits > 0 && <p className="mt-4 text-sm text-muted">{funds.hiddenDeposits} {funds.hiddenDeposits === 1 ? "deposit" : "deposits"} from other wallets not counted. You cannot read them.</p>}
    </Page>
  );
}

function Figure({ name, note, children }: { name: string; note?: string; children: ReactNode }) {
  return <div><dt className="text-sm text-muted">{name}</dt><dd><span className="num block font-display text-xl leading-tight font-semibold">{children}</span>{note && <span className="mt-0.5 block text-sm whitespace-nowrap text-muted">{note}</span>}</dd></div>;
}

/** Approvers and payroll makers. The chain gives them no amounts, so they get no figures. */
function TeamView({ runs }: { runs: RunListItem[] }) {
  const [latest] = runs;
  return (
    <Page head={<Title>Dashboard</Title>}>
      <div className="dash">
        {latest ? <Latest run={latest} /> : <RunsBox runs={runs} />}
        <div className="dash-side"><NeedsYou runs={runs} /><Activity /></div>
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
  const head = <Title>Dashboard</Title>;
  const error = mine.error ?? readable.error;
  if (address && error) return <Page head={head}><ReadError error={error} retry={() => (mine.error ? mine.refetch() : readable.refetch())} /></Page>;
  if (address && (mine.isLoading || (runs.length > 0 && !states) || readable.isLoading)) return <Page head={head}><Hero name={<span role="status">Looking for your payrolls</span>}>{null}</Hero></Page>;
  if (isAuditor && shared.length === 0) return <Page head={head}><Empty title="No payroll is shared with you yet">The company shares each payroll by itself. It appears here once they do.</Empty></Page>;
  const show = shared.length > 0 ? shared : mine.runs.length > 0 ? mine.runs : runs;
  const [latest, ...earlier] = show;
  if (!latest) return <Page head={head}><Empty title="No payroll has run yet">Runs appear here once the company creates one. Anyone can open a run. Only approved people can read the amounts.</Empty></Page>;
  const query = show === runs ? "" : "?view=private";
  return (
    <Page head={head}>
      <Latest run={latest} query={query} />
      {earlier.length > 0 && <div className="mt-3 lg:mt-4"><RunList title={show === shared ? "Also shared with you" : show === runs ? "Earlier" : "Earlier payslips"} runs={earlier} query={query} /></div>}
    </Page>
  );
}

/** What waits for this person, most urgent first. Each line opens the page where they do it. */
function NeedsYou({ runs, left, nets }: { runs: RunListItem[]; left?: bigint; nets?: Map<string, bigint | undefined> }) {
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
      const role = company?.role === "OWNER" || company?.role === "APPROVER" || company?.role === "OPS_ADMIN" ? company.role : undefined;
      const task = state && runTask(run, state, { isOwner, role, isMine: !!record && record.createdBy === login?.userId, approval: hasServer ? approvalOf(record) : "off", short: left !== undefined && need !== undefined && need > left ? need - left : undefined });
      return task ? [task] : [];
    }).reverse() : []),
  ];
  const error = signInError ?? mine.error ?? records.error;
  const loading = !states && runs.length > 0 || (!!login && (mine.isLoading || (!!company && records.isPending)));
  const askSignIn = hasServer && !login;

  return (
    <Box className="py-4.5">
      <h2 className="flex items-baseline justify-between text-lg">Needs you{tasks.length > 0 && <span className="num text-base text-muted">{tasks.length}</span>}</h2>
      {error && <div className="mt-2"><Problem>{explain(error)}</Problem></div>}
      {askSignIn && <div className="mt-1.5 mb-2"><p className="text-muted">Sign in to see which payrolls wait for approval. One free signature.</p><Button className="mt-3.5" onClick={signIn} disabled={isPending}><KeyRound aria-hidden="true" />{isPending ? "Sign in your wallet" : "Sign in"}</Button></div>}
      {tasks.length > 0 ? (
        <ul className="mt-1.5">
          {tasks.map((task) => (
            <li key={task.key} className="border-t border-line first:border-0"><Link to={task.to} onClick={link(task.to, "match")} className="task">
              <span className="min-w-0 flex-1"><span className="task-title block leading-snug font-semibold wrap-anywhere">{task.title}</span><span className="block text-sm text-muted">{task.note}</span></span>
              <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" />
            </Link></li>
          ))}
        </ul>
      ) : !askSignIn && !error && <p className="mt-1.5 text-muted" role="status">{loading ? "Checking" : "Nothing waits for you."}</p>}
    </Box>
  );
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const when = (at: number) => (day.format(at) === day.format(Date.now()) && Date.now() - at < 864e5 ? clock : day).format(at);

/** Who did what. Steps on the chain come from the chain, the rest from the company's log. */
function Activity() {
  const { address } = useConnection();
  const chain = useChainNews();
  const { data: log } = useLog();
  const { data: records } = useRecords();
  const { data: runs } = useRuns();
  const { data: team } = useTeam();
  const nameOf = useNames();
  const runName = (recordId: string) => { const record = [...(records?.values() ?? [])].find((r) => r.id === recordId); return runs?.find((run) => run.id.toLowerCase() === record?.onchainRunId)?.label; };
  /** A name, or a role that only one person has, or the address. */
  const label = (wallet: string) => {
    const role = team?.find((m) => m.walletAddress.toLowerCase() === wallet.toLowerCase())?.role;
    return nameOf(wallet) ?? (role && team!.filter((m) => m.role === role).length === 1 ? roleNames[role] : undefined) ?? shorten(getAddress(wallet));
  };
  const news = joinNews(chain, logNews(log ?? [], runName, nameOf)).slice(0, LONG);
  const who = ({ who }: News) => who && (who.toLowerCase() === address?.toLowerCase() ? "You" : label(who));
  if (news.length === 0) return null;
  return (
    <Box className="order-1 py-4.5">
      <h2 className="text-lg">Recent activity</h2>
      <ul className="mt-1">
        {news.map((item) => (
          <li key={item.key} className="flex items-baseline justify-between gap-4 py-2 leading-snug"><span className="min-w-0 wrap-anywhere">{who(item) && <span className="font-semibold">{who(item)} </span>}{item.text}</span><time dateTime={new Date(item.at).toISOString()} className="num shrink-0 text-sm text-muted">{when(item.at)}</time></li>
        ))}
      </ul>
    </Box>
  );
}
