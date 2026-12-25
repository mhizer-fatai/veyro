import type { CSSProperties, ReactNode } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { runStatus, toneOf, type Approval, type RunState } from "../lib/payroll";
import { useRecords } from "../lib/company";
import { approvalOf } from "../lib/records";
import { useRunStates, type RunListItem } from "../lib/runs";
import { explain } from "../lib/tx";
import { Amount, Blank, Button, buttonLook, Chip, Group, Hero, Problem } from "../ui";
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

/** The newest run, up front, with its amount still locked. */
export function Latest({ run, query = "" }: { run: RunListItem; query?: string }) {
  const [state] = useRunStates([run.id]) ?? [];
  const { data: records } = useRecords();
  const { link } = useGo();
  return (
    <div data-run={run.id} className="latest"><Hero name={<Status run={state} approval={approvalOf(records?.get(run.id))} />} facts={[{ name: "Net pay", value: <span data-part="net"><Amount /></span> }]} action={
      // The link covers the whole card. Any scale would shrink its reach mid-tap and lose the tap.
      <Link to={`/app/run/${run.id}${query}`} onClick={link(`/app/run/${run.id}${query}`, "match")} className={`${buttonLook("light")} mt-3 after:absolute after:inset-0 active:[scale:none]!`}>Open payroll<ArrowRight aria-hidden="true" /></Link>
    }>
      <h2 data-part="title" className="latest-title w-fit leading-tight wrap-anywhere">{run.label}</h2>
      <p className="mt-0.5 text-sm">{fullDate(run.createdAt)}, {people(run.people)}</p>
    </Hero></div>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <Blank><p className="text-2xl leading-tight font-semibold tracking-tight lg:text-3xl">{title}</p><p className="mt-2.5 max-w-sm text-muted">{children}</p></Blank>;
}

export function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="grid justify-items-start gap-4"><Problem>Could not read the network. {explain(error)}</Problem><Button kind="quiet" onClick={retry}>Try again</Button></div>;
}
