import type { ReactNode } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { RUN, runStatus, type Approval, type RunState } from "../lib/payroll";
import { useRecords } from "../lib/company";
import { approvalOf } from "../lib/records";
import { useRunStates, type RunListItem } from "../lib/runs";
import { explain } from "../lib/tx";
import { Alert, Amount, Blank, Box, Button, buttonLook, Hero, Problem, Step } from "../ui";
import { useGo } from "../ui/motion";

const part = (options: Intl.DateTimeFormatOptions) => { const format = new Intl.DateTimeFormat("en-GB", options); return (seconds: number) => format.format(seconds * 1000); };
const shortDate = part({ day: "numeric", month: "short" });
const fullDate = part({ day: "numeric", month: "short", year: "numeric" });
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Where a run stands: the word for it, ticked once it is paid. Only the company sees the approval. */
function Status({ run, approval }: { run?: RunState; approval: Approval }) {
  if (!run) return <span>–</span>;
  const name = runStatus(run, approval);
  return <span className="inline-flex items-center gap-2 whitespace-nowrap">{name === "Over cap" ? <Alert /> : <Step done={run.status === RUN.EXECUTED} />}{name}</span>;
}

/** The day a run was created, on a small copy of its card. */
function DateCard({ at }: { at: number }) {
  return <time dateTime={new Date(at * 1000).toISOString()} title={fullDate(at)} data-part="block" className="date-card">{shortDate(at)}</time>;
}

/** Payrolls, newest first. `net` adds the pay column, for the owner. */
export function RunList({ runs, query = "", title, net }: { runs: RunListItem[]; query?: string; title?: string; net?: (id: string) => bigint | undefined }) {
  const states = useRunStates(runs.map((run) => run.id));
  const { data: records } = useRecords();
  const { link } = useGo();
  return (
    <Box>
      {title && <div className="flex items-baseline gap-4 pt-4.5 pb-1 text-sm text-muted"><h2 className="flex-1 text-lg text-ink">{title}</h2>{net && <><span className="hidden w-41 sm:block" aria-hidden="true">Status</span><span className="hidden w-26 text-right sm:block" aria-hidden="true">Net, cUSDC</span></>}</div>}
      <ul>
        {runs.map((run, i) => (
          <li key={run.id} className="border-t border-line first:border-0">
            <Link to={`/app/run/${run.id}${query}`} onClick={link(`/app/run/${run.id}${query}`, "match")} data-run={run.id} className="group flex min-h-21 items-center gap-3.5 py-3.5">
              <DateCard at={run.createdAt} />
              <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
                <span className="block min-w-0 flex-1">
                  <span data-part="title" className="block w-fit max-w-full truncate font-display text-[1.0625rem] font-semibold tracking-[-0.015em] underline-offset-4 group-hover:underline">{run.label}</span>
                  <span className="hidden text-sm text-muted sm:block">{people(run.people)}</span>
                </span>
                <span className={`block text-sm font-medium ${net ? "sm:w-41" : ""}`}><Status run={states?.[i]} approval={approvalOf(records?.get(run.id))} /></span>
                {net && <span data-part="net" className="mt-0.5 block w-fit font-semibold sm:mt-0 sm:w-26 sm:text-right"><span className="sr-only">Net pay </span><Amount value={net(run.id)} /></span>}
              </span>
              {!net && <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" />}
            </Link>
          </li>
        ))}
      </ul>
    </Box>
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
  return <Blank><p className="font-display text-2xl leading-tight font-semibold tracking-tight lg:text-3xl">{title}</p><p className="mt-2.5 max-w-sm text-muted">{children}</p></Blank>;
}

export function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="grid justify-items-start gap-4"><Problem>Could not read the network. {explain(error)}</Problem><Button kind="quiet" onClick={retry}>Try again</Button></div>;
}
