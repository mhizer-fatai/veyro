import { ArrowUpRight, FileCode2, FileText, Fuel, LogOut, Network, UserRound, Wallet as WalletIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { formatEther } from "viem";
import { useBalance, useConnection, usePublicClient } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import { CHAIN_ID } from "../lib/chain";
import { useAccount, useChange, useSignIn, type Company } from "../lib/account";
import { codeOf } from "../lib/api";
import { useLeaveWallet, useSponsoredGas, useWalletActions } from "../lib/gasless";
import { SPONSORSHIP_CONFIG_ERROR } from "../lib/privy";
import { delegationTarget } from "../lib/wallet-choice";
import { BNB_FAUCET_URL, VEYRO_VAULTS } from "../lib/links";
import { explain } from "../lib/tx";
import { cleanUsername, usernameProblem } from "../lib/username";
import { asAddress, useVaults } from "../lib/vaults";
import { Box, Button, Field, Group, Handle, Line, Page, Problem, Title, Wallet } from "../ui";
import { linkLook } from "../ui/Access";
import { Copy, copyLink } from "../ui/Copy";
import { Country } from "./Start";
import { VaultSetup } from "./Vaults";

export function Settings() {
  const { address, chainId } = useConnection();
  const leave = useLeaveWallet();
  const { signOut } = useSignIn();
  const { side, company, jobs } = useAccount();
  const { payroll, bills } = useVaults();
  const payrollVault = asAddress(company?.payrollVaultAddress);
  const invoicePay = asAddress(company?.invoicePayAddress);
  if (!address) return null;
  return (
    <Page head={<Title>Settings</Title>} aside={side === "business" && company ? <Profile key={company.id} company={company} /> : (
      <Group data-part="block" title="Usernames"><dl>{jobs.map((job) => <Line key={job.employeeId} icon={UserRound} name={`@${job.username}`}>{job.orgName}</Line>)}</dl></Group>
    )}>
      <Group title="Wallet and network">
        <dl>
          <Line icon={WalletIcon} name="Wallet"><Wallet address={address} /></Line>
          <WalletKind />
          <Delegation address={address} />
          <Line icon={Network} name="Network">{chainId === CHAIN_ID ? "BNB testnet" : "Switch to BNB testnet"}</Line>
          <Fees address={address} />
          {payrollVault && <Line icon={FileCode2} name="Payroll vault"><Wallet address={payrollVault} /></Line>}
          {invoicePay && <Line icon={FileText} name="Bills vault"><Wallet address={invoicePay} /></Line>}
          {side === "business" && company && <Line icon={FileCode2} name="VeyroVaults"><Wallet address={VEYRO_VAULTS} /></Line>}
        </dl>
      </Group>
      {side === "business" && company && (!payroll || !bills) && <div className="mt-5"><VaultSetup /></div>}
      {SPONSORSHIP_CONFIG_ERROR && <div className="mt-5"><Problem>{SPONSORSHIP_CONFIG_ERROR}</Problem></div>}
      <Button kind="quiet" className="mt-4" onClick={() => { signOut(); leave(); }}><LogOut aria-hidden="true" />Sign out</Button>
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
    <Box data-part="block" title="Business profile" action={<Copy text={`@${company.username}`} look={copyLink}>Copy username</Copy>}>
      <form onSubmit={submit} noValidate className="grid gap-4">
        <Field id="name" label="Business name" problem={draft.name.trim() ? null : "Enter your business name"}>{(props) => <input {...props} value={draft.name} maxLength={120} autoComplete="organization" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />}</Field>
        <Field id="username" label="Business username" problem={wrong} hint="Other businesses use this to pay you.">{(props) => <Handle {...props} value={draft.username} onChange={(e) => setDraft({ ...draft, username: e.target.value })} />}</Field>
        <Field id="country" label="Country">{(props) => <Country {...props} value={draft.countryCode} onChange={(countryCode) => setDraft({ ...draft, countryCode })} />}</Field>
        {save.error && codeOf(save.error) !== "username_taken" && <Problem>{explain(save.error)}</Problem>}
        <Button type="submit" kind="quiet" disabled={same || !!wrong || !draft.name.trim() || save.isPending}>{save.isPending ? "Saving" : "Save changes"}</Button>
      </form>
    </Box>
  );
}

/** A passkey wallet's network fees are paid by Veyro (Pimlico); other wallets pay in test BNB. */
function Fees({ address }: { address: `0x${string}` }) {
  const sponsored = useSponsoredGas();
  const balance = useBalance({ address, chainId: CHAIN_ID });
  if (sponsored) return <Line icon={Fuel} name="Network fees"><span>Paid by Veyro</span></Line>;
  if (!balance.data) return null;
  const low = balance.data.value < 5_000_000_000_000_000n;
  return (
    <Line icon={Fuel} name="Test BNB for fees">
      <span className="inline-flex flex-wrap items-center justify-end gap-x-4"><span className="num">{Number(formatEther(balance.data.value)).toFixed(4)}</span>
        <a href={BNB_FAUCET_URL} target="_blank" rel="noreferrer" className={`${linkLook} inline-flex h-11 items-center gap-1`}>{low ? "Claim from faucet" : "Faucet"}<ArrowUpRight className="size-4" aria-hidden="true" /></a></span>
    </Line>
  );
}

/** Which wallet is active, so a passkey address is never confused with a browser wallet. */
function WalletKind() {
  const actions = useWalletActions();
  if (!actions?.kind) return null;
  return <Line icon={WalletIcon} name="Sign-in">{actions.kind === "passkey" ? "Passkey wallet (fees can be sponsored)" : "Browser wallet (pays its own test BNB)"}</Line>;
}

/** EIP-7702 delegation state, with the way out. Delegation is permanent until revoked. */
function Delegation({ address }: { address: `0x${string}` }) {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const code = useQuery({ queryKey: ["delegation", address.toLowerCase()], queryFn: () => client!.getCode({ address }), enabled: !!client, staleTime: 30_000 });
  const target = delegationTarget(code.data);
  if (!target) return null;
  return (
    <Line icon={Network} name="Fee delegation">
      <span className="text-right">Delegated for sponsored fees. To revoke, send a transaction from this wallet with an EIP-7702 authorization to the zero address in a wallet that supports it; Veyro cannot revoke it for you.</span>
    </Line>
  );
}
