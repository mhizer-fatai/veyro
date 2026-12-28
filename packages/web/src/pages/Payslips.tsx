import type { CSSProperties } from "react";
import { Link } from "react-router";
import { useConnection } from "wagmi";
import { useAccount } from "../lib/account";
import { inks } from "../lib/dashboard";
import { useAmounts, useMyPayslips } from "../lib/runs";
import { useSession } from "../lib/session";
import { formatRate } from "../lib/payroll";
import { useVaults } from "../lib/vaults";
import { Amount, Group, Page, Total } from "../ui";
import { LockHead } from "../ui/Access";
import { useGo } from "../ui/motion";
import { DateCard, Empty, fullDate, ReadError } from "./Runs";

/** An employee's home: what they were paid, and nothing about anyone else. */
export function Payslips() {
  const { address } = useConnection();
  const { jobs } = useAccount();
  const session = useSession();
  const { vault } = useVaults();
  const mine = useMyPayslips(address);
  const { link } = useGo();
  const slips = mine.payslips;
  const amounts = useAmounts(slips.flatMap((slip) => [slip.gross, slip.tax, slip.net]), vault, address, session.unlocked);
  const job = jobs[0];
  const head = <><LockHead title="My payslips" canUnlock={slips.length > 0} />{jobs.map((one) => <p key={one.employeeId} className="mt-1 text-muted">@{one.username}, Employee at {one.orgName}</p>)}</>;
  if (mine.error) return <Page head={head}><ReadError error={mine.error} retry={mine.refetch} /></Page>;
  if (mine.isLoading) return <Page head={head}><p className="text-muted" role="status">Looking for your payslips</p></Page>;
  if (slips.length === 0) return <Page head={head}><Empty title={`You're all set, @${job?.username}.`}>Payslips from {job?.orgName} appear here after a payroll is paid.</Empty></Page>;
  const cols = { "--cols": "7rem 7.5rem" } as CSSProperties;
  return (
    <Page head={head}>
      <div className="dash">
      <Total name="Paid to you" value={amounts.sum(slips.map((slip) => slip.net))} ink={inks.payroll} parts={[{ name: "Tax withheld", amount: amounts.sum(slips.map((slip) => slip.tax)), ink: "var(--color-gold)" }]} />
      {amounts.error && <ReadError error={amounts.error} retry={amounts.refetch} />}
      <Group title={`${slips.length} ${slips.length === 1 ? "payslip" : "payslips"}`}>
        <div className="cols cols-head" style={cols} aria-hidden="true"><span>Payroll</span><span className="text-right">Tax</span><span className="text-right">Net, cUSDC</span></div>
        <ul>
          {slips.map((slip) => {
            const to = `/app/run/${slip.run.id}?view=private${vault ? `&vault=${vault}` : ""}`;
            return (
              <li key={slip.net} data-run={slip.run.id} className="border-t border-line first:border-0">
                <Link to={to} onClick={link(to, "match")} className="cols group min-h-18 py-3" style={cols}>
                  <DateCard at={slip.paidAt} />
                  <span className="min-w-0"><span data-part="title" className="block w-fit max-w-full truncate font-medium underline-offset-4 group-hover:underline">{slip.run.label}</span><span className="block text-sm text-muted">Sent {fullDate(slip.paidAt)}, {formatRate(slip.taxBps)} tax</span></span>
                  <span className="hidden text-right sm:block"><Amount value={amounts.read(slip.tax)} /></span>
                  <span data-part="net" className="text-right font-medium"><span className="sr-only">Net pay </span><Amount value={amounts.read(slip.net)} /></span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Group>
      </div>
    </Page>
  );
}
