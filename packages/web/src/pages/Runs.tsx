import { useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { Link } from "react-router";
import { useConnection } from "wagmi";
import { runStatus, toneOf, RUN, type Review, type RunState } from "../lib/payroll";
import { useRecords } from "../lib/account";
import { reviewOf } from "../lib/records";
import { useRuns, useRunStates, useTotals, type RunListItem } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain } from "../lib/tx";
import { useVaults } from "../lib/vaults";
import { Amount, Blank, Button, buttonLook, Chip, Group, Page, Problem } from "../ui";
import { LockHead } from "../ui/Access";
import { useGo } from "../ui/motion";

const part = (options: Intl.DateTimeFormatOptions) => { const format = new Intl.DateTimeFormat("en-GB", options); return (seconds: number) => format.format(seconds * 1000); };
export const shortDate = part({ day: "numeric", month: "short" });
export const fullDate = part({ day: "numeric", month: "short", year: "numeric" });
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Where a run stands. */
function Status({ run, review }: { run?: RunState; review: Review }) {
  if (!run) return <span>–</span>;
  const name = runStatus(run, review);
  return <Chip tone={toneOf(name)}>{name}</Chip>;
}

/** The day a run was created, on a small copy of its card. */
export function DateCard({ at }: { at: number }) {
  return <time dateTime={new Date(at * 1000).toISOString()} title={fullDate(at)} data-part="block" className="date-card">{shortDate(at)}</time>;
}

/** Payrolls, newest first. `net` adds the pay column. */
export function RunList({ runs, query = "", title = "Payroll", net, action }: { runs: RunListItem[]; query?: string; title?: string; net?: (id: string) => bigint | undefined; action?: ReactNode }) {
  const states = useRunStates(runs.map((run) => run.id));
  const { data: records } = useRecords();
  const { link } = useGo();
  const cols = { "--cols": net ? "10.5rem 6.5rem" : "10.5rem 1.25rem" } as CSSProperties;
  return (
    <Group title={title} action={action}>
      <div className="cols cols-head" style={cols} aria-hidden="true"><span>Name</span><span>Status</span>{net && <span className="text-right">Net, cUSDC</span>}</div>
      {runs.length === 0 && <p className="py-5 text-muted">Nothing here.</p>}
      <ul>
        {runs.map((run, i) => (
          <li key={run.id} className="border-t border-line first:border-0">
            <Link to={`/app/run/${run.id}${query}`} onClick={link(`/app/run/${run.id}${query}`, "match")} data-run={run.id} className="cols group min-h-18 py-3" style={cols}>
              <DateCard at={run.createdAt} />
              <span className="min-w-0">
                <span data-part="title" className="block w-fit max-w-full truncate font-medium underline-offset-4 group-hover:underline">{run.label}</span>
                <span className="hidden text-sm text-muted sm:block">{people(run.people)}</span>
                <span className="mt-1 block sm:hidden"><Status run={states?.[i]} review={reviewOf(records?.get(run.id))} /></span>
              </span>
              <span className="hidden sm:block"><Status run={states?.[i]} review={reviewOf(records?.get(run.id))} /></span>
              {net ? <span data-part="net" className="text-right font-medium"><span className="sr-only">Net pay </span><Amount value={net(run.id)} /></span> : <ChevronRight className="size-5 text-muted" aria-hidden="true" />}
            </Link>
          </li>
        ))}
      </ul>
    </Group>
  );
}

const tabs = ["All", "Open", "Paid", "Cancelled"] as const;
const tabOf = (status?: number) => (status === RUN.EXECUTED ? "Paid" : status === RUN.CANCELLED ? "Cancelled" : "Open");

/** Every payroll, newest first. */
export function Payroll() {
  const { address } = useConnection();
  const session = useSession();
  const { vault } = useVaults();
  const [tab, setTab] = useState<(typeof tabs)[number]>("All");
  const list = useRuns();
  const runs = list.data ?? [];
  const states = useRunStates(runs.map((run) => run.id)) ?? [];
  const totals = useTotals(address, session.unlocked, states);
  const nets = new Map(states.map((state) => [state.id as string, totals.read(state.totalNet)]));
  const kind = new Map(states.map((state) => [state.id as string, tabOf(state.status)]));
  const inTab = (name: string) => (name === "All" ? runs : runs.filter((run) => kind.get(run.id) === name));
  const shown = inTab(tab);
  const query = `?view=private${vault ? `&vault=${vault}` : ""}`;
  return (
    <Page head={<LockHead title="Payroll" canUnlock={runs.length > 0} action={<NewPayrollLink />} />}>
      {list.isError ? <ReadError error={list.error} retry={list.refetch} />
        : list.isPending ? <p className="text-muted" role="status">Reading payroll from BNB testnet</p>
        : runs.length === 0 ? <Empty title="No payroll yet">Create the first one. Pay is encrypted in this browser before it is sent.</Empty>
        : <RunList title="Payrolls" runs={shown} query={query} net={(id) => nets.get(id)} action={
          <div className="tabs" role="group" aria-label="Show payrolls">{tabs.map((name) => <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>{name}<span className="num">{inTab(name).length}</span></button>)}</div>
        } />}
    </Page>
  );
}

export function NewPayrollLink() {
  const { link } = useGo();
  return <Link to="/app/new" onClick={link("/app/new", "match")} className={buttonLook()}><Plus aria-hidden="true" />New payroll</Link>;
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <Blank><p className="text-2xl leading-tight font-semibold tracking-tight lg:text-3xl">{title}</p><p className="mt-2.5 max-w-sm text-muted">{children}</p></Blank>;
}

export function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="grid justify-items-start gap-4"><Problem>Could not read the network. {explain(error)}</Problem><Button kind="quiet" onClick={retry}>Try again</Button></div>;
}
