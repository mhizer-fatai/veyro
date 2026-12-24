import { Link } from "react-router";
import { useConnection } from "wagmi";
import { useCompanyRole, useRuns } from "../lib/runs";
import { explain } from "../lib/tx";
import { Button, Problem, Wallet } from "../ui";
import { VAULT } from "../lib/chain";

const link = "inline-flex h-11 items-center rounded-lg bg-brand px-4.5 text-sm font-semibold text-white transition-colors hover:bg-brand-dark";
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function Runs() {
  const { address } = useConnection();
  const { canCreate } = useCompanyRole(address);
  const runs = useRuns();
  return (
    <main className="pt-8">
      <div className="flex min-h-11 items-center justify-between gap-4">
        <h1 className="text-3xl">Payroll</h1>
        {canCreate && <Link to="/new" className={link}>New payroll</Link>}
      </div>
      {runs.isPending ? (
        <p className="mt-10 text-muted" role="status">Reading payroll runs from BNB testnet</p>
      ) : runs.isError ? (
        <div className="mt-10 grid justify-items-start gap-4"><Problem>Could not read the network. {explain(runs.error)}</Problem><Button kind="quiet" onClick={() => runs.refetch()}>Try again</Button></div>
      ) : runs.data.length === 0 ? (
        <div className="mt-8 border-t border-line pt-8">
          <p className="font-display text-xl font-semibold tracking-tight">No payroll has run yet</p>
          <p className="mt-2 max-w-md text-muted">{canCreate ? "Add wallets and pay. Each amount is encrypted on this device before it is sent." : "Runs appear here once the company creates one. Anyone can open a run. Only approved people can read the amounts."}</p>
        </div>
      ) : (
        <ul className="mt-8">
          {runs.data.map((run) => (
            <li key={run.id} className="border-t border-line">
              <Link to={`/run/${run.id}`} className="-mx-3 flex items-center justify-between gap-6 rounded-lg px-3 py-5 hover:bg-warm">
                <span className="min-w-0 truncate font-semibold">{run.label}</span>
                <span className="shrink-0 text-muted">{run.people} {run.people === 1 ? "person" : "people"}, {date.format(run.createdAt * 1000)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-16 text-sm text-muted">Payroll contract on BNB testnet <Wallet address={VAULT} /></p>
    </main>
  );
}
