import type { ReactNode } from "react";
import { Link } from "react-router";
import { RUN, runStatus } from "../lib/payroll";
import { useRuns, useRunStates, type RunListItem } from "../lib/runs";
import { explain } from "../lib/tx";
import { Button, Page, Problem, Title } from "../ui";

const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function RunList({ runs, query = "" }: { runs: RunListItem[]; query?: string }) {
  const states = useRunStates(runs.map((run) => run.id));
  return (
    <ul>
      {runs.map((run, i) => {
        const state = states?.[i];
        const status = state && runStatus(state);
        const people = `${run.people} ${run.people === 1 ? "person" : "people"}`;
        return (
          <li key={run.id} className="border-t border-line first:border-0">
            <Link to={`/run/${run.id}${query}`} className="group grid min-h-18 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3 sm:grid-cols-[minmax(0,1fr)_10rem_7rem_5rem] sm:gap-x-6">
              <span className="min-w-0">
                <span className="block truncate font-display text-[1.0625rem] font-semibold tracking-[-0.015em] underline-offset-4 group-hover:underline">{run.label}</span>
                <span className="block text-sm text-muted sm:hidden">{date.format(run.createdAt * 1000)}, {people}</span>
              </span>
              <span className="text-sm whitespace-nowrap sm:text-[0.9375rem]">{status ? <><span className={`stroke mr-2 ${state.status === RUN.EXECUTED ? "done" : ""}`} />{status}</> : <span className="text-muted">–</span>}</span>
              <span className="hidden text-right text-muted sm:block">{date.format(run.createdAt * 1000)}</span>
              <span className="hidden text-right text-muted sm:block">{people}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <><p className="font-display text-xl font-semibold tracking-tight">{title}</p><p className="mt-2 max-w-md text-muted">{children}</p></>;
}

export function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="grid justify-items-start gap-4"><Problem>Could not read the network. {explain(error)}</Problem><Button kind="quiet" onClick={retry}>Try again</Button></div>;
}

export function Runs() {
  const runs = useRuns();
  return (
    <Page head={<Title>Payroll</Title>}>
        {runs.isPending ? <p className="text-muted" role="status">Reading payroll from BNB testnet</p>
          : runs.isError ? <ReadError error={runs.error} retry={runs.refetch} />
          : !runs.data?.length ? <Empty title="No payroll has run yet">Runs appear here once the company creates one. Anyone can open a run. Only approved people can read the amounts.</Empty>
          : <RunList runs={runs.data} />}
    </Page>
  );
}
