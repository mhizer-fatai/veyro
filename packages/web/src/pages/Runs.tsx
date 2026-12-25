import type { CSSProperties, ReactNode } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { Link } from "react-router";
import { useConnection } from "wagmi";
import { runStatus, toneOf, type Approval, type RunState } from "../lib/payroll";
import { useRecords } from "../lib/company";
import { approvalOf } from "../lib/records";
import { useCompanyRole, useRuns, useRunStates, useTotals, type RunListItem } from "../lib/runs";
import { useSession } from "../lib/session";
import { explain } from "../lib/tx";
import { Amount, Blank, Button, buttonLook, Chip, Group, Page, Problem } from "../ui";
import { LockHead } from "../ui/Access";
import { useGo } from "../ui/motion";

const part = (options: Intl.DateTimeFormatOptions) => { const format = new Intl.DateTimeFormat("en-GB", options); return (seconds: number) => format.format(seconds * 1000); };
export const shortDate = part({ day: "numeric", month: "short" });
export const fullDate = part({ day: "numeric", month: "short", year: "numeric" });
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Where a run stands. Only the company sees the approval. */
function Status({ run, approval }: { run?: RunState; approval: Approval }) {
  if (!run) return <span>–</span>;
  const name = runStatus(run, approval);
  return <Chip tone={toneOf(name)}>{name}</Chip>;
}

/** The day a run was created, on a small copy of its card. */
function DateCard({ at }: { at: number }) {
  return <time dateTime={new Date(at * 1000).toISOString()} title={fullDate(at)} data-part="block" className="date-card">{shortDate(at)}</time>;
}

/** Payrolls, newest first. `net` adds the pay column, for the owner. */
export function RunList({ runs, query = "", title = "Payroll", net, action }: { runs: RunListItem[]; query?: string; title?: string; net?: (id: string) => bigint | undefined; action?: ReactNode }) {
  const states = useRunStates(runs.map((run) => run.id));
  const { data: records } = useRecords();
  const { link } = useGo();
  const cols = { "--cols": net ? "10.5rem 6.5rem" : "10.5rem 1.25rem" } as CSSProperties;
  return (
    <Group title={title} action={action}>
      <div className="cols cols-head" style={cols} aria-hidden="true"><span>Name</span><span>Status</span>{net && <span className="text-right">Net, cUSDC</span>}</div>
      <ul>
        {runs.map((run, i) => (
          <li key={run.id} className="border-t border-line first:border-0">
            <Link to={`/app/run/${run.id}${query}`} onClick={link(`/app/run/${run.id}${query}`, "match")} data-run={run.id} className="cols group min-h-18 py-3" style={cols}>
              <DateCard at={run.createdAt} />
              <span className="min-w-0">
                <span data-part="title" className="block w-fit max-w-full truncate font-medium underline-offset-4 group-hover:underline">{run.label}</span>
                <span className="hidden text-sm text-muted sm:block">{people(run.people)}</span>
                <span className="mt-1 block sm:hidden"><Status run={states?.[i]} approval={approvalOf(records?.get(run.id))} /></span>
              </span>
              <span className="hidden sm:block"><Status run={states?.[i]} approval={approvalOf(records?.get(run.id))} /></span>
              {net ? <span data-part="net" className="text-right font-medium"><span className="sr-only">Net pay </span><Amount value={net(run.id)} /></span> : <ChevronRight className="size-5 text-muted" aria-hidden="true" />}
            </Link>
          </li>
        ))}
      </ul>
    </Group>
  );
}

/** Every payroll, newest first. */
export function Payroll() {
  const { address } = useConnection();
  const { isOwner, canCreate } = useCompanyRole(address);
  const session = useSession();
  const list = useRuns();
  const runs = list.data ?? [];
  const states = useRunStates(runs.map((run) => run.id)) ?? [];
  const totals = useTotals(address, isOwner && session.unlocked, states);
  const nets = new Map(states.map((state) => [state.id as string, totals.read(state.totalNet)]));
  return (
    <Page head={<LockHead title="Payroll" canUnlock={isOwner && runs.length > 0} action={canCreate && <NewPayrollLink />} />}>
      {list.isError ? <ReadError error={list.error} retry={list.refetch} />
        : list.isPending ? <p className="text-muted" role="status">Reading payroll from BNB testnet</p>
        : runs.length === 0 ? <Empty title="No payroll yet">{canCreate ? "Create the first one. Pay is encrypted in this browser before it is sent." : "Runs appear here once the company creates one."}</Empty>
        : <RunList title={`${runs.length} ${runs.length === 1 ? "payroll" : "payrolls"}`} runs={runs} {...(isOwner && { query: "?view=private", net: (id: string) => nets.get(id) })} />}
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
