import type { ReactNode } from "react";
import { ArrowRight, CalendarDays, ChevronRight, CircleAlert, CircleCheck, CircleX, Clock, Scale, type LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { runStatus } from "../lib/payroll";
import { useRuns, useRunStates, type RunListItem } from "../lib/runs";
import { explain } from "../lib/tx";
import { Amount, Blank, Box, Button, buttonLook, Hero, Page, Problem, Title } from "../ui";
import { useGo } from "../ui/motion";

const part = (options: Intl.DateTimeFormatOptions) => { const format = new Intl.DateTimeFormat("en-GB", options); return (seconds: number) => format.format(seconds * 1000); };
const month = part({ month: "short" });
const day = part({ day: "numeric" });
const fullDate = part({ day: "numeric", month: "short", year: "numeric" });
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

const statusIcon = { "Payment sent": CircleCheck, "Ready to pay": Clock, "Budget check": Scale, "Over cap": CircleAlert, Cancelled: CircleX } as Record<string, LucideIcon>;

export function Status({ name }: { name?: string }) {
  if (!name) return <span className="text-muted">–</span>;
  const Icon = statusIcon[name] ?? Clock;
  return <span className="inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap"><Icon className="size-4.5 shrink-0" aria-hidden="true" />{name}</span>;
}

/** The day a run was created, as a calendar leaf. */
function DateLeaf({ at }: { at: number }) {
  return (
    <time dateTime={new Date(at * 1000).toISOString()} title={fullDate(at)} data-part="block" className="block w-12 shrink-0 overflow-hidden rounded-xl bg-white text-center">
      <span className="block bg-brand text-xs leading-5 font-semibold text-white">{month(at)}</span>
      <span className="block font-display text-xl leading-8 font-semibold tracking-tight">{day(at)}</span>
    </time>
  );
}

export function RunList({ runs, query = "" }: { runs: RunListItem[]; query?: string }) {
  const states = useRunStates(runs.map((run) => run.id));
  const { link } = useGo();
  return (
    <Box>
      <ul>
        {runs.map((run, i) => (
          <li key={run.id} className="border-t border-line first:border-0">
            <Link to={`/run/${run.id}${query}`} onClick={link(`/run/${run.id}${query}`, "match")} data-run={run.id} className="group flex min-h-21 items-center gap-3.5 py-3.5">
              <DateLeaf at={run.createdAt} />
              <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
                <span className="block min-w-0 flex-1">
                  <span data-part="title" className="block w-fit max-w-full truncate font-display text-[1.0625rem] font-semibold tracking-[-0.015em] underline-offset-4 group-hover:underline">{run.label}</span>
                  <span className="hidden text-sm text-muted sm:block">{people(run.people)}</span>
                </span>
                <Status name={states?.[i] && runStatus(states[i])} />
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </Box>
  );
}

/** The newest run, up front. Its amount stays hidden here: this page is public. */
function Latest({ run }: { run: RunListItem }) {
  const [state] = useRunStates([run.id]) ?? [];
  const { link } = useGo();
  return (
    <div data-run={run.id}><Hero icon={CalendarDays} name="Latest payroll" parts={[{ name: "Net pay", value: <span data-part="net"><Amount /></span> }, { name: "Paying", value: people(run.people) }]}>
      <h2 data-part="title" className="w-fit max-w-full text-[1.75rem] leading-tight wrap-anywhere">{run.label}</h2>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1"><Status name={state && runStatus(state)} /><span className="text-sm">{fullDate(run.createdAt)}</span></div>
      {/* The link covers the whole block. Any scale would shrink its reach mid-tap and lose the tap. */}
      <Link to={`/run/${run.id}`} onClick={link(`/run/${run.id}`, "match")} className={`${buttonLook("light")} mt-5 after:absolute after:inset-0 active:[scale:none]!`}>Open payroll<ArrowRight aria-hidden="true" /></Link>
    </Hero></div>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <Blank><p className="font-display text-2xl leading-tight font-semibold tracking-tight">{title}</p><p className="mt-2.5 max-w-sm text-muted">{children}</p></Blank>;
}

export function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="grid justify-items-start gap-4"><Problem>Could not read the network. {explain(error)}</Problem><Button kind="quiet" onClick={retry}>Try again</Button></div>;
}

export function Runs() {
  const runs = useRuns();
  const head = <Title>Payroll</Title>;
  if (runs.isPending) return <Page head={head}><p className="text-muted" role="status">Reading payroll from BNB testnet</p></Page>;
  if (runs.isError) return <Page head={head}><ReadError error={runs.error} retry={runs.refetch} /></Page>;
  const [latest, ...earlier] = runs.data ?? [];
  if (!latest) return <Page head={head}><Empty title="No payroll has run yet">Runs appear here once the company creates one. Anyone can open a run. Only approved people can read the amounts.</Empty></Page>;
  return (
    <Page head={head} aside={<Latest run={latest} />}>
      {earlier.length > 0 && <><h2 className="mb-3 text-lg lg:sr-only">Earlier</h2><RunList runs={earlier} /></>}
    </Page>
  );
}
