import { Link } from "react-router";
import { useConnection, useDisconnect } from "wagmi";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { useCompanyRole } from "../lib/runs";
import { Button, Line, Sheet, Title, Wallet } from "../ui";
import { ConnectPrompt } from "../ui/Shell";

export function Account() {
  const { address, chainId } = useConnection();
  const { mutate: disconnect } = useDisconnect();
  const role = useCompanyRole(address);
  return (
    <main className="pt-4 sm:pt-8">
      <Title>Account</Title>
      <div className="mt-6">
        {!address ? <ConnectPrompt>Connect a wallet to create payroll, read your payslips or audit a run.</ConnectPrompt> : (
          <>
            <Sheet className="py-1.5">
              <dl className="[&>div:first-child]:border-0">
                <Line name="Wallet"><Wallet address={address} /></Line>
                <Line name="Access">{role.isLoading ? "Checking" : role.isOwner ? "Company owner" : role.canCreate ? "Can create payroll" : role.isAuditor ? "Auditor" : "Own payslips only"}</Line>
                {role.isOwner && <Line name="Payroll funds"><Link to="/funds" className="-my-2.5 inline-flex h-12 items-center font-semibold text-brand underline-offset-4 hover:underline">Manage</Link></Line>}
                <Line name="Network">{chainId === CHAIN_ID ? "BNB testnet" : "Switch to BNB testnet"}</Line>
                <Line name="Payroll contract"><Wallet address={VAULT} /></Line>
              </dl>
            </Sheet>
            <Button kind="quiet" className="mt-5" onClick={() => disconnect()}>Disconnect</Button>
          </>
        )}
      </div>
    </main>
  );
}
