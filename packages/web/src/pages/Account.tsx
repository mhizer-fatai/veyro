import { Building2, ChevronRight, FileCode2, Fuel, KeyRound, LogOut, Users, UserCog, Vault, type LucideIcon } from "lucide-react";
import { Link } from "react-router";
import { formatEther } from "viem";
import { useBalance, useConnection, useDisconnect } from "wagmi";
import { hasServer } from "../lib/api";
import { CHAIN_ID, VAULT } from "../lib/chain";
import { roleNames, useCompany, useGas, useSignIn } from "../lib/company";
import { useCompanyRole } from "../lib/runs";
import { explain } from "../lib/tx";
import { Box, Button, Hero, Line, Page, Problem, Title, Wallet, WalletMark } from "../ui";
import { useGo } from "../ui/motion";
import { ConnectPrompt } from "../ui/Shell";

export function Account() {
  const { address, chainId } = useConnection();
  const { mutate: disconnect } = useDisconnect();
  const role = useCompanyRole(address);
  const { login, signIn, signOut, isPending, error } = useSignIn();
  const { company } = useCompany();
  const head = <Title>Account</Title>;
  if (!address) return <Page head={head}><ConnectPrompt>Connect a wallet to create payroll, read your payslips or audit a run.</ConnectPrompt></Page>;
  const access = role.isLoading ? "Checking" : role.isOwner ? "Company owner" : company ? roleNames[company.role] : role.canCreate ? "Can create payroll" : role.isAuditor ? "Auditor" : "Own payslips only";
  return (
    <Page head={head} aside={
      <Hero name="Your wallet" facts={[{ name: "Access", value: access }, { name: "Network", value: chainId === CHAIN_ID ? "BNB testnet" : "Switch to BNB testnet" }]}>
        <p className="flex items-center gap-3 font-display text-[1.75rem] leading-tight font-semibold tracking-[-0.03em]"><WalletMark address={address} className="size-10 ring-2 ring-white" /><Wallet address={address} /></p>
      </Hero>
    }>
      <Box className="py-1.5">
        <dl className="[clip-path:inset(1px_-1rem_-1rem)]">
          {hasServer && !login && <Line icon={KeyRound} name="Company sign-in"><button type="button" onClick={signIn} disabled={isPending} className="-my-2.5 h-12 font-semibold text-brand underline-offset-4 hover:underline disabled:opacity-55">{isPending ? "Sign in your wallet" : "Sign in"}</button></Line>}
          {company && <Line icon={Building2} name="Company">{company.name}</Line>}
          {(company || (login && role.isOwner)) && <><Open icon={Users} name="People" to="/app/people" /><Open icon={UserCog} name="Team" to="/app/team" /></>}
          {role.isOwner && <Open icon={Vault} name="Payroll funds" to="/app/funds" />}
          <Fees address={address} />
          <Line icon={FileCode2} name="Payroll contract"><Wallet address={VAULT} /></Line>
        </dl>
      </Box>
      {error && <div className="mt-4"><Problem>{explain(error)}</Problem></div>}
      <Button kind="quiet" className="mt-5" onClick={() => { signOut(); disconnect(); }}><LogOut aria-hidden="true" />Disconnect</Button>
    </Page>
  );
}

/** A page the desktop navigation already lists. */
function Open({ icon, name, to }: { icon: LucideIcon; name: string; to: string }) {
  const { link } = useGo();
  return <Line icon={icon} name={name} narrow><Link to={to} onClick={link(to, "match")} aria-label={`Open ${name.toLowerCase()}`} className="-my-2.5 inline-flex h-12 items-center gap-1 font-semibold text-brand underline-offset-4 hover:underline">Open<ChevronRight className="size-4.5" aria-hidden="true" /></Link></Line>;
}

/** Every transaction costs a little test BNB. The server hands some out, so nobody has to look for a faucet. */
function Fees({ address }: { address: `0x${string}` }) {
  const balance = useBalance({ address, chainId: CHAIN_ID });
  const { status, ask } = useGas();
  if (!balance.data) return null;
  const low = !!status?.enabled && balance.data.value < BigInt(status.minBalanceWei);
  const later = status?.nextEligibleAt && new Date(status.nextEligibleAt).getTime() > Date.now() ? new Date(status.nextEligibleAt) : null;
  return (
    <>
      <Line icon={Fuel} name="Test BNB for fees">
        <span className="inline-flex flex-wrap items-center justify-end gap-x-4"><span className="num">{Number(formatEther(balance.data.value)).toFixed(4)}</span>
          {low && !later && !ask.isSuccess && <button type="button" className="-my-2.5 h-12 font-semibold text-brand underline-offset-4 hover:underline disabled:opacity-55" disabled={ask.isPending} onClick={() => ask.mutate(undefined, { onSuccess: () => setTimeout(() => void balance.refetch(), 4000) })}>{ask.isPending ? "Sending" : "Get some"}</button>}</span>
      </Line>
      {low && later && <p className="pb-3 text-right text-sm text-muted">{ask.isSuccess ? "Sent. It arrives in a few seconds." : `You can get more after ${later.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`}</p>}
      {ask.error && <div className="pb-3"><Problem>{explain(ask.error)}</Problem></div>}
    </>
  );
}
