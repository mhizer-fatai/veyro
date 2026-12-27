import { FileCode2, FileText, Fuel, LogOut, Network, UserRound, Wallet as WalletIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { formatEther } from "viem";
import { useBalance, useConnection, useDisconnect } from "wagmi";
import { CHAIN_ID } from "../lib/chain";
import { useAccount, useChange, useGas, useSignIn, type Company } from "../lib/account";
import { codeOf } from "../lib/api";
import { VEYRO_VAULTS } from "../lib/links";
import { explain } from "../lib/tx";
import { cleanUsername, usernameProblem } from "../lib/username";
import { asAddress, useVaults } from "../lib/vaults";
import { Box, Button, Field, Group, Handle, Line, Page, Problem, Title, Wallet } from "../ui";
import { Copy, copyLink } from "../ui/Copy";
import { Country } from "./Start";
import { VaultSetup } from "./Vaults";

export function Settings() {
  const { address, chainId } = useConnection();
  const { mutate: disconnect } = useDisconnect();
  const { signOut } = useSignIn();
  const { side, company, jobs } = useAccount();
  const { payroll, bills } = useVaults();
  const payrollVault = asAddress(company?.payrollVaultAddress);
  const invoicePay = asAddress(company?.invoicePayAddress);
  if (!address) return null;
  return (
    <Page head={<Title>Settings</Title>} aside={side === "business" && company ? <Profile key={company.id} company={company} /> : (
      <Box data-part="block" className="py-2"><dl>{jobs.map((job) => <Line key={job.employeeId} icon={UserRound} name={`@${job.username}`}>{job.orgName}</Line>)}</dl></Box>
    )}>
      <Group title="Wallet and network">
        <dl>
          <Line icon={WalletIcon} name="Wallet"><Wallet address={address} /></Line>
          <Line icon={Network} name="Network">{chainId === CHAIN_ID ? "BNB testnet" : "Switch to BNB testnet"}</Line>
          <Fees address={address} />
          {payrollVault && <Line icon={FileCode2} name="Payroll vault"><Wallet address={payrollVault} /></Line>}
          {invoicePay && <Line icon={FileText} name="Bills vault"><Wallet address={invoicePay} /></Line>}
          {side === "business" && company && <Line icon={FileCode2} name="VeyroVaults"><Wallet address={VEYRO_VAULTS} /></Line>}
        </dl>
      </Group>
      {side === "business" && company && (!payroll || !bills) && <div className="mt-5"><VaultSetup /></div>}
      <Button kind="quiet" className="mt-4" onClick={() => { signOut(); disconnect(); }}><LogOut aria-hidden="true" />Sign out</Button>
    </Page>
  );
}

function Profile({ company }: { company: Company }) {
  const [draft, setDraft] = useState({ name: company.name, username: company.username, countryCode: company.countryCode });
  const [taken, setTaken] = useState("");
  const save = useChange<typeof draft>((send, path, patch) => send("PATCH", path, patch));
  const username = cleanUsername(draft.username);
  const wrong = usernameProblem(draft.username) ?? (taken === username ? `@${taken} is taken. Try another one.` : null);
  const same = draft.name.trim() === company.name && username === company.username && draft.countryCode === company.countryCode;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!wrong && !same && draft.name.trim()) save.mutate({ name: draft.name.trim(), username, countryCode: draft.countryCode }, { onError: (error) => codeOf(error) === "username_taken" && setTaken(username) });
  };
  return (
    <Box data-part="block" className="pt-5 pb-5">
      <div className="flex items-center justify-between gap-4"><h2 className="text-lg">Business profile</h2><Copy text={`@${company.username}`} look={copyLink}>Copy username</Copy></div>
      <form onSubmit={submit} noValidate className="mt-3 grid gap-4">
        <Field id="name" label="Business name" problem={draft.name.trim() ? null : "Enter your business name"}>{(props) => <input {...props} value={draft.name} maxLength={120} autoComplete="organization" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
        <Field id="username" label="Business username" problem={wrong} hint="Other businesses use this to pay you.">{(props) => <Handle {...props} value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} />}</Field>
        <Field id="country" label="Country">{(props) => <Country {...props} value={draft.countryCode} onChange={(countryCode) => setDraft({ ...draft, countryCode })} />}</Field>
        {save.error && codeOf(save.error) !== "username_taken" && <Problem>{explain(save.error)}</Problem>}
        <Button type="submit" kind="quiet" disabled={same || !!wrong || !draft.name.trim() || save.isPending}>{save.isPending ? "Saving" : "Save changes"}</Button>
      </form>
    </Box>
  );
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
