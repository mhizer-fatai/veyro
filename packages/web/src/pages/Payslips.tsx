import { useConnection } from "wagmi";
import { useMyRuns } from "../lib/runs";
import { Page, Title } from "../ui";
import { ConnectPrompt } from "../ui/Shell";
import { Empty, ReadError, RunList } from "./Runs";

export function Payslips() {
  const { address } = useConnection();
  const mine = useMyRuns(address);
  return (
    <Page head={<Title>Payslips</Title>}>
        {!address ? <ConnectPrompt art="slip">Connect the wallet you get paid in to see your payslips.</ConnectPrompt>
          : mine.error ? <ReadError error={mine.error} retry={mine.refetch} />
          : mine.isLoading ? <p className="text-muted" role="status">Looking for your payslips</p>
          : mine.runs.length === 0 ? <Empty art="slip" title="No payslips for this wallet">A payslip appears here when a company adds this wallet to a payroll.</Empty>
          : <RunList runs={mine.runs} query="?view=private" />}
    </Page>
  );
}
