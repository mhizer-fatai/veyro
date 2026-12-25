import { useSyncExternalStore, type ReactNode } from "react";
import { ArrowRight, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { RUN, runStatus, runSteps, type Approval, type RunState } from "../lib/payroll";
import { useRecords } from "../lib/company";
import { approvalOf } from "../lib/records";
import { useRuns, useRunStates, type RunListItem } from "../lib/runs";
import { explain } from "../lib/tx";
import { Alert, Amount, Blank, Box, Button, buttonLook, Hero, Page, Problem, Strokes, Title } from "../ui";
import type { ArtName } from "../ui/art";
import { Deck } from "../ui/Deck";
import { useGo } from "../ui/motion";

const part = (options: Intl.DateTimeFormatOptions) => { const format = new Intl.DateTimeFormat("en-GB", options); return (seconds: number) => format.format(seconds * 1000); };
const shortDate = part({ day: "numeric", month: "short" });
const fullDate = part({ day: "numeric", month: "short", year: "numeric" });
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** Before a payment people wait in line. After it a man reads his payslip. */
export const pictureOf = (run?: RunState): "slip" | "queue" | undefined => run && (run.status === RUN.EXECUTED ? "slip" : "queue");

/** Where a run stands: created, approved, under the cap, paid. One stroke for each, then the word for it. Only the company sees the approval. */
function Status({ run, approval }: { run?: RunState; approval: Approval }) {
  if (!run) return <span>–</span>;
  const name = runStatus(run, approval);
  const steps = runSteps(run, approval).map((step) => step.done && run.status !== RUN.CANCELLED);
  return <span className="inline-flex items-center gap-2 whitespace-nowrap">{name === "Over cap" ? <Alert /> : <Strokes steps={steps} />}{name}</span>;
}

/** The day a run was created, on a small copy of its card. */
function DateCard({ at }: { at: number }) {
  return <time dateTime={new Date(at * 1000).toISOString()} title={fullDate(at)} data-part="block" className="date-card">{shortDate(at)}</time>;
}

export function RunList({ runs, query = "" }: { runs: RunListItem[]; query?: string }) {
  const states = useRunStates(runs.map((run) => run.id));
  const { data: records } = useRecords();
  const { link } = useGo();
  return (
    <Box>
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
                <span className="text-sm font-medium"><Status run={states?.[i]} approval={approvalOf(records?.get(run.id))} /></span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </Box>
  );
}

const wideScreen = () => matchMedia("(min-width: 64rem)");
const watchScreen = (tell: () => void) => { const screen = wideScreen(); screen.addEventListener("change", tell); return () => screen.removeEventListener("change", tell); };

/** The newest run, up front. On a wide screen its card spans the page, with a wider picture. Its amount stays hidden here: this page is public. */
function Latest({ run }: { run: RunListItem }) {
  const [state] = useRunStates([run.id]) ?? [];
  const { data: records } = useRecords();
  const { link } = useGo();
  const wide = useSyncExternalStore(watchScreen, () => wideScreen().matches);
  const picture = pictureOf(state);
  return (
    <div data-run={run.id} className="latest"><Hero name={<Status run={state} approval={approvalOf(records?.get(run.id))} />} art={picture && wide ? `${picture}-wide` : picture} facts={[{ name: "Net pay", value: <span data-part="net"><Amount /></span> }]} action={
      // The link covers the whole card. Any scale would shrink its reach mid-tap and lose the tap.
      <Link to={`/app/run/${run.id}`} onClick={link(`/app/run/${run.id}`, "match")} className={`${buttonLook("light")} mt-3 after:absolute after:inset-0 active:[scale:none]!`}>Open payroll<ArrowRight aria-hidden="true" /></Link>
    }>
      <h2 data-part="title" className="latest-title w-fit leading-tight wrap-anywhere">{run.label}</h2>
      <p className="mt-0.5 text-sm">{fullDate(run.createdAt)}, {people(run.people)}</p>
    </Hero></div>
  );
}

export function Empty({ art, title, children }: { art: ArtName; title: string; children: ReactNode }) {
  return <Blank art={art}><p className="font-display text-2xl leading-tight font-semibold tracking-tight lg:text-3xl">{title}</p><p className="mt-2.5 max-w-sm text-muted">{children}</p></Blank>;
}

export function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="grid justify-items-start gap-4"><Problem>Could not read the network. {explain(error)}</Problem><Button kind="quiet" onClick={retry}>Try again</Button></div>;
}

export function Runs() {
  const runs = useRuns();
  const head = <Title>Payroll</Title>;
  if (runs.isPending) return <Page head={head}><div className="latest"><Hero name={<span role="status">Reading payroll from BNB testnet</span>}>{null}</Hero></div></Page>;
  if (runs.isError) return <Page head={head}><ReadError error={runs.error} retry={runs.refetch} /></Page>;
  const [latest, ...earlier] = runs.data ?? [];
  if (!latest) return <Page head={head}><Deck /><Empty art="queue" title="No payroll has run yet">Runs appear here once the company creates one. Anyone can open a run. Only approved people can read the amounts.</Empty></Page>;
  return (
    <Page head={head}>
      <Latest run={latest} />
      <Deck />
      {earlier.length > 0 && <><h2 className="mt-5 mb-3 text-lg lg:mt-8 lg:text-xl">Earlier</h2><RunList runs={earlier} /></>}
    </Page>
  );
}
