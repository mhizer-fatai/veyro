import { ChevronRight, FileCode2, Globe, LogOut, PiggyBank, Wallet as WalletIcon } from "lucide-react";
import { Link } from "react-router";
import { useConnection, useDisconnect } from "wagmi";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { useCompanyRole } from "../lib/runs";
import { Box, Button, Hero, Line, Page, Title, Wallet, WalletMark } from "../ui";
import { useGo } from "../ui/motion";
import { ConnectPrompt } from "../ui/Shell";

export function Account() {
  const { address, chainId } = useConnection();
  const { mutate: disconnect } = useDisconnect();
  const role = useCompanyRole(address);
  const { link } = useGo();
  const head = <Title>Account</Title>;
  if (!address) return <Page head={head}><ConnectPrompt>Connect a wallet to create payroll, read your payslips or audit a run.</ConnectPrompt></Page>;
  const access = role.isLoading ? "Checking" : role.isOwner ? "Company owner" : role.canCreate ? "Can create payroll" : role.isAuditor ? "Auditor" : "Own payslips only";
  return (
    <Page head={head} aside={
      <Hero icon={WalletIcon} name="Your wallet">
        <div className="flex items-center gap-3.5"><WalletMark address={address} className="size-13 ring-2 ring-white" /><div className="min-w-0"><p className="font-display text-2xl leading-tight font-semibold tracking-tight"><Wallet address={address} /></p><p className="mt-0.5 font-medium">{access}</p></div></div>
      </Hero>
    }>
      <Box className="py-1.5">
        <dl>
          {role.isOwner && <Line icon={PiggyBank} name="Payroll funds"><Link to="/funds" onClick={link("/funds", "match")} className="-my-2.5 inline-flex h-12 items-center gap-1 font-semibold text-brand underline-offset-4 hover:underline">Manage<ChevronRight className="size-4.5" aria-hidden="true" /></Link></Line>}
          <Line icon={Globe} name="Network">{chainId === CHAIN_ID ? "BNB testnet" : "Switch to BNB testnet"}</Line>
          <Line icon={FileCode2} name="Payroll contract"><Wallet address={VAULT} /></Line>
        </dl>
      </Box>
      <Button kind="quiet" className="mt-5" onClick={() => disconnect()}><LogOut aria-hidden="true" />Disconnect</Button>
    </Page>
  );
}
