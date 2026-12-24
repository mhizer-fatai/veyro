import type { ReactNode } from "react";
import { Link } from "react-router";
import { useRuns, type RunListItem } from "../lib/runs";
import { explain } from "../lib/tx";
import { Button, Problem, Sheet, Title } from "../ui";

const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function RunList({ runs, query = "" }: { runs: RunListItem[]; query?: string }) {
  return (
    <Sheet>
      <ul>
        {runs.map((run) => (
          <li key={run.id} className="border-t border-line first:border-0">
            <Link to={`/run/${run.id}${query}`} className="group flex min-h-18 items-center gap-4 py-3">
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold underline-offset-4 group-hover:underline">{run.label}</span><span className="block text-sm text-muted">{date.format(run.createdAt * 1000)}</span></span>
              <span className="shrink-0 text-muted">{run.people} {run.people === 1 ? "person" : "people"}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Sheet>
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
    <main className="pt-4 sm:pt-8">
      <Title>Payroll</Title>
      <div className="mt-6">
        {runs.isPending ? <p className="text-muted" role="status">Reading payroll from BNB testnet</p>
          : runs.isError ? <ReadError error={runs.error} retry={runs.refetch} />
          : runs.data.length === 0 ? <Empty title="No payroll has run yet">Runs appear here once the company creates one. Anyone can open a run. Only approved people can read the amounts.</Empty>
          : <RunList runs={runs.data} />}
      </div>
    </main>
  );
}
